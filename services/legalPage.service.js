import crypto from 'node:crypto';
import { Op, fn, col } from 'sequelize';
import {
  sequelize,
  Admin,
  LegalPage,
  LEGAL_PAGE_STATUSES,
  ALL_LEGAL_PAGE_STATUSES,
  ADMIN_ROLES,
} from '../models/index.js';
import { SLUG_REGEX, slugify } from './category.service.js';
import { UUID_REGEX, escapeLikeTerm, toPlainRecord, toIsoOrNull } from '../utils/common.js';
import {
  sanitizeRichTextHtml,
  extractPlainTextFromHtml,
  buildExcerpt,
} from '../utils/html.js';
import { AppError } from '../utils/http.js';

export const MAX_LEGAL_CONTENT_LENGTH = 200000;
export const MIN_PUBLISHED_PLAIN_TEXT_LENGTH = 20;

export const LEGAL_PAGE_SORT_FIELDS = Object.freeze({
  sortOrder: 'sort_order',
  title: 'title',
  slug: 'slug',
  status: 'status',
  publishedAt: 'published_at',
  createdAt: 'created_at',
  updatedAt: 'updated_at',
});

function logLegalPageAudit(action, admin, legalPageId, slug, details = {}) {
  if (process.env.NODE_ENV === 'test') return;
  console.info(
    JSON.stringify({
      type: 'admin_audit',
      domain: 'legal_pages',
      action,
      legalPageId,
      slug,
      adminId: admin?.id ?? null,
      adminRole: admin?.role ?? null,
      ...details,
      timestamp: new Date().toISOString(),
    })
  );
}

export function assertValidLegalPageId(id) {
  const raw = typeof id === 'string' ? id.trim() : '';
  if (!UUID_REGEX.test(raw)) {
    throw new AppError(400, 'VALIDATION_ERROR', 'Invalid legal page ID format.', [
      { field: 'id', message: 'Legal page ID must be a valid UUID.' },
    ]);
  }
  return raw;
}

export function canPublishLegalPages(admin) {
  if (!admin) return false;
  if (admin.role === ADMIN_ROLES.SUPER_ADMIN) return true;
  return Array.isArray(admin.permissions) && admin.permissions.includes('legal:publish');
}

function countWords(plainText) {
  if (!plainText) return 0;
  return plainText.split(/\s+/).filter(Boolean).length;
}

export function resolveAndValidateLegalSlug(rawSlug, fallbackTitle) {
  const candidate =
    typeof rawSlug === 'string' && rawSlug.trim()
      ? rawSlug.trim().toLowerCase()
      : slugify(fallbackTitle);

  if (!candidate || candidate.length > 150 || !SLUG_REGEX.test(candidate)) {
    throw new AppError(
      400,
      'VALIDATION_ERROR',
      'Legal page slug must contain only lowercase letters, numbers, and single hyphens.',
      [{ field: 'slug', message: 'Invalid legal page slug format.' }]
    );
  }

  return candidate;
}

export function assertPublishReady({ title, slug, content }) {
  const plainText = extractPlainTextFromHtml(content);
  if (!title || !String(title).trim() || !slug || plainText.length < MIN_PUBLISHED_PLAIN_TEXT_LENGTH) {
    throw new AppError(
      400,
      'PUBLISH_VALIDATION_FAILED',
      `Cannot publish legal page without a valid title, slug, and at least ${MIN_PUBLISHED_PLAIN_TEXT_LENGTH} characters of readable content.`,
      [
        {
          field: 'content',
          message: `Published content must contain at least ${MIN_PUBLISHED_PLAIN_TEXT_LENGTH} characters of readable text.`,
        },
      ]
    );
  }
}

function buildDeletedSlug(slug, id) {
  const suffix = `--del-${String(id).slice(0, 8)}`;
  return `${String(slug).slice(0, 160 - suffix.length)}${suffix}`;
}

export function sanitizeAdminAttribution(admin) {
  if (!admin) return null;
  return {
    id: admin.id,
    fullName: admin.fullName ?? null,
    email: admin.email ?? null,
  };
}

