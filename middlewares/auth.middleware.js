import { Admin, ADMIN_ROLES, ALL_ADMIN_ROLES, ADMIN_STATUSES } from '../models/index.js';
import { PERMISSION_SET } from '../config/permissions.js';
import { sanitizeAdmin } from '../services/auth.service.js';
import { ACCESS_COOKIE_NAME, verifyAccessToken } from '../services/token.service.js';
import { AppError } from '../utils/http.js';

function assertAuthenticatedActiveAdmin(req) {
  if (!req.admin || !req.admin.id) {
    throw new AppError(401, 'UNAUTHORIZED', 'Authentication required.');
  }

  if (req.admin.status && req.admin.status !== ADMIN_STATUSES.ACTIVE) {
    throw new AppError(403, 'ACCOUNT_SUSPENDED', 'Admin account is suspended.');
  }
}

export async function requireAdminAuth(req, _res, next) {
  const accessToken = req.cookies?.[ACCESS_COOKIE_NAME];
  if (!accessToken) {
    return next(new AppError(401, 'UNAUTHORIZED', 'Authentication required.'));
  }

  const payload = verifyAccessToken(accessToken);
  const admin = await Admin.findByPk(payload.sub);

  if (!admin) {
    return next(new AppError(401, 'UNAUTHORIZED', 'Authentication required.'));
  }

  if (admin.status !== ADMIN_STATUSES.ACTIVE) {
    return next(new AppError(403, 'ACCOUNT_SUSPENDED', 'Admin account is suspended.'));
  }

  req.admin = sanitizeAdmin(admin);
  return next();
}

export function requireRoles(...allowedRoles) {
  const flatRoles = allowedRoles.flat();

  if (flatRoles.length === 0) {
    throw new Error('requireRoles requires at least one valid admin role');
  }

  for (const role of flatRoles) {
    if (!ALL_ADMIN_ROLES.includes(role)) {
      throw new Error(`Unknown admin role in requireRoles: "${role}"`);
    }
  }

  return (req, _res, next) => {
    try {
      assertAuthenticatedActiveAdmin(req);
    } catch (err) {
      return next(err);
    }

    if (!flatRoles.includes(req.admin.role)) {
      return next(new AppError(403, 'FORBIDDEN', 'Insufficient role permissions for this operation.'));
    }

    return next();
  };
}

export function requireSuperAdmin(req, res, next) {
  return requireRoles(ADMIN_ROLES.SUPER_ADMIN)(req, res, next);
}

export function hasPermission(admin, permissionKey) {
  if (!admin || admin.status !== ADMIN_STATUSES.ACTIVE) {
    return false;
  }
  if (admin.role === ADMIN_ROLES.SUPER_ADMIN) {
    return true;
  }
  return Array.isArray(admin.permissions) && admin.permissions.includes(permissionKey);
}

export function hasAllPermissions(admin, requiredPermissions = []) {
  if (!admin || admin.status !== ADMIN_STATUSES.ACTIVE) {
    return false;
  }
  if (admin.role === ADMIN_ROLES.SUPER_ADMIN) {
    return true;
  }
  const grantedSet = new Set(Array.isArray(admin.permissions) ? admin.permissions : []);
  return requiredPermissions.every((key) => grantedSet.has(key));
}

export function hasAnyPermission(admin, candidatePermissions = []) {
  if (!admin || admin.status !== ADMIN_STATUSES.ACTIVE) {
    return false;
  }
  if (admin.role === ADMIN_ROLES.SUPER_ADMIN) {
    return true;
  }
  const grantedSet = new Set(Array.isArray(admin.permissions) ? admin.permissions : []);
  return candidatePermissions.some((key) => grantedSet.has(key));
}

export function requirePermissions(...requiredPermissions) {
  const flatPermissions = requiredPermissions.flat();

  if (flatPermissions.length === 0) {
    throw new Error('requirePermissions requires at least one valid permission key');
  }

  for (const permissionKey of flatPermissions) {
    if (!PERMISSION_SET.has(permissionKey)) {
      throw new Error(`Unknown permission key in requirePermissions: "${permissionKey}"`);
    }
  }

  return (req, _res, next) => {
    try {
      assertAuthenticatedActiveAdmin(req);
    } catch (err) {
      return next(err);
    }

    if (!hasAllPermissions(req.admin, flatPermissions)) {
      return next(new AppError(403, 'FORBIDDEN', 'Insufficient permissions for this operation.'));
    }

    return next();
  };
}

export function requireAnyPermission(...candidatePermissions) {
  const flatPermissions = candidatePermissions.flat();

  if (flatPermissions.length === 0) {
    throw new Error('requireAnyPermission requires at least one valid permission key');
  }

  for (const permissionKey of flatPermissions) {
    if (!PERMISSION_SET.has(permissionKey)) {
      throw new Error(`Unknown permission key in requireAnyPermission: "${permissionKey}"`);
    }
  }

  return (req, _res, next) => {
    try {
      assertAuthenticatedActiveAdmin(req);
    } catch (err) {
      return next(err);
    }

    if (!hasAnyPermission(req.admin, flatPermissions)) {
      return next(new AppError(403, 'FORBIDDEN', 'Insufficient permissions for this operation.'));
    }

    return next();
  };
}

export default requireAdminAuth;
