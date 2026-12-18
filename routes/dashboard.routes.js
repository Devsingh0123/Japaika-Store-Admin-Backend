import { Router } from 'express';
import { z } from 'zod';
import requireAdminAuth from '../middlewares/auth.middleware.js';
import { validateQuery } from '../middlewares/validate.middleware.js';
import * as dashboardController from '../controllers/dashboard.controller.js';

export const dashboardQuerySchema = z.object({
  preset: z.enum(['7d', '30d', '90d', 'this_month', 'all']).default('30d'),
  dateFrom: z.string().trim().optional(),
  dateTo: z.string().trim().optional(),
  country: z.string().trim().max(10).optional(),
  limit: z.coerce.number().int().min(1).max(20).default(5),
});

const router = Router();

router.use(requireAdminAuth);

router.get('/', validateQuery(dashboardQuerySchema), dashboardController.getDashboardOverview);

export default router;
