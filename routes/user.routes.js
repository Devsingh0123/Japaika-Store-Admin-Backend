import { Router } from 'express';
import { z } from 'zod';
import { ALL_USER_STATUSES } from '../models/index.js';
import requireAdminAuth, { requirePermissions } from '../middlewares/auth.middleware.js';
import { validateBody, validateQuery } from '../middlewares/validate.middleware.js';
import { assertValidUserId } from '../services/user.service.js';
import * as userController from '../controllers/user.controller.js';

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

const booleanField = z
  .union([z.boolean(), z.enum(['true', 'false', '1', '0'])])
  .optional()
  .transform((val) => {
    if (val === undefined) return undefined;
    if (typeof val === 'boolean') return val;
    return val === 'true' || val === '1';
  });

const userSummaryQuerySchema = z.object({
  dateFrom: z.string().trim().optional(),
  dateTo: z.string().trim().optional(),
});

const listUsersQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  search: z.string().trim().max(120).optional().default(''),
  status: z.enum(ALL_USER_STATUSES).optional(),
  isEmailVerified: booleanField,
  hasOrders: booleanField,
  dateFrom: z.string().trim().optional(),
  dateTo: z.string().trim().optional(),
  sortBy: z
    .enum(['createdAt', 'updatedAt', 'lastLoginAt', 'fullName', 'email'])
    .default('createdAt'),
  sortOrder: z.enum(['asc', 'desc']).default('desc'),
});

export const updateUserProfileSchema = z
  .object({
    fullName: nullableTextField(120, 'fullName'),
    phone: nullableTextField(20, 'phone'),
  })
  .strict();

export const blockUserSchema = z.object({
  reason: z
    .string({ error: 'Block reason is required.' })
    .trim()
    .min(3, 'Block reason must be at least 3 characters.')
    .max(255, 'Block reason must not exceed 255 characters.'),
});

export const unblockUserSchema = z.object({
  reason: nullableTextField(255, 'reason'),
});

function validateUserIdParam(req, _res, next) {
  try {
    assertValidUserId(req.params.id);
    return next();
  } catch (err) {
    return next(err);
  }
}

const router = Router();

router.get(
  '/summary',
  requireAdminAuth,
  requirePermissions('users:read'),
  validateQuery(userSummaryQuerySchema),
  userController.getUserSummary
);

router.get(
  '/',
  requireAdminAuth,
  requirePermissions('users:read'),
  validateQuery(listUsersQuerySchema),
  userController.listUsers
);

router.get(
  '/:id',
  requireAdminAuth,
  requirePermissions('users:read'),
  validateUserIdParam,
  userController.getUserById
);

router.patch(
  '/:id',
  requireAdminAuth,
  requirePermissions('users:update'),
  validateUserIdParam,
  validateBody(updateUserProfileSchema),
  userController.updateUserProfile
);

router.post(
  '/:id/block',
  requireAdminAuth,
  requirePermissions('users:block'),
  validateUserIdParam,
  validateBody(blockUserSchema),
  userController.blockUser
);

router.post(
  '/:id/unblock',
  requireAdminAuth,
  requirePermissions('users:block'),
  validateUserIdParam,
  validateBody(unblockUserSchema),
  userController.unblockUser
);

export default router;
