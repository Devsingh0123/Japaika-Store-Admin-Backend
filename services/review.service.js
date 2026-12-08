import { Op, fn, col } from 'sequelize';
import {
  sequelize,
  Admin,
  Product,
  User,
  Order,
  Review,
  REVIEW_SOURCES,
  REVIEW_STATUSES,
  ADMIN_ROLES,
} from '../models/index.js';
import { UUID_REGEX, escapeLikeTerm } from './order.service.js';
import { sanitizeAdminAttribution, ADMIN_ATTRIBUTION_INCLUDE } from './legalPage.service.js';
import {
  CLOUDINARY_FOLDERS,
  uploadImageBuffer,
  deleteImageByPublicId,
  isSafeJapaikaEcomPublicId,
} from './media.service.js';
import { MAX_REVIEW_IMAGES } from '../middlewares/upload.middleware.js';
import { AppError } from '../utils/http.js';

export const MAX_REVIEW_COMMENT_LENGTH = 2000;
export const MIN_REVIEW_COMMENT_LENGTH = 10;
export const MAX_REVIEW_TITLE_LENGTH = 150;
export const MAX_REVIEWER_NAME_LENGTH = 120;
export const MAX_REVIEWER_LOCATION_LENGTH = 120;
export const MAX_MODERATION_NOTE_LENGTH = 500;

export const REVIEW_SORT_FIELDS = Object.freeze({
  createdAt: 'created_at',
  updatedAt: 'updated_at',
  rating: 'rating',
  status: 'status',
  moderatedAt: 'moderated_at',
});

const REVIEW_DETAIL_INCLUDE = [
  {
    model: Product,
    as: 'product',
    attributes: ['id', 'name', 'slug', 'status'],
    required: false,
  },
  {
    model: User,
    as: 'user',
    attributes: ['id', 'fullName', 'email'],
    required: false,
  },
  {
    model: Order,
    as: 'order',
    attributes: ['id', 'orderNumber', 'status'],
    required: false,
  },
  ...ADMIN_ATTRIBUTION_INCLUDE,
  {
    model: Admin,
    as: 'moderatedByAdmin',
    attributes: ['id', 'fullName', 'email'],
    required: false,
    paranoid: false,
  },
];

function logReviewAudit(action, admin, reviewId, details = {}) {
  if (process.env.NODE_ENV === 'test') return;
  console.info(
    JSON.stringify({
      type: 'admin_audit',
      domain: 'reviews',
      action,
      reviewId,
      adminId: admin?.id ?? null,
      adminRole: admin?.role ?? null,
      ...details,
      timestamp: new Date().toISOString(),
    })
  );
}

function toPlainRecord(instance) {
  return typeof instance?.get === 'function' ? instance.get({ plain: true }) : instance;
}