export function sanitizeLegalPageListItem(pageInstance) {
  if (!pageInstance) return null;
  const plain = toPlainRecord(pageInstance);

  const createdAt = plain.created_at ?? plain.createdAt ?? null;
  const updatedAt = plain.updated_at ?? plain.updatedAt ?? null;
  const plainText = extractPlainTextFromHtml(plain.content ?? '');

  return {
    id: plain.id,
    title: plain.title,
    slug: plain.slug,
    summary: plain.summary ?? null,
    excerpt: buildExcerpt(plainText),
    wordCount: countWords(plainText),
    characterCount: plainText.length,
    status: plain.status,
    isPublished: plain.status === LEGAL_PAGE_STATUSES.PUBLISHED,
    sortOrder: Number(plain.sortOrder ?? plain.sort_order ?? 0),
    seoTitle: plain.seoTitle ?? plain.seo_title ?? null,
    seoDescription: plain.seoDescription ?? plain.seo_description ?? null,
    publishedAt: toIsoOrNull(plain.publishedAt),
    createdByAdmin: sanitizeAdminAttribution(plain.createdByAdmin),
    updatedByAdmin: sanitizeAdminAttribution(plain.updatedByAdmin),
    createdAt: toIsoOrNull(createdAt),
    updatedAt: toIsoOrNull(updatedAt),
  };
}

export function sanitizeLegalPageDetail(pageInstance) {
  const base = sanitizeLegalPageListItem(pageInstance);
  if (!base) return null;
  const plain = toPlainRecord(pageInstance);

  return {
    ...base,
    content: plain.content ?? '',
  };
}

export const ADMIN_ATTRIBUTION_INCLUDE = [
  {
    model: Admin,
    as: 'createdByAdmin',
    attributes: ['id', 'fullName', 'email'],
    required: false,
    paranoid: false,
  },
  {
    model: Admin,
    as: 'updatedByAdmin',
    attributes: ['id', 'fullName', 'email'],
    required: false,
    paranoid: false,
  },
];

async function ensureLegalSlugAvailable(slug, excludeId = null, transaction = undefined) {
  const existing = await LegalPage.findOne({
    where: { slug },
    paranoid: false,
    transaction,
  });

  if (existing && existing.id !== excludeId) {
    throw new AppError(
      409,
      'LEGAL_PAGE_SLUG_EXISTS',
      `A legal page with slug "${slug}" already exists.`
    );
  }
}

export async function getLegalPageSummary() {
  const statusRows = await LegalPage.findAll({
    attributes: ['status', [fn('COUNT', col('id')), 'count']],
    group: ['status'],
    raw: true,
  });

  const byStatus = {};
  for (const statusKey of ALL_LEGAL_PAGE_STATUSES) {
    byStatus[statusKey] = 0;
  }

  let totalPages = 0;
  for (const row of statusRows) {
    const count = Number(row.count || 0);
    if (Object.prototype.hasOwnProperty.call(byStatus, row.status)) {
      byStatus[row.status] = count;
    }
    totalPages += count;
  }

  return {
    totalPages,
    publishedPages: byStatus[LEGAL_PAGE_STATUSES.PUBLISHED],
    draftPages: byStatus[LEGAL_PAGE_STATUSES.DRAFT],
    byStatus,
  };
}

export async function listLegalPages({
  page = 1,
  limit = 20,
  search = '',
  status,
  sortBy = 'sortOrder',
  sortOrder = 'asc',
} = {}) {
  const where = {};

  if (status) {
    where.status = status;
  }

  const trimmedSearch = typeof search === 'string' ? search.trim() : '';
  if (trimmedSearch) {
    const pattern = `%${escapeLikeTerm(trimmedSearch)}%`;
    where[Op.or] = [
      { title: { [Op.like]: pattern } },
      { slug: { [Op.like]: pattern } },
      { summary: { [Op.like]: pattern } },
    ];
  }

  const sortCol = LEGAL_PAGE_SORT_FIELDS[sortBy] || LEGAL_PAGE_SORT_FIELDS.sortOrder;
  const sortDir = String(sortOrder).toUpperCase() === 'DESC' ? 'DESC' : 'ASC';
  const offset = (page - 1) * limit;

  const { rows, count: totalItems } = await LegalPage.findAndCountAll({
    where,
    include: ADMIN_ATTRIBUTION_INCLUDE,
    distinct: true,
    order: [
      [sortCol, sortDir],
      ['title', 'ASC'],
      ['id', 'ASC'],
    ],
    limit,
    offset,
  });

  return {
    legalPages: rows.map(sanitizeLegalPageListItem),
    pagination: {
      page,
      limit,
      totalItems,
      totalPages: totalItems === 0 ? 0 : Math.ceil(totalItems / limit),
    },
  };
}

export async function getLegalPageById(id) {
  const normalizedId = assertValidLegalPageId(id);
  const page = await LegalPage.findByPk(normalizedId, {
    include: ADMIN_ATTRIBUTION_INCLUDE,
  });

  if (!page) {
    throw new AppError(404, 'LEGAL_PAGE_NOT_FOUND', 'Legal page not found.');
  }

  return sanitizeLegalPageDetail(page);
}

