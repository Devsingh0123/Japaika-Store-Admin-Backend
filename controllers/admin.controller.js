import * as adminService from '../services/admin.service.js';
import { sendSuccess } from '../utils/http.js';

export async function getPermissionCatalog(_req, res) {
  const catalog = adminService.listPermissionCatalog();
  return sendSuccess(res, {
    message: 'Admin permission catalog retrieved successfully.',
    data: catalog,
  });
}

export async function getAdminSummary(_req, res) {
  const summary = await adminService.getAdminSummaryStats();
  return sendSuccess(res, {
    message: 'Admin summary retrieved successfully.',
    data: { summary },
  });
}

export async function listAdmins(req, res) {
  const result = await adminService.listAdmins(req.validatedQuery);
  return sendSuccess(res, {
    message: 'Admin accounts retrieved successfully.',
    data: result,
  });
}

export async function getAdminById(req, res) {
  const admin = await adminService.getAdminById(req.params.id);
  return sendSuccess(res, {
    message: 'Admin account retrieved successfully.',
    data: { admin },
  });
}

export async function createAdmin(req, res) {
  const admin = await adminService.createAdminAccount(req.body, { actor: req.admin });
  return sendSuccess(res, {
    statusCode: 201,
    message: 'Admin account created successfully.',
    data: { admin },
  });
}

export async function updateAdmin(req, res) {
  const admin = await adminService.updateAdminAccount(req.params.id, req.body, {
    actor: req.admin,
  });
  return sendSuccess(res, {
    message: 'Admin account updated successfully.',
    data: { admin },
  });
}

export async function replaceAdminPermissions(req, res) {
  const admin = await adminService.replaceAdminPermissions(req.params.id, req.body, {
    actor: req.admin,
  });
  return sendSuccess(res, {
    message: 'Admin permissions updated successfully.',
    data: { admin },
  });
}

export async function updateAdminStatus(req, res) {
  const result = await adminService.updateAdminStatus(req.params.id, req.body, {
    actor: req.admin,
  });
  return sendSuccess(res, {
    message: 'Admin status updated successfully.',
    data: result,
  });
}

export async function resetAdminPassword(req, res) {
  const result = await adminService.resetAdminPassword(req.params.id, req.body, {
    actor: req.admin,
  });
  return sendSuccess(res, {
    message: 'Admin password reset successfully.',
    data: result,
  });
}

export async function revokeAdminSessions(req, res) {
  const result = await adminService.revokeAdminSessions(req.params.id, {
    actor: req.admin,
  });
  return sendSuccess(res, {
    message: 'Admin sessions revoked successfully.',
    data: result,
  });
}

export async function deleteAdmin(req, res) {
  const result = await adminService.deleteAdminAccount(req.params.id, {
    actor: req.admin,
  });
  return sendSuccess(res, {
    message: 'Admin account deleted successfully.',
    data: result,
  });
}