function toIsoOrNull(value) {
  if (!value) return null;
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

function parseJsonSafe(value, fallback = null) {
  if (value === null || value === undefined) return fallback;
  if (typeof value === 'string') {
    try {
      return JSON.parse(value);
    } catch {
      return fallback;
    }
  }
  return value;
}

export function assertValidReviewId(id, label = 'Review ID') {
  const raw = typeof id === 'string' ? id.trim() : '';
  if (!UUID_REGEX.test(raw)) {
    throw new AppError(400, 'VALIDATION_ERROR', `Invalid ${label} format.`, [
      { field: 'id', message: `${label} must be a valid UUID.` },
    ]);
  }
  return raw;
}

export function canModerateReviews(admin) {
  if (!admin) return false;
  if (admin.role === ADMIN_ROLES.SUPER_ADMIN) return true;
  return Array.isArray(admin.permissions) && admin.permissions.includes('reviews:moderate');
}

export function createEmptyRatingDistribution() {
  return { 5: 0, 4: 0, 3: 0, 2: 0, 1: 0 };
}

export function buildRatingSummaryFromRows(rows = []) {
  const distribution = createEmptyRatingDistribution();
  let totalReviews = 0;
  let weightedSum = 0;

  for (const row of rows) {
    const rating = Number(row.rating);
    const count = Number(row.count || 0);
    if (rating >= 1 && rating <= 5 && Number.isInteger(rating) && count > 0) {
      distribution[rating] = count;
      totalReviews += count;
      weightedSum += rating * count;
    }
  }

  const averageRating = totalReviews > 0 ? Number((weightedSum / totalReviews).toFixed(1)) : 0;

  return {
    averageRating,
    totalReviews,
    distribution,
  };
}

export function serializeReviewImages(rawImages) {
  const parsed = parseJsonSafe(rawImages, null);
  if (!Array.isArray(parsed) || parsed.length === 0) return [];

  const result = [];
  for (const item of parsed) {
    const url =
      typeof item === 'string'
        ? item.trim()
        : typeof item?.url === 'string'
          ? item.url.trim()
          : '';
    if (!url || !url.toLowerCase().startsWith('https://')) continue;

    const rawPublicId =
      typeof item === 'object' && item !== null && typeof item.publicId === 'string'
        ? item.publicId.trim()
        : '';
    const publicId = isSafeJapaikaEcomPublicId(rawPublicId) ? rawPublicId : null;

    const altText =
      typeof item === 'object' &&
      item !== null &&
      typeof item.altText === 'string' &&
      item.altText.trim()
        ? item.altText.trim().slice(0, 160)
        : null;

    result.push({ url, publicId, altText });
  }
  return result;
}

export function normalizeAdminReviewImages(rawImages) {
  if (rawImages === undefined) return undefined;
  if (rawImages === null) return null;

  if (!Array.isArray(rawImages)) {
    throw new AppError(400, 'VALIDATION_ERROR', 'images must be an array.', [
      { field: 'images', message: 'Expected an array of review image objects.' },
    ]);
  }

  if (rawImages.length > MAX_REVIEW_IMAGES) {
    throw new AppError(
      400,
      'VALIDATION_ERROR',
      `A review can include at most ${MAX_REVIEW_IMAGES} images.`,
      [{ field: 'images', message: `Maximum ${MAX_REVIEW_IMAGES} images allowed.` }]
    );
  }

  const normalized = [];
  const seenUrls = new Set();

  for (let idx = 0; idx < rawImages.length; idx += 1) {
    const item = rawImages[idx];
    const rawUrl = typeof item === 'string' ? item : item?.url;
    const trimmedUrl = typeof rawUrl === 'string' ? rawUrl.trim() : '';

    let parsed;
    try {
      parsed = new URL(trimmedUrl);
    } catch {
      throw new AppError(
        400,
        'VALIDATION_ERROR',
        'Each review image must have a valid https:// URL.',
        [{ field: `images.${idx}.url`, message: 'Invalid image URL.' }]
      );
    }

    if (parsed.protocol !== 'https:' || trimmedUrl.length > 500) {
      throw new AppError(
        400,
        'VALIDATION_ERROR',
        'Each review image URL must use https:// and not exceed 500 characters.',
        [{ field: `images.${idx}.url`, message: 'Image URL must use https:// (max 500 chars).' }]
      );
    }

    if (seenUrls.has(trimmedUrl)) continue;
    seenUrls.add(trimmedUrl);

    const rawPublicId =
      typeof item === 'object' && item !== null && typeof item.publicId === 'string'
        ? item.publicId.trim()
        : '';
    const publicId = rawPublicId && isSafeJapaikaEcomPublicId(rawPublicId) ? rawPublicId : undefined;

    const rawAlt =
      typeof item === 'object' && item !== null && typeof item.altText === 'string'
        ? item.altText.trim()
        : '';

    const entry = {
      url: trimmedUrl,
      altText: rawAlt ? rawAlt.slice(0, 160) : null,
    };
    if (publicId) {
      entry.publicId = publicId;
    }

    normalized.push(entry);
  }

  return normalized.length > 0 ? normalized : null;
}

export function sanitizeAdminReview(reviewInstance) {
  if (!reviewInstance) return null;
  const plain = toPlainRecord(reviewInstance);
  const createdAt = plain.created_at ?? plain.createdAt ?? null;
  const updatedAt = plain.updated_at ?? plain.updatedAt ?? null;
  const moderatedAt = plain.moderatedAt ?? plain.moderated_at ?? null;
  const images = serializeReviewImages(plain.images);

  return {
    id: plain.id,
    productId: plain.productId ?? plain.product_id,
    product: plain.product
      ? {
          id: plain.product.id,
          name: plain.product.name,
          slug: plain.product.slug,
          status: plain.product.status,
        }
      : null,
    userId: plain.userId ?? plain.user_id ?? null,
    customer: plain.user
      ? {
          id: plain.user.id,
          fullName: plain.user.fullName ?? null,
          email: plain.user.email ?? null,
        }
      : null,
    orderId: plain.orderId ?? plain.order_id ?? null,
    order: plain.order
      ? {
          id: plain.order.id,
          orderNumber: plain.order.orderNumber,
          status: plain.order.status,
        }
      : null,
    source: plain.source,
    reviewerName: plain.reviewerName ?? plain.reviewer_name,
    reviewerLocation: plain.reviewerLocation ?? plain.reviewer_location ?? null,
    rating: Number(plain.rating),
    title: plain.title ?? null,
    comment: plain.comment,
    images,
    hasImages: images.length > 0,
    isVerifiedPurchase: Boolean(plain.isVerifiedPurchase ?? plain.is_verified_purchase),
    status: plain.status,
    moderationNote: plain.moderationNote ?? plain.moderation_note ?? null,
    moderatedAt: toIsoOrNull(moderatedAt),
    moderatedByAdmin: sanitizeAdminAttribution(plain.moderatedByAdmin),
    createdByAdmin: sanitizeAdminAttribution(plain.createdByAdmin),
    updatedByAdmin: sanitizeAdminAttribution(plain.updatedByAdmin),
    createdAt: toIsoOrNull(createdAt),
    updatedAt: toIsoOrNull(updatedAt),
  };
}

function collectSafeReviewPublicIds(rawImages) {
  const items = serializeReviewImages(rawImages);
  return items
    .map((item) => item.publicId)
    .filter((publicId) => isSafeJapaikaEcomPublicId(publicId));
}

async function cleanupCloudinaryAssets(publicIds = []) {
  const uniqueIds = [...new Set(publicIds.filter((id) => isSafeJapaikaEcomPublicId(id)))];
  for (const publicId of uniqueIds) {
    await deleteImageByPublicId(publicId);
  }
}

async function mergeUploadedReviewImages({
  existingImages = [],
  incomingImages,
  files = [],
} = {}) {
  const baseImages =
    incomingImages !== undefined ? incomingImages || [] : existingImages.map((img) => ({
      url: img.url,
      ...(img.publicId ? { publicId: img.publicId } : {}),
      altText: img.altText ?? null,
    }));

  if (!Array.isArray(files) || files.length === 0) {
    if (incomingImages === undefined) {
      return { images: undefined, uploadedPublicIds: [] };
    }
    return {
      images: baseImages.length > 0 ? baseImages : null,
      uploadedPublicIds: [],
    };
  }

  if (baseImages.length + files.length > MAX_REVIEW_IMAGES) {
    throw new AppError(
      400,
      'VALIDATION_ERROR',
      `A review can include at most ${MAX_REVIEW_IMAGES} images.`,
      [{ field: 'images', message: `Maximum ${MAX_REVIEW_IMAGES} images allowed.` }]
    );
  }

  const uploadedPublicIds = [];
  const uploadedEntries = [];

  try {
    for (const file of files) {
      const uploaded = await uploadImageBuffer(file.buffer, {
        folder: CLOUDINARY_FOLDERS.REVIEWS,
      });
      uploadedPublicIds.push(uploaded.imagePublicId);
      uploadedEntries.push({
        url: uploaded.imageUrl,
        publicId: uploaded.imagePublicId,
        altText: null,
      });
    }
  } catch (err) {
    await cleanupCloudinaryAssets(uploadedPublicIds);
    throw err;
  }

  const combined = [...baseImages, ...uploadedEntries];
  return {
    images: combined.length > 0 ? combined : null,
    uploadedPublicIds,
  };
}

export async function getRatingSummary({ productId } = {}) {
  const where = { status: REVIEW_STATUSES.APPROVED };
  if (productId) {
    where.productId = productId;
  }

  const rows = await Review.findAll({
    where,
    attributes: ['rating', [fn('COUNT', col('id')), 'count']],
    group: ['rating'],
    raw: true,
  });

  return buildRatingSummaryFromRows(rows);
}

export async function getRatingSummariesForProducts(productIds = []) {
  const summaries = new Map();
  if (!Array.isArray(productIds) || productIds.length === 0) {
    return summaries;
  }

  const rows = await Review.findAll({
    where: {
      productId: { [Op.in]: productIds },
      status: REVIEW_STATUSES.APPROVED,
    },
    attributes: [
      'productId',
      [fn('COUNT', col('id')), 'totalReviews'],
      [fn('AVG', col('rating')), 'averageRating'],
    ],
    group: ['product_id'],
    raw: true,
  });

  for (const row of rows) {
    const totalReviews = Number(row.totalReviews || 0);
    const avgRaw = Number(row.averageRating || 0);
    summaries.set(row.productId, {
      averageRating: totalReviews > 0 && Number.isFinite(avgRaw) ? Number(avgRaw.toFixed(1)) : 0,
      totalReviews,
    });
  }

  return summaries;
}

export async function getReviewSummary({ productId } = {}) {
  const baseWhere = {};

  if (productId) {
    const product = await Product.findByPk(productId, { attributes: ['id'] });
    if (!product) {
      throw new AppError(404, 'PRODUCT_NOT_FOUND', 'Product not found.');
    }
    baseWhere.productId = productId;
  }

  const [
    totalReviews,
    pendingReviews,
    approvedReviews,
    rejectedReviews,
    customerReviews,
    adminReviews,
    verifiedPurchaseReviews,
    withImagesReviews,
    ratingSummary,
  ] = await Promise.all([
    Review.count({ where: baseWhere }),
    Review.count({ where: { ...baseWhere, status: REVIEW_STATUSES.PENDING } }),
    Review.count({ where: { ...baseWhere, status: REVIEW_STATUSES.APPROVED } }),
    Review.count({ where: { ...baseWhere, status: REVIEW_STATUSES.REJECTED } }),
    Review.count({ where: { ...baseWhere, source: REVIEW_SOURCES.CUSTOMER } }),
    Review.count({ where: { ...baseWhere, source: REVIEW_SOURCES.ADMIN } }),
    Review.count({ where: { ...baseWhere, isVerifiedPurchase: true } }),
    Review.count({
      where: {
        ...baseWhere,
        [Op.and]: [sequelize.literal('JSON_LENGTH(`Review`.`images`) > 0')],
      },
    }),
    getRatingSummary({ productId }),
  ]);

  return {
    counts: {
      totalReviews,
      pendingReviews,
      approvedReviews,
      rejectedReviews,
      customerReviews,
      adminReviews,
      verifiedPurchaseReviews,
      withImagesReviews,
    },
    ratingSummary,
  };
}

export async function listReviews({
  page = 1,
  limit = 20,
  search = '',
  productId,
  userId,
  orderId,
  status,
  source,
  rating,
  verifiedOnly,
  withImages,
  sortBy = 'createdAt',
  sortOrder = 'desc',
} = {}) {
  const where = {};

  if (productId) where.productId = productId;
  if (userId) where.userId = userId;
  if (orderId) where.orderId = orderId;
  if (status) where.status = status;
  if (source) where.source = source;
  if (rating !== undefined) where.rating = rating;
  if (verifiedOnly !== undefined) where.isVerifiedPurchase = verifiedOnly;

  if (withImages === true) {
    where[Op.and] = [
      ...(where[Op.and] || []),
      sequelize.literal('JSON_LENGTH(`Review`.`images`) > 0'),
    ];
  } else if (withImages === false) {
    where[Op.and] = [
      ...(where[Op.and] || []),
      sequelize.literal('(`Review`.`images` IS NULL OR JSON_LENGTH(`Review`.`images`) = 0)'),
    ];
  }

  const trimmedSearch = typeof search === 'string' ? search.trim() : '';
  if (trimmedSearch) {
    const escaped = `%${escapeLikeTerm(trimmedSearch)}%`;
    where[Op.or] = [
      { reviewerName: { [Op.like]: escaped } },
      { reviewerLocation: { [Op.like]: escaped } },
      { title: { [Op.like]: escaped } },
      { comment: { [Op.like]: escaped } },
      { '$product.name$': { [Op.like]: escaped } },
      { '$product.slug$': { [Op.like]: escaped } },
      { '$user.full_name$': { [Op.like]: escaped } },
      { '$user.email$': { [Op.like]: escaped } },
    ];
  }

  const sortCol = REVIEW_SORT_FIELDS[sortBy] || REVIEW_SORT_FIELDS.createdAt;
  const sortDir = String(sortOrder).toUpperCase() === 'ASC' ? 'ASC' : 'DESC';
  const offset = (page - 1) * limit;

  const { count, rows } = await Review.findAndCountAll({
    where,
    include: REVIEW_DETAIL_INCLUDE,
    order: [
      [sortCol, sortDir],
      ['id', 'ASC'],
    ],
    limit,
    offset,
    subQuery: false,
    distinct: true,
  });

  return {
    items: rows.map(sanitizeAdminReview),
    pagination: {
      page,
      limit,
      totalItems: count,
      totalPages: Math.max(1, Math.ceil(count / limit)),
    },
  };
}

export async function getReviewById(id) {
  const review = await Review.findByPk(id, {
    include: REVIEW_DETAIL_INCLUDE,
  });

  if (!review) {
    throw new AppError(404, 'REVIEW_NOT_FOUND', 'Review not found.');
  }

  return sanitizeAdminReview(review);
}

export async function createAdminReview(data, admin, files = []) {
  const normalizedImages = normalizeAdminReviewImages(data.images);

  const requestedStatus = data.status || REVIEW_STATUSES.PENDING;
  if (requestedStatus !== REVIEW_STATUSES.PENDING && !canModerateReviews(admin)) {
    throw new AppError(
      403,
      'FORBIDDEN',
      'You need reviews:moderate permission to create a review directly with approved or rejected status.'
    );
  }

  const { images, uploadedPublicIds } = await mergeUploadedReviewImages({
    incomingImages: normalizedImages,
    files,
  });

  try {
    const createdId = await sequelize.transaction(async (transaction) => {
      const product = await Product.findByPk(data.productId, {
        attributes: ['id'],
        transaction,
      });
      if (!product) {
        throw new AppError(404, 'PRODUCT_NOT_FOUND', 'Product not found.');
      }

      const now = new Date();
      const isModerated = requestedStatus !== REVIEW_STATUSES.PENDING;

      const created = await Review.create(
        {
          productId: data.productId,
          userId: null,
          orderId: null,
          source: REVIEW_SOURCES.ADMIN,
          reviewerName: data.reviewerName,
          reviewerLocation: data.reviewerLocation ?? null,
          rating: data.rating,
          title: data.title ?? null,
          comment: data.comment,
          images: images ?? null,
          isVerifiedPurchase: Boolean(data.isVerifiedPurchase ?? false),
          status: requestedStatus,
          moderationNote: data.moderationNote ?? null,
          moderatedByAdminId: isModerated ? admin.id : null,
          moderatedAt: isModerated ? now : null,
          createdByAdminId: admin.id,
          updatedByAdminId: admin.id,
        },
        { transaction }
      );

      logReviewAudit('REVIEW_CREATED', admin, created.id, {
        productId: data.productId,
        source: REVIEW_SOURCES.ADMIN,
        status: requestedStatus,
      });

      return created.id;
    });

    return getReviewById(createdId);
  } catch (err) {
    await cleanupCloudinaryAssets(uploadedPublicIds);
    throw err;
  }
}

export async function updateAdminReview(id, data, admin, files = []) {
  const normalizedImages = normalizeAdminReviewImages(data.images);

  const reviewRow = await Review.findByPk(id);
  if (!reviewRow) {
    throw new AppError(404, 'REVIEW_NOT_FOUND', 'Review not found.');
  }

  if (reviewRow.source !== REVIEW_SOURCES.ADMIN) {
    throw new AppError(
      400,
      'REVIEW_CONTENT_LOCKED',
      'Customer-submitted review content cannot be modified by admins; use moderation instead.',
      [
        {
          field: 'source',
          message: 'Only admin-created reviews can be edited.',
        },
      ]
    );
  }

  if (
    data.status !== undefined &&
    data.status !== reviewRow.status &&
    !canModerateReviews(admin)
  ) {
    throw new AppError(
      403,
      'FORBIDDEN',
      'You need reviews:moderate permission to change review status.'
    );
  }

  const existingImages = serializeReviewImages(reviewRow.images);
  const { images, uploadedPublicIds } = await mergeUploadedReviewImages({
    existingImages,
    incomingImages: normalizedImages,
    files,
  });

  const previousPublicIds = collectSafeReviewPublicIds(reviewRow.images);
  let removedPublicIds = [];

  try {
    await sequelize.transaction(async (transaction) => {
      const locked = await Review.findByPk(id, {
        lock: transaction.LOCK.UPDATE,
        transaction,
      });
      if (!locked) {
        throw new AppError(404, 'REVIEW_NOT_FOUND', 'Review not found.');
      }

      if (locked.source !== REVIEW_SOURCES.ADMIN) {
        throw new AppError(
          400,
          'REVIEW_CONTENT_LOCKED',
          'Customer-submitted review content cannot be modified by admins; use moderation instead.'
        );
      }

      if (data.productId !== undefined && data.productId !== locked.productId) {
        const product = await Product.findByPk(data.productId, {
          attributes: ['id'],
          transaction,
        });
        if (!product) {
          throw new AppError(404, 'PRODUCT_NOT_FOUND', 'Product not found.');
        }
      }

      const updates = {
        updatedByAdminId: admin.id,
      };

      if (data.productId !== undefined) updates.productId = data.productId;
      if (data.reviewerName !== undefined) updates.reviewerName = data.reviewerName;
      if (data.reviewerLocation !== undefined) updates.reviewerLocation = data.reviewerLocation;
      if (data.rating !== undefined) updates.rating = data.rating;
      if (data.title !== undefined) updates.title = data.title;
      if (data.comment !== undefined) updates.comment = data.comment;
      if (data.isVerifiedPurchase !== undefined) {
        updates.isVerifiedPurchase = data.isVerifiedPurchase;
      }
      if (data.moderationNote !== undefined) updates.moderationNote = data.moderationNote;

      if (images !== undefined) {
        updates.images = images;
        const retainedSet = new Set(collectSafeReviewPublicIds(images));
        removedPublicIds = previousPublicIds.filter((pid) => !retainedSet.has(pid));
      }

      if (data.status !== undefined && data.status !== locked.status) {
        updates.status = data.status;
        if (data.status === REVIEW_STATUSES.PENDING) {
          updates.moderatedByAdminId = null;
          updates.moderatedAt = null;
        } else {
          updates.moderatedByAdminId = admin.id;
          updates.moderatedAt = new Date();
        }
      }

      await locked.update(updates, { transaction });

      logReviewAudit('REVIEW_UPDATED', admin, locked.id, {
        updatedFields: Object.keys(data),
        status: locked.status,
      });
    });
  } catch (err) {
    await cleanupCloudinaryAssets(uploadedPublicIds);
    throw err;
  }

  await cleanupCloudinaryAssets(removedPublicIds);
  return getReviewById(id);
}

export async function moderateReview(id, { status, moderationNote }, admin) {
  await sequelize.transaction(async (transaction) => {
    const review = await Review.findByPk(id, {
      lock: transaction.LOCK.UPDATE,
      transaction,
    });

    if (!review) {
      throw new AppError(404, 'REVIEW_NOT_FOUND', 'Review not found.');
    }

    const fromStatus = review.status;
    const isPending = status === REVIEW_STATUSES.PENDING;

    const updates = {
      status,
      moderatedByAdminId: isPending ? null : admin.id,
      moderatedAt: isPending ? null : new Date(),
      updatedByAdminId: admin.id,
    };

    if (moderationNote !== undefined) {
      updates.moderationNote = moderationNote;
    }

    await review.update(updates, { transaction });

    logReviewAudit('REVIEW_MODERATED', admin, review.id, {
      productId: review.productId,
      source: review.source,
      fromStatus,
      toStatus: status,
    });
  });

  return getReviewById(id);
}

export async function deleteReview(id, admin) {
  const publicIdsToDelete = await sequelize.transaction(async (transaction) => {
    const review = await Review.findByPk(id, {
      lock: transaction.LOCK.UPDATE,
      transaction,
    });

    if (!review) {
      throw new AppError(404, 'REVIEW_NOT_FOUND', 'Review not found.');
    }

    const publicIds = collectSafeReviewPublicIds(review.images);

    await review.update({ updatedByAdminId: admin.id }, { transaction });
    await review.destroy({ transaction });

    logReviewAudit('REVIEW_DELETED', admin, id, {
      productId: review.productId,
      source: review.source,
    });

    return publicIds;
  });

  await cleanupCloudinaryAssets(publicIdsToDelete);
  return { id, deleted: true };
}
