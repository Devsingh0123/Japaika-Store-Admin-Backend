import crypto from 'node:crypto';
import { Op, fn, col } from 'sequelize';
import {
  sequelize,
  Admin,
  AdminRefreshToken,
  AdminPermission,
  ADMIN_ROLES,
  ALL_ADMIN_ROLES,
  ADMIN_STATUSES,
  ALL_ADMIN_STATUSES,
} from '../models/index.js';
import {
  ALL_PERMISSION_KEYS,
  PERMISSION_MODULES,
  isValidPermissionKey,
} from '../config/permissions.js';
import {
  ADMIN_AUTH_INCLUDE,
  hashPassword,
  normalizeEmail,
  sanitizeAdmin,
} from './auth.service.js';
import { AppError } from '../utils/http.js';

export const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

const ADMIN_SORT_FIELDS = Object.freeze({
  createdAt: 'created_at',
  updatedAt: 'updated_at',
  lastLoginAt: 'last_login_at',
  fullName: 'full_name',
  email: 'email',
  role: 'role',
  status: 'status',
});

function logAdminAudit(action, actor, targetAdminId, details = {}) {
  if (process.env.NODE_ENV === 'test') return;
  console.info(
    JSON.stringify({
      type: 'admin_audit',
      domain: 'admins',
      action,
      targetAdminId,
      actorId: actor?.id ?? null,
      actorRole: actor?.role ?? null,
      ...details,
      timestamp: new Date().toISOString(),
    })
  );
}

function escapeLikeTerm(term) {
  return String(term).replace(/[\\%_]/g, '\\$&');
}

export function normalizePermissionList(rawPermissions) {
  if (rawPermissions === undefined) return undefined;
  if (!Array.isArray(rawPermissions)) {
    throw new AppError(400, 'VALIDATION_ERROR', 'permissions must be an array of strings.', [
      { field: 'permissions', message: 'permissions must be an array.' },
    ]);
  }

  const invalid = [];
  const normalized = new Set();

  for (const item of rawPermissions) {
    const key = typeof item === 'string' ? item.trim() : '';
    if (!isValidPermissionKey(key)) {
      invalid.push(String(item));
    } else {
      normalized.add(key);
    }
  }

  if (invalid.length > 0) {
    throw new AppError(
      400,
      'INVALID_PERMISSION_KEY',
      `Unknown permission key(s): ${invalid.join(', ')}`,
      [{ field: 'permissions', message: `Unsupported permission key(s): ${invalid.join(', ')}` }]
    );
  }

  return Array.from(normalized).sort();
}

function serializeAdminRecord(admin, { activeSessionCount = 0 } = {}) {
  const base = sanitizeAdmin(admin);
  const updatedAt = admin.updated_at ?? admin.updatedAt ?? null;

  return {
    ...base,
    activeSessionCount: Number(activeSessionCount || 0),
    updatedAt: updatedAt instanceof Date ? updatedAt.toISOString() : updatedAt,
  };
}

async function countActiveSessionsMap(adminIds, transaction) {
  if (!Array.isArray(adminIds) || adminIds.length === 0) {
    return new Map();
  }

  const rows = await AdminRefreshToken.findAll({
    where: {
      adminId: { [Op.in]: adminIds },
      revokedAt: null,
      expiresAt: { [Op.gt]: new Date() },
    },
    attributes: ['adminId', [fn('COUNT', col('id')), 'count']],
    group: ['admin_id'],
    raw: true,
    transaction,
  });

  const result = new Map();
  for (const row of rows) {
    const id = row.adminId ?? row.admin_id;
    result.set(id, Number(row.count || 0));
  }
  return result;
}

async function loadSerializedAdmin(adminId, transaction) {
  const [admin, sessionMap] = await Promise.all([
    Admin.findByPk(adminId, {
      include: ADMIN_AUTH_INCLUDE,
      transaction,
    }),
    countActiveSessionsMap([adminId], transaction),
  ]);

  if (!admin) {
    throw new AppError(404, 'ADMIN_NOT_FOUND', 'Admin account not found.');
  }

  return serializeAdminRecord(admin, {
    activeSessionCount: sessionMap.get(adminId) || 0,
  });
}

