import * as dashboardService from '../services/dashboard.service.js';
import { sendSuccess } from '../utils/http.js';

export async function getDashboardOverview(req, res) {
  const dashboard = await dashboardService.getDashboardOverview({
    admin: req.admin,
    ...(req.validatedQuery || req.query),
  });

  return sendSuccess(res, {
    message: 'Dashboard overview retrieved successfully.',
    data: dashboard,
  });
}
