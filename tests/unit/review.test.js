import { describe, it, afterEach, mock } from 'node:test';
import assert from 'node:assert/strict';
import { PERMISSION_CATALOG, PERMISSION_SET } from '../../config/permissions.js';
import { normalizePermissionList } from '../../services/admin.service.js';
import {
  Review,
  REVIEW_SOURCES,
  ALL_REVIEW_SOURCES,
  REVIEW_STATUSES,
  ALL_REVIEW_STATUSES,
  ADMIN_ROLES,
} from '../../models/index.js';
import { CLOUDINARY_FOLDERS } from '../../services/media.service.js';
import {
  MAX_REVIEW_IMAGES,
} from '../../middlewares/upload.middleware.js';
import {
  assertValidReviewId,
  canModerateReviews,
  createEmptyRatingDistribution,
  buildRatingSummaryFromRows,
  serializeReviewImages,
  normalizeAdminReviewImages,
  sanitizeAdminReview,
  createAdminReview,
} from '../../services/review.service.js';

describe('Reviews Management models, permissions, summaries & helpers unit tests', () => {
  afterEach(() => {
    mock.restoreAll();
  });

  it('registers reviews permissions with advisory requires metadata and zero auto-grants', () => {
    const keys = [
      'reviews:read',
      'reviews:create',
      'reviews:update',
      'reviews:moderate',
      'reviews:delete',
    ];
    for (const key of keys) {
      assert.equal(PERMISSION_SET.has(key), true, `Expected ${key} in PERMISSION_SET`);
    }

    const readEntry = PERMISSION_CATALOG.find((item) => item.key === 'reviews:read');
    const createEntry = PERMISSION_CATALOG.find((item) => item.key === 'reviews:create');
    const moderateEntry = PERMISSION_CATALOG.find((item) => item.key === 'reviews:moderate');
    assert.equal(readEntry.module, 'reviews');
    assert.deepEqual(readEntry.requires, []);
    assert.deepEqual(createEntry.requires, ['reviews:read', 'products:read']);
    assert.deepEqual(moderateEntry.requires, ['reviews:read']);

    const normalized = normalizePermissionList(['reviews:moderate']);
    assert.deepEqual(normalized, ['reviews:moderate']);
    assert.equal(normalized.includes('reviews:read'), false);
  });

  it('defines aligned Review Sequelize schema, enums, paranoid soft-delete, and Cloudinary folder', () => {
    assert.deepEqual(ALL_REVIEW_SOURCES, [REVIEW_SOURCES.CUSTOMER, REVIEW_SOURCES.ADMIN]);
    assert.deepEqual(ALL_REVIEW_STATUSES, [
      REVIEW_STATUSES.PENDING,
      REVIEW_STATUSES.APPROVED,
      REVIEW_STATUSES.REJECTED,
    ]);
    assert.equal(Review.tableName, 'reviews');
    assert.equal(Review.options.paranoid, true);
    assert.equal(Review.rawAttributes.productId.field, 'product_id');
    assert.equal(Review.rawAttributes.userId.allowNull, true);
    assert.equal(Review.rawAttributes.orderId.allowNull, true);
    assert.equal(Review.rawAttributes.reviewerName.field, 'reviewer_name');
    assert.equal(Review.rawAttributes.reviewerLocation.field, 'reviewer_location');
    assert.equal(Review.rawAttributes.isVerifiedPurchase.field, 'is_verified_purchase');
    assert.equal(Review.rawAttributes.moderationNote.field, 'moderation_note');
    assert.equal(Review.rawAttributes.moderatedByAdminId.field, 'moderated_by_admin_id');
    assert.equal(Review.rawAttributes.moderatedAt.field, 'moderated_at');
    assert.equal(CLOUDINARY_FOLDERS.REVIEWS, 'japaika-ecom/reviews');
    assert.equal(MAX_REVIEW_IMAGES, 5);
  });

  it('validates review UUIDs, moderation permissions, and star rating distribution summaries', () => {
    const validUuid = '11111111-2222-4333-8444-555555555555';
    assert.equal(assertValidReviewId(` ${validUuid} `), validUuid);
    assert.throws(
      () => assertValidReviewId('invalid-uuid'),
      (err) => err.statusCode === 400 && err.code === 'VALIDATION_ERROR'
    );

    assert.equal(canModerateReviews({ role: ADMIN_ROLES.SUPER_ADMIN, permissions: [] }), true);
    assert.equal(
      canModerateReviews({ role: ADMIN_ROLES.EMPLOYEE, permissions: ['reviews:create'] }),
      false
    );
    assert.equal(
      canModerateReviews({ role: ADMIN_ROLES.EMPLOYEE, permissions: ['reviews:moderate'] }),
      true
    );

    assert.deepEqual(createEmptyRatingDistribution(), { 5: 0, 4: 0, 3: 0, 2: 0, 1: 0 });

    assert.deepEqual(buildRatingSummaryFromRows([]), {
      averageRating: 0,
      totalReviews: 0,
      distribution: { 5: 0, 4: 0, 3: 0, 2: 0, 1: 0 },
    });

    assert.deepEqual(
      buildRatingSummaryFromRows([
        { rating: 5, count: '3' },
        { rating: 4, count: 1 },
        { rating: 2, count: 1 },
      ]),
      {
        averageRating: 4.2,
        totalReviews: 5,
        distribution: { 5: 3, 4: 1, 3: 0, 2: 1, 1: 0 },
      }
    );
  });

  it('validates, deduplicates, and sanitizes review images and publicId namespace safety', () => {
    assert.equal(normalizeAdminReviewImages(undefined), undefined);
    assert.equal(normalizeAdminReviewImages(null), null);
    assert.equal(normalizeAdminReviewImages([]), null);

    const normalized = normalizeAdminReviewImages([
      {
        url: 'https://res.cloudinary.com/demo/image/upload/rev1.webp',
        publicId: 'japaika-ecom/reviews/rev1',
        altText: '  Gemstone closeup  ',
      },
      {
        url: 'https://res.cloudinary.com/demo/image/upload/rev1.webp',
        altText: 'Duplicate URL ignored',
      },
      {
        url: 'https://res.cloudinary.com/demo/image/upload/rev2.webp',
        publicId: 'external-site/unsafe/id',
      },
    ]);

    assert.deepEqual(normalized, [
      {
        url: 'https://res.cloudinary.com/demo/image/upload/rev1.webp',
        publicId: 'japaika-ecom/reviews/rev1',
        altText: 'Gemstone closeup',
      },
      {
        url: 'https://res.cloudinary.com/demo/image/upload/rev2.webp',
        altText: null,
      },
    ]);

    assert.throws(
      () => normalizeAdminReviewImages([{ url: 'http://insecure.example.com/a.jpg' }]),
      (err) => err.statusCode === 400 && err.code === 'VALIDATION_ERROR'
    );

    assert.throws(
      () =>
        normalizeAdminReviewImages(
          Array.from({ length: 6 }, (_, i) => ({
            url: `https://res.cloudinary.com/demo/image/upload/img-${i}.jpg`,
          }))
        ),
      (err) => err.statusCode === 400 && err.code === 'VALIDATION_ERROR'
    );

    assert.deepEqual(
      serializeReviewImages([
        {
          url: 'https://res.cloudinary.com/demo/image/upload/rev1.webp',
          publicId: 'japaika-ecom/reviews/rev1',
        },
        {
          url: 'javascript:alert(1)',
        },
      ]),
      [
        {
          url: 'https://res.cloudinary.com/demo/image/upload/rev1.webp',
          publicId: 'japaika-ecom/reviews/rev1',
          altText: null,
        },
      ]
    );
  });

  it('enforces reviews:moderate on direct non-pending creation and serializes full admin detail', async () => {
    await assert.rejects(
      () =>
        createAdminReview(
          {
            productId: '11111111-2222-4333-8444-555555555555',
            reviewerName: 'Meera Iyer',
            rating: 5,
            comment: 'Beautiful gemstone with clear lab report.',
            status: REVIEW_STATUSES.APPROVED,
          },
          { id: 'admin-1', role: ADMIN_ROLES.EMPLOYEE, permissions: ['reviews:create'] }
        ),
      (err) => err.statusCode === 403 && err.code === 'FORBIDDEN'
    );

    const sanitized = sanitizeAdminReview({
      id: '22222222-2222-4333-8444-555555555555',
      product_id: '33333333-2222-4333-8444-555555555555',
      product: {
        id: '33333333-2222-4333-8444-555555555555',
        name: 'Yellow Sapphire',
        slug: 'yellow-sapphire',
        status: 'active',
      },
      user_id: '44444444-2222-4333-8444-555555555555',
      user: {
        id: '44444444-2222-4333-8444-555555555555',
        fullName: 'Meera Iyer',
        email: 'meera@example.com',
      },
      order_id: '55555555-2222-4333-8444-555555555555',
      order: {
        id: '55555555-2222-4333-8444-555555555555',
        orderNumber: 'JPK-20261208-AAA111',
        status: 'delivered',
      },
      source: REVIEW_SOURCES.CUSTOMER,
      reviewer_name: 'Meera Iyer',
      reviewer_location: 'Chennai, IN',
      rating: 5,
      title: 'Authentic crystal',
      comment: 'Packing was great and clarity matches the photos.',
      images: JSON.stringify([
        { url: 'https://res.cloudinary.com/demo/image/upload/p.jpg', altText: 'Box photo' },
      ]),
      is_verified_purchase: 1,
      status: REVIEW_STATUSES.APPROVED,
      moderation_note: 'Verified certificate visible in photo.',
      moderatedAt: new Date('2026-12-08T05:00:00.000Z'),
      moderatedByAdmin: { id: 'adm-9', fullName: 'Moderator', email: 'mod@japaika.com' },
      createdByAdmin: null,
      updatedByAdmin: { id: 'adm-9', fullName: 'Moderator', email: 'mod@japaika.com' },
      created_at: new Date('2026-12-08T04:00:00.000Z'),
      updated_at: new Date('2026-12-08T05:00:00.000Z'),
    });

    assert.equal(sanitized.source, 'customer');
    assert.equal(sanitized.isVerifiedPurchase, true);
    assert.equal(sanitized.hasImages, true);
    assert.equal(sanitized.customer.email, 'meera@example.com');
    assert.equal(sanitized.order.orderNumber, 'JPK-20261208-AAA111');
    assert.equal(sanitized.moderationNote, 'Verified certificate visible in photo.');
    assert.equal(sanitized.moderatedByAdmin.email, 'mod@japaika.com');
  });
});
