import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  Admin,
  AdminRefreshToken,
  ADMIN_ROLES,
  ALL_ADMIN_ROLES,
  ALL_ADMIN_STATUSES,
} from '../../models/index.js';
import {
  normalizeEmail,
  validatePasswordStrength,
  hashPassword,
  verifyPassword,
  verifyPasswordTimingSafe,
  parsePermissionsJson,
  resolveEffectivePermissions,
} from '../../services/auth.service.js';
import {
  requireRoles,
  requireSuperAdmin,
  requirePermissions,
  requireAnyPermission,
} from '../../middlewares/auth.middleware.js';
import { ALL_PERMISSION_KEYS } from '../../config/permissions.js';

describe('Admin password & email helpers', () => {
  it('normalizes email by trimming whitespace and lowercasing', () => {
    assert.equal(normalizeEmail('  Super.Admin@Japaika.COM  '), 'super.admin@japaika.com');
  });

  it('validates password strength and rejects weak passwords', () => {
    assert.equal(validatePasswordStrength('StrongPass123!'), true);
    assert.throws(() => validatePasswordStrength('short1A'), { code: 'WEAK_PASSWORD' });
    assert.throws(() => validatePasswordStrength('alllowercase123'), { code: 'WEAK_PASSWORD' });
    assert.throws(() => validatePasswordStrength('ALLUPPERCASE123'), { code: 'WEAK_PASSWORD' });
    assert.throws(() => validatePasswordStrength('NoNumbersHere!'), { code: 'WEAK_PASSWORD' });
  });

  it('hashes and verifies passwords with bcryptjs, including timing-safe missing hash check', async () => {
    const hash = await hashPassword('AdminSecret2026!', 10);
    assert.equal(hash.startsWith('$2'), true);
    assert.equal(await verifyPassword('AdminSecret2026!', hash), true);
    assert.equal(await verifyPassword('WrongSecret2026!', hash), false);
    assert.equal(await verifyPasswordTimingSafe('SomePassword123!', null), false);
    assert.equal(await verifyPasswordTimingSafe('AdminSecret2026!', hash), true);
  });
});

