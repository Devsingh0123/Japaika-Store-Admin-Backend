import * as userService from '../services/user.service.js';
import { sendSuccess } from '../utils/http.js';

export async function getUserSummary(req, res) {
  const summary = await userService.getUserSummaryStats(req.validatedQuery || req.query);

  return sendSuccess(res, {
    message: 'Customer summary retrieved successfully.',
    data: { summary },
  });
}

export async function listUsers(req, res) {
  const result = await userService.listUsers(req.validatedQuery || req.query);

  return sendSuccess(res, {
    message: 'Customers retrieved successfully.',
    data: result,
  });
}

export async function getUserById(req, res) {
  const user = await userService.getAdminUserById(req.params.id);

  return sendSuccess(res, {
    message: 'Customer retrieved successfully.',
    data: { user },
  });
}

export async function updateUserProfile(req, res) {
  const user = await userService.updateAdminUserProfile(req.params.id, req.body, req.admin);

  return sendSuccess(res, {
    message: 'Customer details updated successfully.',
    data: { user },
  });
}

export async function blockUser(req, res) {
  const result = await userService.blockUser(req.params.id, req.body, req.admin);

  return sendSuccess(res, {
    message: 'Customer account blocked successfully.',
    data: result,
  });
}

export async function unblockUser(req, res) {
  const result = await userService.unblockUser(req.params.id, req.body, req.admin);

  return sendSuccess(res, {
    message: 'Customer account unblocked successfully.',
    data: result,
  });
}
