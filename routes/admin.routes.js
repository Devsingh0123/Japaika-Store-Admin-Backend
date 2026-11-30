import { Router } from 'express';
import { z } from 'zod';
import { ADMIN_ROLES, ALL_ADMIN_ROLES, ALL_ADMIN_STATUSES } from '../models/index.js';
import requireAdminAuth, { requireSuperAdmin } from '../middlewares/auth.middleware.js';
import { validateBody } from '../middlewares/validate.middleware.js';
import { UUID_REGEX } from '../services/admin.service.js';
import { AppError } from '../utils/http.js';
import * as adminController from '../controllers/admin.controller.js';

const listAdminsQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  search: z.string().trim().max(120).optional().default(''),
  role: z.enum(ALL_ADMIN_ROLES).optional(),
  status: z.enum(ALL_ADMIN_STATUSES).optional(),
  permission: z.string().trim().max(80).optional(),
  sortBy: z
    .enum(['createdAt', 'updatedAt', 'lastLoginAt', 'fullName', 'email', 'role', 'status'])
    .default('createdAt'),
  sortOrder: z.enum(['asc', 'desc']).default('desc'),
});

export const createAdminSchema = z.object({
  email: z
    .string({ error: 'Email is required.' })
    .trim()
    .min(1, 'Email is required.')
    .max(255, 'Email must not exceed 255 characters.')
    .email('Please provide a valid email address.'),
  fullName: z
    .string({ error: 'Full name is required.' })
    .trim()
    .min(2, 'Full name must be at least 2 characters.')
    .max(120, 'Full name must not exceed 120 characters.'),
  password: z
    .string({ error: 'Password is required.' })
    .min(8, 'Password must be at least 8 characters.')
    .max(128, 'Password must not exceed 128 characters.'),
  role: z.enum(ALL_ADMIN_ROLES).default(ADMIN_ROLES.EMPLOYEE),
  status: z.enum(ALL_ADMIN_STATUSES).default('active'),
  permissions: z.array(z.string().trim().min(1)).optional(),
});

export const updateAdminSchema = z
  .object({
    fullName: z
      .string()
      .trim()
      .min(2, 'Full name must be at least 2 characters.')
      .max(120, 'Full name must not exceed 120 characters.')
      .optional(),
    role: z.enum(ALL_ADMIN_ROLES).optional(),
    permissions: z.array(z.string().trim().min(1)).optional(),
  })
  .refine(
    (data) =>
      data.fullName !== undefined ||
      data.role !== undefined ||
      data.permissions !== undefined,
    { message: 'Provide at least one field (fullName, role, or permissions) to update.' }
  );

export const replacePermissionsSchema = z.object({
  permissions: z.array(z.string().trim().min(1)),
});

export const updateAdminStatusSchema = z.object({
  status: z.enum(ALL_ADMIN_STATUSES),
});

export const resetAdminPasswordSchema = z.object({
  password: z
    .string({ error: 'Password is required.' })
    .min(8, 'Password must be at least 8 characters.')
    .max(128, 'Password must not exceed 128 characters.'),
});

function validateQueryWith(schema) {
  return (req, _res, next) => {
    const parsed = schema.safeParse(req.query);
    if (!parsed.success) {
      const details = parsed.error.issues.map((issue) => ({
        field: issue.path.join('.') || 'query',
        message: issue.message,
      }));
      return next(new AppError(400, 'VALIDATION_ERROR', 'Invalid query parameters.', details));
    }
    req.validatedQuery = parsed.data;
    return next();
  };
}

function validateAdminIdParam(req, _res, next) {
  if (!UUID_REGEX.test(String(req.params.id || '').trim())) {
    return next(
      new AppError(400, 'VALIDATION_ERROR', 'Admin ID must be a valid UUID.', [
        { field: 'id', message: 'Invalid admin ID format.' },
      ])
    );
  }
  return next();
}

const router = Router();

router.get('/permissions', requireAdminAuth, requireSuperAdmin, adminController.getPermissionCatalog);
router.get('/summary', requireAdminAuth, requireSuperAdmin, adminController.getAdminSummary);

router.get(
  '/',
  requireAdminAuth,
  requireSuperAdmin,
  validateQueryWith(listAdminsQuerySchema),
  adminController.listAdmins
);
router.get('/:id', requireAdminAuth, requireSuperAdmin, validateAdminIdParam, adminController.getAdminById);

router.post(
  '/',
  requireAdminAuth,
  requireSuperAdmin,
  validateBody(createAdminSchema),
  adminController.createAdmin
);

router.patch(
  '/:id',
  requireAdminAuth,
  requireSuperAdmin,
  validateAdminIdParam,
  validateBody(updateAdminSchema),
  adminController.updateAdmin
);

router.put(
  '/:id/permissions',
  requireAdminAuth,
  requireSuperAdmin,
  validateAdminIdParam,
  validateBody(replacePermissionsSchema),
  adminController.replaceAdminPermissions
);

router.patch(
  '/:id/status',
  requireAdminAuth,
  requireSuperAdmin,
  validateAdminIdParam,
  validateBody(updateAdminStatusSchema),
  adminController.updateAdminStatus
);

router.post(
  '/:id/reset-password',
  requireAdminAuth,
  requireSuperAdmin,
  validateAdminIdParam,
  validateBody(resetAdminPasswordSchema),
  adminController.resetAdminPassword
);

router.post(
  '/:id/revoke-sessions',
  requireAdminAuth,
  requireSuperAdmin,
  validateAdminIdParam,
  adminController.revokeAdminSessions
);

router.delete(
  '/:id',
  requireAdminAuth,
  requireSuperAdmin,
  validateAdminIdParam,
  adminController.deleteAdmin
);

export default router;