async function lockAdminOrThrow(adminId, transaction) {
  const admin = await Admin.findByPk(adminId, {
    lock: transaction.LOCK.UPDATE,
    transaction,
  });

  if (!admin) {
    throw new AppError(404, 'ADMIN_NOT_FOUND', 'Admin account not found.');
  }

  return admin;
}

async function assertGovernanceSafety({
  actorId,
  targetAdmin,
  nextRole,
  nextStatus,
  transaction,
}) {
  const isSelf = Boolean(actorId && actorId === targetAdmin.id);

  if (isSelf) {
    if (nextRole && nextRole !== ADMIN_ROLES.SUPER_ADMIN) {
      throw new AppError(
        400,
        'SELF_ACTION_NOT_ALLOWED',
        'You cannot demote your own Super Admin role.'
      );
    }

    if (nextStatus && nextStatus !== ADMIN_STATUSES.ACTIVE) {
      throw new AppError(
        400,
        'SELF_ACTION_NOT_ALLOWED',
        'You cannot suspend or archive your own admin account.'
      );
    }
  }

  const demotingSuperAdmin =
    targetAdmin.role === ADMIN_ROLES.SUPER_ADMIN &&
    nextRole &&
    nextRole !== ADMIN_ROLES.SUPER_ADMIN;
  const deactivatingSuperAdmin =
    targetAdmin.role === ADMIN_ROLES.SUPER_ADMIN &&
    targetAdmin.status === ADMIN_STATUSES.ACTIVE &&
    nextStatus &&
    nextStatus !== ADMIN_STATUSES.ACTIVE;

  if (demotingSuperAdmin || deactivatingSuperAdmin) {
    const otherActiveSuperAdmins = await Admin.findAll({
      where: {
        role: ADMIN_ROLES.SUPER_ADMIN,
        status: ADMIN_STATUSES.ACTIVE,
        id: { [Op.ne]: targetAdmin.id },
      },
      attributes: ['id'],
      lock: transaction.LOCK.UPDATE,
      transaction,
    });

    if (otherActiveSuperAdmins.length === 0) {
      throw new AppError(
        409,
        'LAST_SUPER_ADMIN_PROTECTED',
        'Cannot demote, suspend, or delete the last active Super Admin account.'
      );
    }
  }
}

async function syncAdminPermissionRows(adminId, permissionKeys, transaction) {
  await AdminPermission.destroy({
    where: { adminId },
    transaction,
  });

  if (permissionKeys.length === 0) {
    return;
  }

  await AdminPermission.bulkCreate(
    permissionKeys.map((permissionKey) => ({
      id: crypto.randomUUID(),
      adminId,
      permissionKey,
    })),
    { transaction }
  );
}

// --- Read Operations ---

export function listPermissionCatalog() {
  return {
    modules: PERMISSION_MODULES,
    keys: [...ALL_PERMISSION_KEYS],
  };
}

export async function getAdminSummaryStats() {
  const [statusRows, roleRows] = await Promise.all([
    Admin.findAll({
      attributes: ['status', [fn('COUNT', col('id')), 'count']],
      group: ['status'],
      raw: true,
    }),
    Admin.findAll({
      attributes: ['role', [fn('COUNT', col('id')), 'count']],
      group: ['role'],
      raw: true,
    }),
  ]);

  const byStatus = {};
  for (const s of ALL_ADMIN_STATUSES) byStatus[s] = 0;

  let totalAdmins = 0;
  for (const row of statusRows) {
    const count = Number(row.count || 0);
    if (Object.prototype.hasOwnProperty.call(byStatus, row.status)) {
      byStatus[row.status] = count;
    }
    totalAdmins += count;
  }

  const byRole = {};
  for (const r of ALL_ADMIN_ROLES) byRole[r] = 0;
  for (const row of roleRows) {
    const count = Number(row.count || 0);
    if (Object.prototype.hasOwnProperty.call(byRole, row.role)) {
      byRole[row.role] = count;
    }
  }

  return {
    totalAdmins,
    byStatus,
    byRole,
  };
}

