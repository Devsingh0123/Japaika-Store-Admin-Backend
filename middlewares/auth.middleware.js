import { Admin, ADMIN_ROLES, ALL_ADMIN_ROLES, ADMIN_STATUSES } from '../models/index.js';
import { PERMISSION_SET } from '../config/permissions.js';
import { ADMIN_AUTH_INCLUDE, sanitizeAdmin } from '../services/auth.service.js';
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
  const admin = await Admin.findByPk(payload.sub, {
    include: ADMIN_AUTH_INCLUDE,
  });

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

    if (req.admin.role === ADMIN_ROLES.SUPER_ADMIN) {
      return next();
    }

    const grantedSet = new Set(Array.isArray(req.admin.permissions) ? req.admin.permissions : []);
    const hasAll = flatPermissions.every((key) => grantedSet.has(key));

    if (!hasAll) {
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

    if (req.admin.role === ADMIN_ROLES.SUPER_ADMIN) {
      return next();
    }

    const grantedSet = new Set(Array.isArray(req.admin.permissions) ? req.admin.permissions : []);
    const hasAny = flatPermissions.some((key) => grantedSet.has(key));

    if (!hasAny) {
      return next(new AppError(403, 'FORBIDDEN', 'Insufficient permissions for this operation.'));
    }

    return next();
  };
}

export default requireAdminAuth;
