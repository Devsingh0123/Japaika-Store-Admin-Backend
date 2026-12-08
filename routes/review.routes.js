import { Router } from 'express';
import { z } from 'zod';
import { ALL_REVIEW_SOURCES, ALL_REVIEW_STATUSES } from '../models/index.js';
import requireAdminAuth, { requirePermissions } from '../middlewares/auth.middleware.js';
import { uploadReviewImages, MAX_REVIEW_IMAGES } from '../middlewares/upload.middleware.js';
import { AppError } from '../utils/http.js';
import { validateBody, validateQuery } from '../middlewares/validate.middleware.js';
import { UUID_REGEX } from '../services/order.service.js';
import {
  MAX_MODERATION_NOTE_LENGTH,
  MAX_REVIEW_COMMENT_LENGTH,
  MAX_REVIEW_TITLE_LENGTH,
  MAX_REVIEWER_LOCATION_LENGTH,
  MAX_REVIEWER_NAME_LENGTH,
  MIN_REVIEW_COMMENT_LENGTH,
  assertValidReviewId,
} from '../services/review.service.js';
import { isSafeJapaikaEcomPublicId } from '../services/media.service.js';
import * as reviewController from '../controllers/review.controller.js';

const nullableTrimmedString = (maxLen, label) =>
  z
    .union([z.string(), z.null()])
    .optional()
    .transform((val) => {
      if (val === undefined) return undefined;
      if (val === null) return null;
      const trimmed = val.trim();
      return trimmed === '' ? null : trimmed;
    })
    .refine((val) => val === undefined || val === null || val.length <= maxLen, {
      message: `${label} must not exceed ${maxLen} characters.`,
    });

const optionalBooleanField = z
  .union([z.boolean(), z.enum(['true', 'false', '1', '0'])])
  .optional()
  .transform((val) => {
    if (val === undefined) return undefined;
    if (typeof val === 'boolean') return val;
    return val === 'true' || val === '1';
  });

const reviewImageItemSchema = z
  .object({
    url: z
      .string({ error: 'Image URL is required.' })
      .trim()
      .min(1, 'Image URL is required.')
      .max(500, 'Image URL must not exceed 500 characters.')
      .refine((val) => {
        try {
          return new URL(val).protocol === 'https:';
        } catch {
          return false;
        }
      }, 'Image URL must be a valid https:// URL.'),
    publicId: z
      .string()
      .trim()
      .max(300, 'Image publicId must not exceed 300 characters.')
      .nullable()
      .optional()
      .transform((val) => {
        if (val === undefined || val === null || val === '') return undefined;
        return val;
      })
      .refine((val) => val === undefined || isSafeJapaikaEcomPublicId(val), {
        message: 'publicId must belong to the japaika-ecom/ storage namespace.',
      }),
    altText: nullableTrimmedString(160, 'Image altText'),
  })
  .strict();

const reviewImagesField = z
  .union([
    z
      .array(reviewImageItemSchema)
      .max(MAX_REVIEW_IMAGES, `A review can include at most ${MAX_REVIEW_IMAGES} images.`),
    z.null(),
  ])
  .optional();

const reviewRatingField = z.coerce
  .number({ error: 'Rating must be an integer between 1 and 5.' })
  .int('Rating must be a whole number between 1 and 5.')
  .min(1, 'Rating must be between 1 and 5.')
  .max(5, 'Rating must be between 1 and 5.');

const reviewSummaryQuerySchema = z
  .object({
    productId: z.string().trim().regex(UUID_REGEX, 'Invalid productId UUID format.').optional(),
  })
  .strict();

const listReviewsQuerySchema = z
  .object({
    page: z.coerce.number().int().min(1).default(1),
    limit: z.coerce.number().int().min(1).max(100).default(20),
    search: z.string().trim().max(120).optional().default(''),
    productId: z.string().trim().regex(UUID_REGEX, 'Invalid productId UUID format.').optional(),
    userId: z.string().trim().regex(UUID_REGEX, 'Invalid userId UUID format.').optional(),
    orderId: z.string().trim().regex(UUID_REGEX, 'Invalid orderId UUID format.').optional(),
    status: z.enum(ALL_REVIEW_STATUSES).optional(),
    source: z.enum(ALL_REVIEW_SOURCES).optional(),
    rating: z.coerce.number().int().min(1).max(5).optional(),
    verifiedOnly: optionalBooleanField,
    withImages: optionalBooleanField,
    sortBy: z
      .enum(['createdAt', 'updatedAt', 'rating', 'status', 'moderatedAt'])
      .default('createdAt'),
    sortOrder: z.enum(['asc', 'desc']).default('desc'),
  })
  .strict();