describe('RBAC requireRoles, requireSuperAdmin & requirePermissions middlewares', () => {
  it('throws configuration error on empty or unknown roles / permission keys', () => {
    assert.throws(() => requireRoles(), /at least one valid admin role/);
    assert.throws(() => requireRoles('unknown_role'), /Unknown admin role/);
    assert.throws(() => requirePermissions(), /at least one valid permission key/);
    assert.throws(() => requirePermissions('unknown:perm'), /Unknown permission key/);
    assert.throws(() => requireAnyPermission(), /at least one valid permission key/);
    assert.throws(() => requireAnyPermission('unknown:perm'), /Unknown permission key/);
  });

  it('enforces authentication (401), active status (403), and allowed roles (403 / next)', () => {
    const guard = requireRoles(ADMIN_ROLES.SUPER_ADMIN, ADMIN_ROLES.ADMIN);

    let errUnauth;
    guard({}, {}, (err) => {
      errUnauth = err;
    });
    assert.equal(errUnauth?.statusCode, 401);
    assert.equal(errUnauth?.code, 'UNAUTHORIZED');

    let errSuspended;
    guard(
      { admin: { id: 'a1', role: ADMIN_ROLES.SUPER_ADMIN, status: 'suspended' } },
      {},
      (err) => {
        errSuspended = err;
      }
    );
    assert.equal(errSuspended?.statusCode, 403);
    assert.equal(errSuspended?.code, 'ACCOUNT_SUSPENDED');

    let errForbidden;
    guard(
      { admin: { id: 'a1', role: ADMIN_ROLES.EMPLOYEE, status: 'active' } },
      {},
      (err) => {
        errForbidden = err;
      }
    );
    assert.equal(errForbidden?.statusCode, 403);
    assert.equal(errForbidden?.code, 'FORBIDDEN');

    let allowed = false;
    guard(
      { admin: { id: 'a1', role: ADMIN_ROLES.ADMIN, status: 'active' } },
      {},
      (err) => {
        if (!err) allowed = true;
      }
    );
    assert.equal(allowed, true);
  });

  it('restricts requireSuperAdmin strictly to active super_admin accounts', () => {
    let errNonSuper;
    requireSuperAdmin(
      { admin: { id: 'a1', role: ADMIN_ROLES.ADMIN, status: 'active', permissions: ['orders:read'] } },
      {},
      (err) => {
        errNonSuper = err;
      }
    );
    assert.equal(errNonSuper?.statusCode, 403);
    assert.equal(errNonSuper?.code, 'FORBIDDEN');

    let superAllowed = false;
    requireSuperAdmin(
      { admin: { id: 'a1', role: ADMIN_ROLES.SUPER_ADMIN, status: 'active', permissions: ALL_PERMISSION_KEYS } },
      {},
      (err) => {
        if (!err) superAllowed = true;
      }
    );
    assert.equal(superAllowed, true);
  });

  it('enforces explicit permissions for admin/employee and full bypass for super_admin', () => {
    const refundGuard = requirePermissions('orders:read', 'orders:refund');

    let missingPermErr;
    refundGuard(
      { admin: { id: 'a1', role: ADMIN_ROLES.EMPLOYEE, status: 'active', permissions: ['orders:read'] } },
      {},
      (err) => {
        missingPermErr = err;
      }
    );
    assert.equal(missingPermErr?.statusCode, 403);
    assert.equal(missingPermErr?.code, 'FORBIDDEN');

    let hasAllAllowed = false;
    refundGuard(
      {
        admin: {
          id: 'a1',
          role: ADMIN_ROLES.ADMIN,
          status: 'active',
          permissions: ['orders:read', 'orders:refund'],
        },
      },
      {},
      (err) => {
        if (!err) hasAllAllowed = true;
      }
    );
    assert.equal(hasAllAllowed, true);

    let superBypass = false;
    refundGuard(
      { admin: { id: 'a0', role: ADMIN_ROLES.SUPER_ADMIN, status: 'active', permissions: [] } },
      {},
      (err) => {
        if (!err) superBypass = true;
      }
    );
    assert.equal(superBypass, true);
  });

  it('resolves zero permissions by default for admin/employee and all keys for super_admin', () => {
    assert.deepEqual(resolveEffectivePermissions(ADMIN_ROLES.ADMIN, []), []);
    assert.deepEqual(resolveEffectivePermissions(ADMIN_ROLES.EMPLOYEE, []), []);
    assert.deepEqual(parsePermissionsJson('["orders:read","categories:read"]'), [
      'orders:read',
      'categories:read',
    ]);
    assert.deepEqual(parsePermissionsJson('invalid-json'), []);
    assert.deepEqual(
      resolveEffectivePermissions(ADMIN_ROLES.EMPLOYEE, '["orders:refund","unknown:key","orders:read"]'),
      ['orders:read', 'orders:refund']
    );
    assert.deepEqual(
      resolveEffectivePermissions(ADMIN_ROLES.EMPLOYEE, ['orders:refund', 'unknown:key', 'orders:read']),
      ['orders:read', 'orders:refund']
    );
    assert.deepEqual(
      resolveEffectivePermissions(ADMIN_ROLES.SUPER_ADMIN, []),
      [...ALL_PERMISSION_KEYS]
    );
  });
});

describe('Sequelize models alignment with shared DATABASE_SCHEMA.md', () => {
  it('defines admins and admin_refresh_tokens with exact snake_case columns and 3-role + permissions JSON schema', () => {
    assert.equal(Admin.getTableName(), 'admins');
    assert.equal(Admin.options.paranoid, true);
    assert.deepEqual(
      Object.values(Admin.rawAttributes).map((a) => a.field),
      [
        'id',
        'email',
        'password_hash',
        'full_name',
        'role',
        'permissions',
        'status',
        'last_login_at',
        'created_at',
        'updated_at',
        'deleted_at',
      ]
    );
    assert.deepEqual(Admin.rawAttributes.role.values, ['super_admin', 'admin', 'employee']);
    assert.deepEqual(ALL_ADMIN_ROLES, ['super_admin', 'admin', 'employee']);
    assert.deepEqual(Admin.rawAttributes.status.values, [...ALL_ADMIN_STATUSES]);

    assert.equal(AdminRefreshToken.getTableName(), 'admin_refresh_tokens');
    assert.equal(AdminRefreshToken.options.updatedAt, false);
    assert.deepEqual(
      Object.values(AdminRefreshToken.rawAttributes).map((a) => a.field),
      [
        'id',
        'admin_id',
        'token_hash',
        'family_id',
        'expires_at',
        'revoked_at',
        'replaced_by_token_id',
        'ip_address',
        'user_agent',
        'created_at',
      ]
    );
  });
});