export async function createLegalPage(payload = {}, admin = null) {
  const title = typeof payload.title === 'string' ? payload.title.trim() : '';
  if (!title || title.length > 160) {
    throw new AppError(400, 'VALIDATION_ERROR', 'Legal page title is required (max 160 chars).', [
      { field: 'title', message: 'Title must be between 1 and 160 characters.' },
    ]);
  }

  const slug = resolveAndValidateLegalSlug(payload.slug, title);
  const content = sanitizeRichTextHtml(payload.content ?? '');
  const targetStatus = payload.status || LEGAL_PAGE_STATUSES.DRAFT;

  if (targetStatus === LEGAL_PAGE_STATUSES.PUBLISHED) {
    if (!canPublishLegalPages(admin)) {
      throw new AppError(
        403,
        'FORBIDDEN',
        'Publishing a legal page requires the legal:publish permission.'
      );
    }
    assertPublishReady({ title, slug, content });
  }

  const pageId = crypto.randomUUID();
  const now = new Date();

  await sequelize.transaction(async (transaction) => {
    await ensureLegalSlugAvailable(slug, null, transaction);

    try {
      await LegalPage.create(
        {
          id: pageId,
          title,
          slug,
          summary: payload.summary ?? null,
          content,
          status: targetStatus,
          sortOrder: payload.sortOrder ?? 0,
          seoTitle: payload.seoTitle ?? null,
          seoDescription: payload.seoDescription ?? null,
          publishedAt: targetStatus === LEGAL_PAGE_STATUSES.PUBLISHED ? now : null,
          createdByAdminId: admin?.id ?? null,
          updatedByAdminId: admin?.id ?? null,
        },
        { transaction }
      );
    } catch (err) {
      if (err?.name === 'SequelizeUniqueConstraintError') {
        throw new AppError(
          409,
          'LEGAL_PAGE_SLUG_EXISTS',
          `A legal page with slug "${slug}" already exists.`
        );
      }
      throw err;
    }
  });

  logLegalPageAudit('LEGAL_PAGE_CREATED', admin, pageId, slug, {
    status: targetStatus,
  });

  return getLegalPageById(pageId);
}

export async function updateLegalPage(id, payload = {}, admin = null) {
  const normalizedId = assertValidLegalPageId(id);
  let nextSlugForAudit = null;
  let statusChanged = false;
  let finalStatus = null;

  await sequelize.transaction(async (transaction) => {
    const page = await LegalPage.findByPk(normalizedId, {
      lock: transaction.LOCK.UPDATE,
      transaction,
    });

    if (!page) {
      throw new AppError(404, 'LEGAL_PAGE_NOT_FOUND', 'Legal page not found.');
    }

    const nextTitle =
      payload.title !== undefined ? String(payload.title).trim() : page.title;
    const nextSlug =
      payload.slug !== undefined
        ? resolveAndValidateLegalSlug(payload.slug, nextTitle)
        : page.slug;
    const nextContent =
      payload.content !== undefined ? sanitizeRichTextHtml(payload.content) : page.content;
    const nextStatus = payload.status !== undefined ? payload.status : page.status;

    if (nextSlug !== page.slug) {
      await ensureLegalSlugAvailable(nextSlug, page.id, transaction);
    }

    if (nextStatus !== page.status) {
      if (!canPublishLegalPages(admin)) {
        throw new AppError(
          403,
          'FORBIDDEN',
          'Changing legal page publish status requires the legal:publish permission.'
        );
      }
      statusChanged = true;
    }

    if (nextStatus === LEGAL_PAGE_STATUSES.PUBLISHED) {
      assertPublishReady({ title: nextTitle, slug: nextSlug, content: nextContent });
    }

    const updates = {
      title: nextTitle,
      slug: nextSlug,
      content: nextContent,
      status: nextStatus,
      updatedByAdminId: admin?.id ?? null,
    };

    if (payload.summary !== undefined) updates.summary = payload.summary;
    if (payload.sortOrder !== undefined) updates.sortOrder = payload.sortOrder;
    if (payload.seoTitle !== undefined) updates.seoTitle = payload.seoTitle;
    if (payload.seoDescription !== undefined) updates.seoDescription = payload.seoDescription;

    if (nextStatus === LEGAL_PAGE_STATUSES.PUBLISHED && (statusChanged || !page.publishedAt)) {
      updates.publishedAt = new Date();
    }

    try {
      await page.update(updates, { transaction });
    } catch (err) {
      if (err?.name === 'SequelizeUniqueConstraintError') {
        throw new AppError(
          409,
          'LEGAL_PAGE_SLUG_EXISTS',
          `A legal page with slug "${nextSlug}" already exists.`
        );
      }
      throw err;
    }

    nextSlugForAudit = nextSlug;
    finalStatus = nextStatus;
  });

  logLegalPageAudit('LEGAL_PAGE_UPDATED', admin, normalizedId, nextSlugForAudit, {
    status: finalStatus,
    statusChanged,
  });

  return getLegalPageById(normalizedId);
}

