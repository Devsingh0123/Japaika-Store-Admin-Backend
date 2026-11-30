import { describe, it, afterEach, mock } from 'node:test';
import assert from 'node:assert/strict';
import {
  PERMISSION_CATALOG,
  PERMISSION_MODULES,
  ALL_PERMISSION_KEYS,
  PERMISSION_SET,
  isValidPermissionKey,
} from '../../config/permissions.js';
import {
  sequelize,
  Admin,
  AdminRefreshToken,
  AdminPermission,
  ADMIN_ROLES,
  ADMIN_STATUSES,
} from '../../models/index.js';
import {
  normalizePermissionList,
  listPermissionCatalog,
  updateAdminAccount,
  updateAdminStatus,
  deleteAdminAccount,
} from '../../services/admin.service.js';

describe('Admin permission catalog & governance unit tests', () => {
  afterEach(() => {
    mock.restoreAll();
  });

  it('defines unique, well-formed permission keys and valid dependency hints', () => {
    assert.ok(PERMISSION_CATALOG.length > 0);
    assert.equal(PERMISSION_SET.size, PERMISSION_CATALOG.length);

    for (const item of PERMISSION_CATALOG) {
      assert.match(item.key, /^[a-z]+(?::[a-z]+)+$/);
      assert.ok(item.module);
      assert.ok(item.label);
      assert.ok(item.description);
      assert.ok(Array.isArray(item.requires));
      for (const dep of item.requires) {
        assert.equal(
          isValidPermissionKey(dep),
          true,
          `Dependency ${dep} for ${item.key} must exist in PERMISSION_CATALOG`
        );
      }
    }

    const catalog = listPermissionCatalog();
    assert.equal(catalog.modules, PERMISSION_MODULES);
    assert.deepEqual(catalog.keys, [...ALL_PERMISSION_KEYS]);
  });

  it('keeps explicit permissions strictly as assigned with no automatic dependency grants', () => {
    const result = normalizePermissionList(['orders:refund', 'categories:create', 'orders:refund']);
    assert.deepEqual(result, ['categories:create', 'orders:refund']);
    assert.equal(result.includes('orders:read'), false);
    assert.equal(result.includes('categories:read'), false);
    assert.deepEqual(normalizePermissionList([]), []);
  });

  it('rejects unknown or malformed permission keys with INVALID_PERMISSION_KEY', () => {
    assert.throws(
      () => normalizePermissionList(['orders:read', 'admins:create']),
      (err) => err.statusCode === 400 && err.code === 'INVALID_PERMISSION_KEY'
    );
    assert.throws(
      () => normalizePermissionList(['nonexistent:permission']),
      (err) => err.statusCode === 400 && err.code === 'INVALID_PERMISSION_KEY'
    );
  });

  it('protects the last active super_admin from demotion, suspension, and archival', async () => {
    const lastSuperId = '11111111-1111-4111-8111-111111111111';
    const otherActorId = '22222222-2222-4222-8222-222222222222';
    const fakeTx = { LOCK: { UPDATE: 'UPDATE' } };

    mock.method(sequelize, 'transaction', async (fn) => fn(fakeTx));
    mock.method(Admin, 'findByPk', async (id) => ({
      id,
      role: ADMIN_ROLES.SUPER_ADMIN,
      status: ADMIN_STATUSES.ACTIVE,
      async update() {},
      async destroy() {},
    }));
    mock.method(Admin, 'findAll', async () => []);

    await assert.rejects(
      () =>
        updateAdminAccount(lastSuperId, { role: ADMIN_ROLES.ADMIN }, { actor: { id: otherActorId } }),
      (err) => err.statusCode === 409 && err.code === 'LAST_SUPER_ADMIN_PROTECTED'
    );

    await assert.rejects(
      () =>
        updateAdminStatus(
          lastSuperId,
          { status: ADMIN_STATUSES.SUSPENDED },
          { actor: { id: otherActorId } }
        ),
      (err) => err.statusCode === 409 && err.code === 'LAST_SUPER_ADMIN_PROTECTED'
    );

    await assert.rejects(
      () => deleteAdminAccount(lastSuperId, { actor: { id: otherActorId } }),
      (err) => err.statusCode === 409 && err.code === 'LAST_SUPER_ADMIN_PROTECTED'
    );
  });

  it('resets permissions to empty when a super_admin is demoted without explicit reassignment', async () => {
    const targetId = '11111111-1111-4111-8111-111111111111';
    const actorId = '22222222-2222-4222-8222-222222222222';
    const fakeTx = { LOCK: { UPDATE: 'UPDATE' } };
    let currentRole = ADMIN_ROLES.SUPER_ADMIN;
    let destroyCalledWith = null;
    let bulkCreatedRows = null;

    mock.method(sequelize, 'transaction', async (fn) => fn(fakeTx));
    mock.method(Admin, 'findAll', async (opts) => {
      if (opts?.attributes?.includes('id')) {
        return [{ id: actorId }];
      }
      return [];
    });
    mock.method(Admin, 'findByPk', async (id) => ({
      id,
      email: 'demoted@japaika.com',
      fullName: 'Demoted Admin',
      role: currentRole,
      status: ADMIN_STATUSES.ACTIVE,
      adminPermissions: [],
      async update(updates) {
        if (updates.role) currentRole = updates.role;
      },
    }));
    mock.method(AdminPermission, 'destroy', async (opts) => {
      destroyCalledWith = opts.where;
      return 1;
    });
    mock.method(AdminPermission, 'bulkCreate', async (rows) => {
      bulkCreatedRows = rows;
      return rows;
    });
    mock.method(AdminRefreshToken, 'findAll', async () => []);

    const result = await updateAdminAccount(
      targetId,
      { role: ADMIN_ROLES.ADMIN },
      { actor: { id: actorId, role: ADMIN_ROLES.SUPER_ADMIN } }
    );

    assert.equal(result.role, ADMIN_ROLES.ADMIN);
    assert.deepEqual(result.permissions, []);
    assert.deepEqual(destroyCalledWith, { adminId: targetId });
    assert.equal(bulkCreatedRows, null);
  });
});