export async function listAdmins({
  page = 1,
  limit = 20,
  search = '',
  role,
  status,
  permission,
  sortBy = 'createdAt',
  sortOrder = 'desc',
} = {}) {
  const where = {};

  if (role) where.role = role;
  if (status) where.status = status;

  const trimmedSearch = typeof search === 'string' ? search.trim() : '';
  if (trimmedSearch) {
    const likePattern = `%${escapeLikeTerm(trimmedSearch)}%`;
    where[Op.or] = [
      { email: { [Op.like]: likePattern } },
      { fullName: { [Op.like]: likePattern } },
      ...(UUID_REGEX.test(trimmedSearch) ? [{ id: trimmedSearch }] : []),
    ];
  }

  if (permission) {
    if (!isValidPermissionKey(permission)) {
      throw new AppError(400, 'INVALID_PERMISSION_KEY', `Unknown permission key: ${permission}`, [
        { field: 'permission', message: `Unsupported permission key: ${permission}` },
      ]);
    }

    const matchingRows = await AdminPermission.findAll({
      where: { permissionKey: permission },
      attributes: ['adminId'],
      raw: true,
    });
    const matchedIds = matchingRows.map((row) => row.adminId ?? row.admin_id);

    const permFilter =
      role && role !== ADMIN_ROLES.SUPER_ADMIN
        ? { id: { [Op.in]: matchedIds } }
        : {
            [Op.or]: [
              { role: ADMIN_ROLES.SUPER_ADMIN },
              ...(matchedIds.length > 0 ? [{ id: { [Op.in]: matchedIds } }] : []),
            ],
          };

    where[Op.and] = [...(where[Op.and] || []), permFilter];
  }

  const sortCol = ADMIN_SORT_FIELDS[sortBy] || ADMIN_SORT_FIELDS.createdAt;
  const sortDir = String(sortOrder).toUpperCase() === 'ASC' ? 'ASC' : 'DESC';
  const offset = (page - 1) * limit;

  const { count: totalItems, rows } = await Admin.findAndCountAll({
    where,
    distinct: true,
    order: [
      [sortCol, sortDir],
      ['id', 'ASC'],
    ],
    limit,
    offset,
  });

  const adminIds = rows.map((row) => row.id);
  const [permRows, sessionMap] = await Promise.all([
    adminIds.length > 0
      ? AdminPermission.findAll({
          where: { adminId: { [Op.in]: adminIds } },
          attributes: ['adminId', 'permissionKey'],
          raw: true,
        })
      : Promise.resolve([]),
    countActiveSessionsMap(adminIds),
  ]);

  const permsByAdminId = new Map();
  for (const row of permRows) {
    const id = row.adminId ?? row.admin_id;
    const key = row.permissionKey ?? row.permission_key;
    if (!permsByAdminId.has(id)) {
      permsByAdminId.set(id, []);
    }
    permsByAdminId.get(id).push(key);
  }

  const items = rows.map((row) => {
    const plain = row.get({ plain: true });
    plain.permissions = permsByAdminId.get(row.id) || [];
    return serializeAdminRecord(plain, {
      activeSessionCount: sessionMap.get(row.id) || 0,
    });
  });

  return {
    items,
    pagination: {
      page,
      limit,
      totalItems,
      totalPages: totalItems === 0 ? 1 : Math.ceil(totalItems / limit),
    },
  };
}

export async function getAdminById(adminId) {
  return loadSerializedAdmin(adminId);
}

// --- Write Operations (Super Admin Exclusive) ---