export async function updateLegalPageStatus(id, { status }, admin = null) {
  const normalizedId = assertValidLegalPageId(id);

  if (!ALL_LEGAL_PAGE_STATUSES.includes(status)) {
    throw new AppError(400, 'VALIDATION_ERROR', 'Status must be draft or published.', [
      { field: 'status', message: 'Invalid legal page status.' },
    ]);
  }

  let slugForAudit = null;

  await sequelize.transaction(async (transaction) => {
    const page = await LegalPage.findByPk(normalizedId, {
      lock: transaction.LOCK.UPDATE,
      transaction,
    });

    if (!page) {
      throw new AppError(404, 'LEGAL_PAGE_NOT_FOUND', 'Legal page not found.');
    }

    if (status === LEGAL_PAGE_STATUSES.PUBLISHED) {
      assertPublishReady({ title: page.title, slug: page.slug, content: page.content });
    }

    const updates = {
      status,
      updatedByAdminId: admin?.id ?? null,
    };

    if (status === LEGAL_PAGE_STATUSES.PUBLISHED) {
      updates.publishedAt = new Date();
    }

    await page.update(updates, { transaction });
    slugForAudit = page.slug;
  });

  logLegalPageAudit(
    status === LEGAL_PAGE_STATUSES.PUBLISHED
      ? 'LEGAL_PAGE_PUBLISHED'
      : 'LEGAL_PAGE_UNPUBLISHED',
    admin,
    normalizedId,
    slugForAudit,
    { status }
  );

  return getLegalPageById(normalizedId);
}

export async function reorderLegalPages(items = [], admin = null) {
  const ids = items.map((item) => item.id);
  const uniqueIds = new Set(ids);

  if (uniqueIds.size !== ids.length) {
    throw new AppError(
      400,
      'VALIDATION_ERROR',
      'Duplicate legal page IDs are not allowed in reorder payload.',
      [{ field: 'items', message: 'Duplicate legal page IDs detected.' }]
    );
  }

  const existing = await LegalPage.findAll({
    where: { id: { [Op.in]: ids } },
    attributes: ['id'],
  });

  if (existing.length !== ids.length) {
    throw new AppError(
      404,
      'LEGAL_PAGE_NOT_FOUND',
      'One or more legal page IDs were not found.'
    );
  }

  await sequelize.transaction(async (transaction) => {
    for (const item of items) {
      await LegalPage.update(
        {
          sortOrder: item.sortOrder,
          updatedByAdminId: admin?.id ?? null,
        },
        { where: { id: item.id }, transaction }
      );
    }
  });

  logLegalPageAudit('LEGAL_PAGES_REORDERED', admin, null, null, {
    reorderedCount: items.length,
  });

  const updated = await LegalPage.findAll({
    where: { id: { [Op.in]: ids } },
    include: ADMIN_ATTRIBUTION_INCLUDE,
    order: [
      ['sort_order', 'ASC'],
      ['title', 'ASC'],
    ],
  });

  return {
    legalPages: updated.map(sanitizeLegalPageListItem),
  };
}

export async function deleteLegalPage(id, admin = null) {
  const normalizedId = assertValidLegalPageId(id);
  let originalSlug = null;

  await sequelize.transaction(async (transaction) => {
    const page = await LegalPage.findByPk(normalizedId, {
      lock: transaction.LOCK.UPDATE,
      transaction,
    });

    if (!page) {
      throw new AppError(404, 'LEGAL_PAGE_NOT_FOUND', 'Legal page not found.');
    }

    originalSlug = page.slug;

    // Free active slug on soft delete so admins can reuse slugs safely
    await page.update(
      {
        slug: buildDeletedSlug(page.slug, page.id),
        status: LEGAL_PAGE_STATUSES.DRAFT,
        updatedByAdminId: admin?.id ?? null,
      },
      { transaction }
    );
    await page.destroy({ transaction });
  });

  logLegalPageAudit('LEGAL_PAGE_DELETED', admin, normalizedId, originalSlug);

  return { id: normalizedId, deleted: true };
}