export const createAdminReviewSchema = z
  .object({
    productId: z
      .string({ error: 'productId is required.' })
      .trim()
      .regex(UUID_REGEX, 'productId must be a valid UUID.'),
    reviewerName: z
      .string({ error: 'reviewerName is required.' })
      .trim()
      .min(2, 'reviewerName must be at least 2 characters.')
      .max(
        MAX_REVIEWER_NAME_LENGTH,
        `reviewerName must not exceed ${MAX_REVIEWER_NAME_LENGTH} characters.`
      ),
    reviewerLocation: nullableTrimmedString(MAX_REVIEWER_LOCATION_LENGTH, 'reviewerLocation'),
    rating: reviewRatingField,
    title: nullableTrimmedString(MAX_REVIEW_TITLE_LENGTH, 'Title'),
    comment: z
      .string({ error: 'Review comment is required.' })
      .trim()
      .min(
        MIN_REVIEW_COMMENT_LENGTH,
        `Review comment must be at least ${MIN_REVIEW_COMMENT_LENGTH} characters.`
      )
      .max(
        MAX_REVIEW_COMMENT_LENGTH,
        `Review comment must not exceed ${MAX_REVIEW_COMMENT_LENGTH} characters.`
      ),
    images: reviewImagesField,
    isVerifiedPurchase: optionalBooleanField,
    status: z.enum(ALL_REVIEW_STATUSES).optional(),
    moderationNote: nullableTrimmedString(MAX_MODERATION_NOTE_LENGTH, 'moderationNote'),
  })
  .strict();

export const updateAdminReviewSchema = z
  .object({
    productId: z.string().trim().regex(UUID_REGEX, 'productId must be a valid UUID.').optional(),
    reviewerName: z
      .string()
      .trim()
      .min(2, 'reviewerName must be at least 2 characters.')
      .max(
        MAX_REVIEWER_NAME_LENGTH,
        `reviewerName must not exceed ${MAX_REVIEWER_NAME_LENGTH} characters.`
      )
      .optional(),
    reviewerLocation: nullableTrimmedString(MAX_REVIEWER_LOCATION_LENGTH, 'reviewerLocation'),
    rating: reviewRatingField.optional(),
    title: nullableTrimmedString(MAX_REVIEW_TITLE_LENGTH, 'Title'),
    comment: z
      .string()
      .trim()
      .min(
        MIN_REVIEW_COMMENT_LENGTH,
        `Review comment must be at least ${MIN_REVIEW_COMMENT_LENGTH} characters.`
      )
      .max(
        MAX_REVIEW_COMMENT_LENGTH,
        `Review comment must not exceed ${MAX_REVIEW_COMMENT_LENGTH} characters.`
      )
      .optional(),
    images: reviewImagesField,
    isVerifiedPurchase: optionalBooleanField,
    status: z.enum(ALL_REVIEW_STATUSES).optional(),
    moderationNote: nullableTrimmedString(MAX_MODERATION_NOTE_LENGTH, 'moderationNote'),
  })
  .strict();

function requireUpdateFieldsOrFiles(req, _res, next) {
  if (Object.keys(req.body || {}).length === 0 && !(req.files?.length > 0)) {
    return next(
      new AppError(400, 'VALIDATION_ERROR', 'Invalid request data.', [
        {
          field: 'body',
          message: 'At least one field or uploaded image must be provided for update.',
        },
      ])
    );
  }
  return next();
}

export const moderateReviewSchema = z
  .object({
    status: z.enum(ALL_REVIEW_STATUSES, {
      error: 'Status must be pending, approved, or rejected.',
    }),
    moderationNote: nullableTrimmedString(MAX_MODERATION_NOTE_LENGTH, 'moderationNote'),
  })
  .strict();

function validateReviewIdParam(req, _res, next) {
  try {
    assertValidReviewId(req.params.id);
    return next();
  } catch (err) {
    return next(err);
  }
}

const router = Router();

router.get(
  '/summary',
  requireAdminAuth,
  requirePermissions('reviews:read'),
  validateQuery(reviewSummaryQuerySchema),
  reviewController.getReviewSummary
);

router.get(
  '/',
  requireAdminAuth,
  requirePermissions('reviews:read'),
  validateQuery(listReviewsQuerySchema),
  reviewController.listReviews
);

router.get(
  '/:id',
  requireAdminAuth,
  requirePermissions('reviews:read'),
  validateReviewIdParam,
  reviewController.getReviewById
);

router.post(
  '/',
  requireAdminAuth,
  requirePermissions('reviews:create'),
  uploadReviewImages(),
  validateBody(createAdminReviewSchema),
  reviewController.createReview
);

router.patch(
  '/:id',
  requireAdminAuth,
  requirePermissions('reviews:update'),
  validateReviewIdParam,
  uploadReviewImages(),
  validateBody(updateAdminReviewSchema),
  requireUpdateFieldsOrFiles,
  reviewController.updateReview
);

router.patch(
  '/:id/status',
  requireAdminAuth,
  requirePermissions('reviews:moderate'),
  validateReviewIdParam,
  validateBody(moderateReviewSchema),
  reviewController.moderateReview
);

router.delete(
  '/:id',
  requireAdminAuth,
  requirePermissions('reviews:delete'),
  validateReviewIdParam,
  reviewController.deleteReview
);

export default router;
