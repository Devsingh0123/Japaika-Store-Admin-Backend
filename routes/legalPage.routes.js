import { Router } from 'express';
import { z } from 'zod';
import { ALL_LEGAL_PAGE_STATUSES } from '../models/index.js';
import requireAdminAuth, { requirePermissions } from '../middlewares/auth.middleware.js';
import { validateBody, validateQuery } from '../middlewares/validate.middleware.js';
import { UUID_REGEX } from '../services/order.service.js';
import {
  MAX_LEGAL_CONTENT_LENGTH,
  assertValidLegalPageId,
} from '../services/legalPage.service.js';
import * as legalPageController from '../controllers/legalPage.controller.js';

const nullableTextField = (maxLen, label) =>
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

const listLegalPagesQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  search: z.string().trim().max(120).optional().default(''),
  status: z.enum(ALL_LEGAL_PAGE_STATUSES).optional(),
  sortBy: z
    .enum(['sortOrder', 'title', 'slug', 'status', 'publishedAt', 'createdAt', 'updatedAt'])
    .default('sortOrder'),
  sortOrder: z.enum(['asc', 'desc']).default('asc'),
});

export const createLegalPageSchema = z
  .object({
    title: z
      .string({ error: 'Title is required.' })
      .trim()
      .min(1, 'Title is required.')
      .max(160, 'Title must not exceed 160 characters.'),
    slug: z
      .union([z.string().trim().max(150), z.null()])
      .optional()
      .transform((val) => (val === '' || val === null ? undefined : val)),
    summary: nullableTextField(320, 'Summary'),
    content: z
      .string({ error: 'Content must be a string.' })
      .max(
        MAX_LEGAL_CONTENT_LENGTH,
        `Content must not exceed ${MAX_LEGAL_CONTENT_LENGTH} characters.`
      )
      .optional()
      .default(''),
    status: z.enum(ALL_LEGAL_PAGE_STATUSES).optional(),
    sortOrder: z.coerce
      .number()
      .int()
      .min(-10000, 'sortOrder must be at least -10000.')
      .max(100000, 'sortOrder must not exceed 100000.')
      .optional(),
    seoTitle: nullableTextField(160, 'SEO title'),
    seoDescription: nullableTextField(320, 'SEO description'),
  })
  .strict();

export const updateLegalPageSchema = z
  .object({
    title: z
      .string()
      .trim()
      .min(1, 'Title cannot be empty.')
      .max(160, 'Title must not exceed 160 characters.')
      .optional(),
    slug: z.string().trim().min(1, 'Slug cannot be empty.').max(150).optional(),
    summary: nullableTextField(320, 'Summary'),
    content: z
      .string()
      .max(
        MAX_LEGAL_CONTENT_LENGTH,
        `Content must not exceed ${MAX_LEGAL_CONTENT_LENGTH} characters.`
      )
      .optional(),
    status: z.enum(ALL_LEGAL_PAGE_STATUSES).optional(),
    sortOrder: z.coerce
      .number()
      .int()
      .min(-10000, 'sortOrder must be at least -10000.')
      .max(100000, 'sortOrder must not exceed 100000.')
      .optional(),
    seoTitle: nullableTextField(160, 'SEO title'),
    seoDescription: nullableTextField(320, 'SEO description'),
  })
  .strict()
  .refine((data) => Object.keys(data).length > 0, {
    message: 'At least one field must be provided for update.',
  });

export const updateLegalPageStatusSchema = z
  .object({
    status: z.enum(ALL_LEGAL_PAGE_STATUSES, {
      error: 'Status must be draft or published.',
    }),
  })
  .strict();

export const reorderLegalPagesSchema = z
  .object({
    items: z
      .array(
        z.object({
          id: z.string().trim().regex(UUID_REGEX, 'Each item id must be a valid UUID.'),
          sortOrder: z.coerce.number().int().min(-10000).max(100000),
        })
      )
      .min(1, 'At least one item is required for reordering.')
      .max(100, 'Cannot reorder more than 100 legal pages at once.'),
  })
  .strict();

function validateLegalPageIdParam(req, _res, next) {
  try {
    assertValidLegalPageId(req.params.id);
    return next();
  } catch (err) {
    return next(err);
  }
}

const router = Router();

router.get(
  '/summary',
  requireAdminAuth,
  requirePermissions('legal:read'),
  legalPageController.getLegalPageSummary
);

router.get(
  '/',
  requireAdminAuth,
  requirePermissions('legal:read'),
  validateQuery(listLegalPagesQuerySchema),
  legalPageController.listLegalPages
);

router.patch(
  '/reorder',
  requireAdminAuth,
  requirePermissions('legal:update'),
  validateBody(reorderLegalPagesSchema),
  legalPageController.reorderLegalPages
);

router.get(
  '/:id',
  requireAdminAuth,
  requirePermissions('legal:read'),
  validateLegalPageIdParam,
  legalPageController.getLegalPageById
);

router.post(
  '/',
  requireAdminAuth,
  requirePermissions('legal:create'),
  validateBody(createLegalPageSchema),
  legalPageController.createLegalPage
);

router.patch(
  '/:id',
  requireAdminAuth,
  requirePermissions('legal:update'),
  validateLegalPageIdParam,
  validateBody(updateLegalPageSchema),
  legalPageController.updateLegalPage
);

router.patch(
  '/:id/status',
  requireAdminAuth,
  requirePermissions('legal:publish'),
  validateLegalPageIdParam,
  validateBody(updateLegalPageStatusSchema),
  legalPageController.updateLegalPageStatus
);

router.delete(
  '/:id',
  requireAdminAuth,
  requirePermissions('legal:delete'),
  validateLegalPageIdParam,
  legalPageController.deleteLegalPage
);

export default router;
