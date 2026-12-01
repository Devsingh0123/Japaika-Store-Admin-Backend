import { Router } from 'express';
import { z } from 'zod';
import { ALL_FAQ_STATUSES } from '../models/index.js';
import requireAdminAuth, { requirePermissions } from '../middlewares/auth.middleware.js';
import { validateBody, validateQuery } from '../middlewares/validate.middleware.js';
import { UUID_REGEX } from '../services/order.service.js';
import {
  MAX_FAQ_ANSWER_LENGTH,
  MAX_FAQ_CATEGORY_LENGTH,
  assertValidFaqId,
} from '../services/faq.service.js';
import * as faqController from '../controllers/faq.controller.js';

const nullableCategoryField = z
  .union([z.string(), z.null()])
  .optional()
  .transform((val) => {
    if (val === undefined) return undefined;
    if (val === null) return null;
    const trimmed = val.trim();
    return trimmed === '' ? null : trimmed;
  })
  .refine(
    (val) => val === undefined || val === null || val.length <= MAX_FAQ_CATEGORY_LENGTH,
    {
      message: `Category must not exceed ${MAX_FAQ_CATEGORY_LENGTH} characters.`,
    }
  );

const booleanQueryField = z
  .union([z.boolean(), z.enum(['true', 'false', '1', '0'])])
  .optional()
  .transform((val) => {
    if (val === undefined) return undefined;
    if (typeof val === 'boolean') return val;
    return val === 'true' || val === '1';
  });

const listFaqsQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  search: z.string().trim().max(120).optional().default(''),
  status: z.enum(ALL_FAQ_STATUSES).optional(),
  category: z.string().trim().max(MAX_FAQ_CATEGORY_LENGTH).optional(),
  uncategorized: booleanQueryField,
  sortBy: z
    .enum(['sortOrder', 'category', 'question', 'status', 'publishedAt', 'createdAt', 'updatedAt'])
    .default('sortOrder'),
  sortOrder: z.enum(['asc', 'desc']).default('asc'),
});

export const createFaqSchema = z
  .object({
    category: nullableCategoryField,
    question: z
      .string({ error: 'Question is required.' })
      .trim()
      .min(1, 'Question is required.')
      .max(300, 'Question must not exceed 300 characters.'),
    answer: z
      .string({ error: 'Answer must be a string.' })
      .max(MAX_FAQ_ANSWER_LENGTH, `Answer must not exceed ${MAX_FAQ_ANSWER_LENGTH} characters.`)
      .optional()
      .default(''),
    status: z.enum(ALL_FAQ_STATUSES).optional(),
    sortOrder: z.coerce
      .number()
      .int()
      .min(-10000, 'sortOrder must be at least -10000.')
      .max(100000, 'sortOrder must not exceed 100000.')
      .optional(),
  })
  .strict();

export const updateFaqSchema = z
  .object({
    category: nullableCategoryField,
    question: z
      .string()
      .trim()
      .min(1, 'Question cannot be empty.')
      .max(300, 'Question must not exceed 300 characters.')
      .optional(),
    answer: z
      .string()
      .max(MAX_FAQ_ANSWER_LENGTH, `Answer must not exceed ${MAX_FAQ_ANSWER_LENGTH} characters.`)
      .optional(),
    status: z.enum(ALL_FAQ_STATUSES).optional(),
    sortOrder: z.coerce
      .number()
      .int()
      .min(-10000, 'sortOrder must be at least -10000.')
      .max(100000, 'sortOrder must not exceed 100000.')
      .optional(),
  })
  .strict()
  .refine((data) => Object.keys(data).length > 0, {
    message: 'At least one field must be provided for update.',
  });

export const updateFaqStatusSchema = z
  .object({
    status: z.enum(ALL_FAQ_STATUSES, {
      error: 'Status must be draft or published.',
    }),
  })
  .strict();

export const reorderFaqsSchema = z
  .object({
    items: z
      .array(
        z.object({
          id: z.string().trim().regex(UUID_REGEX, 'Each item id must be a valid UUID.'),
          sortOrder: z.coerce.number().int().min(-10000).max(100000),
        })
      )
      .min(1, 'At least one item is required for reordering.')
      .max(100, 'Cannot reorder more than 100 FAQs at once.'),
  })
  .strict();

function validateFaqIdParam(req, _res, next) {
  try {
    assertValidFaqId(req.params.id);
    return next();
  } catch (err) {
    return next(err);
  }
}

const router = Router();

router.get(
  '/summary',
  requireAdminAuth,
  requirePermissions('faqs:read'),
  faqController.getFaqSummary
);

router.get(
  '/',
  requireAdminAuth,
  requirePermissions('faqs:read'),
  validateQuery(listFaqsQuerySchema),
  faqController.listFaqs
);

router.patch(
  '/reorder',
  requireAdminAuth,
  requirePermissions('faqs:update'),
  validateBody(reorderFaqsSchema),
  faqController.reorderFaqs
);

router.get(
  '/:id',
  requireAdminAuth,
  requirePermissions('faqs:read'),
  validateFaqIdParam,
  faqController.getFaqById
);

router.post(
  '/',
  requireAdminAuth,
  requirePermissions('faqs:create'),
  validateBody(createFaqSchema),
  faqController.createFaq
);

router.patch(
  '/:id',
  requireAdminAuth,
  requirePermissions('faqs:update'),
  validateFaqIdParam,
  validateBody(updateFaqSchema),
  faqController.updateFaq
);

router.patch(
  '/:id/status',
  requireAdminAuth,
  requirePermissions('faqs:publish'),
  validateFaqIdParam,
  validateBody(updateFaqStatusSchema),
  faqController.updateFaqStatus
);

router.delete(
  '/:id',
  requireAdminAuth,
  requirePermissions('faqs:delete'),
  validateFaqIdParam,
  faqController.deleteFaq
);

export default router;