export async function createAdminAccount(
  {
    email,
    fullName,
    password,
    role = ADMIN_ROLES.EMPLOYEE,
    status = ADMIN_STATUSES.ACTIVE,
    permissions,
  } = {},
  { actor } = {}
) {
  const normalizedEmail = normalizeEmail(email);
  const normalizedPerms =
    permissions === undefined ? [] : normalizePermissionList(permissions);

  if (role === ADMIN_ROLES.SUPER_ADMIN && normalizedPerms.length > 0) {
    throw new AppError(
      400,
      'SUPER_ADMIN_PERMISSIONS_IMMUTABLE',
      'Super Admin accounts always have full unrestricted access and do not accept explicit permission lists.',
      [{ field: 'permissions', message: 'Omit or pass an empty array for super_admin accounts.' }]
    );
  }

  const passwordHash = await hashPassword(password);
  const adminId = crypto.randomUUID();

  await sequelize.transaction(async (transaction) => {
    const existing = await Admin.findOne({
      where: { email: normalizedEmail },
      paranoid: false,
      lock: transaction.LOCK.UPDATE,
      transaction,
    });

    if (existing) {
      throw new AppError(
        409,
        'ADMIN_EMAIL_EXISTS',
        'An admin account with this email address already exists.'
      );
    }

    await Admin.create(
      {
        id: adminId,
        email: normalizedEmail,
        passwordHash,
        fullName: String(fullName).trim(),
        role,
        status,
      },
      { transaction }
    );

    // Explicit permissions only; zero permissions by default for admin & employee
    if (role !== ADMIN_ROLES.SUPER_ADMIN && normalizedPerms.length > 0) {
      await syncAdminPermissionRows(adminId, normalizedPerms, transaction);
    }
  });

  const created = await loadSerializedAdmin(adminId);
  logAdminAudit('admin.created', actor, adminId, {
    role,
    status,
    permissionCount: role === ADMIN_ROLES.SUPER_ADMIN ? ALL_PERMISSION_KEYS.length : normalizedPerms.length,
  });

  return created;
}

export async function updateAdminAccount(
  adminId,
  { fullName, role, permissions } = {},
  { actor } = {}
) {
  const normalizedPerms = normalizePermissionList(permissions);

  await sequelize.transaction(async (transaction) => {
    const target = await lockAdminOrThrow(adminId, transaction);
    const previousRole = target.role;
    const effectiveRole = role ?? previousRole;

    await assertGovernanceSafety({
      actorId: actor?.id,
      targetAdmin: target,
      nextRole: role,
      transaction,
    });

    if (effectiveRole === ADMIN_ROLES.SUPER_ADMIN) {
      if (normalizedPerms !== undefined && normalizedPerms.length > 0) {
        throw new AppError(
          400,
          'SUPER_ADMIN_PERMISSIONS_IMMUTABLE',
          'Super Admin accounts always have full unrestricted access and do not use granular permissions.',
          [{ field: 'permissions', message: 'Cannot set granular permissions on super_admin.' }]
        );
      }
      // Clean up any leftover granular rows when promoting to super_admin
      await syncAdminPermissionRows(adminId, [], transaction);
    } else if (
      previousRole === ADMIN_ROLES.SUPER_ADMIN &&
      effectiveRole !== ADMIN_ROLES.SUPER_ADMIN
    ) {
      // Demoting a Super Admin always resets permissions to empty unless explicitly reassigned
      await syncAdminPermissionRows(adminId, normalizedPerms ?? [], transaction);
    } else if (normalizedPerms !== undefined) {
      await syncAdminPermissionRows(adminId, normalizedPerms, transaction);
    }

    const updates = {};
    if (fullName !== undefined) updates.fullName = String(fullName).trim();
    if (role !== undefined && role !== previousRole) updates.role = role;

    if (Object.keys(updates).length > 0) {
      await target.update(updates, { transaction });
    }
  });

  const updated = await loadSerializedAdmin(adminId);
  logAdminAudit('admin.updated', actor, adminId, {
    role: updated.role,
    permissionsUpdated: permissions !== undefined,
  });

  return updated;
}

export async function replaceAdminPermissions(
  adminId,
  { permissions } = {},
  { actor } = {}
) {
  const normalizedPerms = normalizePermissionList(permissions ?? []);

  await sequelize.transaction(async (transaction) => {
    const target = await lockAdminOrThrow(adminId, transaction);

    if (target.role === ADMIN_ROLES.SUPER_ADMIN) {
      throw new AppError(
        400,
        'SUPER_ADMIN_PERMISSIONS_IMMUTABLE',
        'Super Admin accounts always have full unrestricted access and cannot have granular permissions assigned.'
      );
    }

    await syncAdminPermissionRows(adminId, normalizedPerms, transaction);
  });

  const updated = await loadSerializedAdmin(adminId);
  logAdminAudit('admin.permissions_updated', actor, adminId, {
    permissionCount: normalizedPerms.length,
    permissions: normalizedPerms,
  });

  return updated;
}

export async function updateAdminStatus(adminId, { status } = {}, { actor } = {}) {
  let revokedSessionsCount = 0;

  await sequelize.transaction(async (transaction) => {
    const target = await lockAdminOrThrow(adminId, transaction);

    await assertGovernanceSafety({
      actorId: actor?.id,
      targetAdmin: target,
      nextStatus: status,
      transaction,
    });

    if (target.status !== status) {
      await target.update({ status }, { transaction });
    }

    if (status === ADMIN_STATUSES.SUSPENDED) {
      const [revoked] = await AdminRefreshToken.update(
        { revokedAt: new Date() },
        { where: { adminId, revokedAt: null }, transaction }
      );
      revokedSessionsCount = Number(revoked || 0);
    }
  });

  const updated = await loadSerializedAdmin(adminId);
  logAdminAudit('admin.status_updated', actor, adminId, {
    status,
    revokedSessionsCount,
  });

  return { admin: updated, revokedSessionsCount };
}

export async function resetAdminPassword(adminId, { password } = {}, { actor } = {}) {
  if (actor?.id && actor.id === adminId) {
    throw new AppError(
      400,
      'SELF_ACTION_NOT_ALLOWED',
      'Use PATCH /api/v1/auth/password with your current password to change your own password.'
    );
  }

  const passwordHash = await hashPassword(password);
  let revokedSessionsCount = 0;

  await sequelize.transaction(async (transaction) => {
    const target = await lockAdminOrThrow(adminId, transaction);
    await target.update({ passwordHash }, { transaction });

    const [revoked] = await AdminRefreshToken.update(
      { revokedAt: new Date() },
      { where: { adminId, revokedAt: null }, transaction }
    );
    revokedSessionsCount = Number(revoked || 0);
  });

  const updated = await loadSerializedAdmin(adminId);
  logAdminAudit('admin.password_reset', actor, adminId, { revokedSessionsCount });

  return { admin: updated, revokedSessionsCount };
}

export async function revokeAdminSessions(adminId, { actor } = {}) {
  const existing = await Admin.findByPk(adminId, { attributes: ['id'] });
  if (!existing) {
    throw new AppError(404, 'ADMIN_NOT_FOUND', 'Admin account not found.');
  }

  const [revoked] = await AdminRefreshToken.update(
    { revokedAt: new Date() },
    { where: { adminId, revokedAt: null } }
  );
  const revokedSessionsCount = Number(revoked || 0);

  logAdminAudit('admin.sessions_revoked', actor, adminId, { revokedSessionsCount });

  return { adminId, revokedSessionsCount };
}

export async function deleteAdminAccount(adminId, { actor } = {}) {
  let revokedSessionsCount = 0;

  await sequelize.transaction(async (transaction) => {
    const target = await lockAdminOrThrow(adminId, transaction);

    await assertGovernanceSafety({
      actorId: actor?.id,
      targetAdmin: target,
      nextStatus: ADMIN_STATUSES.SUSPENDED,
      transaction,
    });

    await target.update({ status: ADMIN_STATUSES.SUSPENDED }, { transaction });

    const [revoked] = await AdminRefreshToken.update(
      { revokedAt: new Date() },
      { where: { adminId, revokedAt: null }, transaction }
    );
    revokedSessionsCount = Number(revoked || 0);

    await syncAdminPermissionRows(adminId, [], transaction);
    await target.destroy({ transaction });
  });

  logAdminAudit('admin.deleted', actor, adminId, { revokedSessionsCount });

  return { id: adminId, deleted: true, revokedSessionsCount };
}
