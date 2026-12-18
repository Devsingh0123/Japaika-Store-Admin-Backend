import { describe, it, afterEach, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import request from 'supertest';
import app from '../../app.js';
import {
  sequelize,
  Admin,
  AdminRefreshToken,
  ADMIN_ROLES,
  ADMIN_STATUSES,
} from '../../models/index.js';
import { ALL_PERMISSION_KEYS } from '../../config/permissions.js';
import { hashPassword } from '../../services/auth.service.js';

function extractCookies(setCookieHeaders = []) {
  const cookies = {};
  for (const header of setCookieHeaders) {
    const [pair] = header.split(';');
    const eqIndex = pair.indexOf('=');
    cookies[pair.slice(0, eqIndex).trim()] = {
      value: pair.slice(eqIndex + 1).trim(),
      raw: header,
    };
  }
  return cookies;
}

describe('Super Admin Management API integration tests (/api/v1/admins)', () => {
  const testAdminEmails = new Set();

  async function seedAndLoginAdmin({
    label = 'admin',
    role = ADMIN_ROLES.SUPER_ADMIN,
    permissions = [],
    password = 'AdminMgmtPass123!',
  } = {}) {
    const email = `test.admmgmt.${label}.${crypto.randomUUID()}@japaika-admin-test.local`;
    testAdminEmails.add(email);

    const admin = await Admin.create({
      id: crypto.randomUUID(),
      email,
      passwordHash: await hashPassword(password, 10),
      fullName: `Mgmt ${label}`,
      role,
      permissions: role === ADMIN_ROLES.SUPER_ADMIN ? [] : permissions,
      status: ADMIN_STATUSES.ACTIVE,
    });

    const loginRes = await request(app).post('/api/v1/auth/login').send({ email, password });
    const cookies = extractCookies(loginRes.headers['set-cookie']);
    return {
      admin,
      email,
      password,
      cookieHeader: `japaika_admin_access=${cookies.japaika_admin_access.value}`,
      refreshCookieHeader: `japaika_admin_refresh=${cookies.japaika_admin_refresh.value}`,
    };
  }

  afterEach(async () => {
    delete process.env.DISABLE_RATE_LIMIT;

    for (const email of testAdminEmails) {
      const admin = await Admin.findOne({ where: { email }, paranoid: false });
      if (admin) {
        await AdminRefreshToken.destroy({ where: { adminId: admin.id } });
        await Admin.destroy({ where: { id: admin.id }, force: true });
      }
    }
    testAdminEmails.clear();
  });

  after(async () => {
    await sequelize.close();
  });

  it('restricts /api/v1/admins* exclusively to super_admin and serves permission catalog with dependency hints', async () => {
    process.env.DISABLE_RATE_LIMIT = 'true';

    const unauthRes = await request(app).get('/api/v1/admins');
    assert.equal(unauthRes.status, 401);

    const regularAdmin = await seedAndLoginAdmin({
      label: 'regular-admin',
      role: ADMIN_ROLES.ADMIN,
      permissions: ['orders:read', 'categories:read'],
    });
    const employee = await seedAndLoginAdmin({
      label: 'employee',
      role: ADMIN_ROLES.EMPLOYEE,
      permissions: ['products:read'],
    });
    const superAdmin = await seedAndLoginAdmin({
      label: 'super',
      role: ADMIN_ROLES.SUPER_ADMIN,
    });

    for (const cookieHeader of [regularAdmin.cookieHeader, employee.cookieHeader]) {
      const listDenied = await request(app).get('/api/v1/admins').set('Cookie', cookieHeader);
      assert.equal(listDenied.status, 403);
      assert.equal(listDenied.body.error.code, 'FORBIDDEN');

      const permsDenied = await request(app)
        .get('/api/v1/admins/permissions')
        .set('Cookie', cookieHeader);
      assert.equal(permsDenied.status, 403);

      const createDenied = await request(app)
        .post('/api/v1/admins')
        .set('Cookie', cookieHeader)
        .send({
          email: `blocked.${crypto.randomUUID()}@japaika-admin-test.local`,
          fullName: 'Unauthorized Create',
          password: 'StrongPass123!',
          role: 'employee',
        });
      assert.equal(createDenied.status, 403);
    }

    const catalogRes = await request(app)
      .get('/api/v1/admins/permissions')
      .set('Cookie', superAdmin.cookieHeader);
    assert.equal(catalogRes.status, 200);
    assert.deepEqual(catalogRes.body.data.keys, [...ALL_PERMISSION_KEYS]);

    const ordersGroup = catalogRes.body.data.modules.find((m) => m.module === 'orders');
    const refundPerm = ordersGroup.permissions.find((p) => p.key === 'orders:refund');
    assert.deepEqual(refundPerm.requires, ['orders:read']);

    const usersGroup = catalogRes.body.data.modules.find((m) => m.module === 'users');
    assert.equal(usersGroup.moduleLabel, 'Users');
    assert.deepEqual(
      usersGroup.permissions.map((p) => ({
        key: p.key,
        label: p.label,
        requires: p.requires,
      })),
      [
        { key: 'users:read', label: 'View Users', requires: [] },
        { key: 'users:update', label: 'Edit Users', requires: ['users:read'] },
        { key: 'users:block', label: 'Block & Unblock Users', requires: ['users:read'] },
      ]
    );
    assert.ok(
      usersGroup.permissions.every((p) => !/customer/i.test(`${p.label} ${p.description}`))
    );

    const summaryRes = await request(app)
      .get('/api/v1/admins/summary')
      .set('Cookie', superAdmin.cookieHeader);
    assert.equal(summaryRes.status, 200);
    assert.ok(summaryRes.body.data.summary.totalAdmins >= 3);
    assert.ok(summaryRes.body.data.summary.byRole.super_admin >= 1);
  });

  it('creates admin/employee with zero default permissions, enforces explicit-only live permissions without auto-grants, and handles demotion resets', async () => {
    process.env.DISABLE_RATE_LIMIT = 'true';
    const superAdmin = await seedAndLoginAdmin({
      label: 'super-owner',
      role: ADMIN_ROLES.SUPER_ADMIN,
    });

    const empEmail = `test.admmgmt.emp.${crypto.randomUUID()}@japaika-admin-test.local`;
    testAdminEmails.add(empEmail);
    const empPassword = 'EmployeeInit123!';

    // 1. Create employee without permissions -> strictly []
    const createRes = await request(app)
      .post('/api/v1/admins')
      .set('Cookie', superAdmin.cookieHeader)
      .send({
        email: empEmail,
        fullName: 'Zero Perms Employee',
        password: empPassword,
        role: 'employee',
      });
    assert.equal(createRes.status, 201);
    const createdEmp = createRes.body.data.admin;
    assert.equal(createdEmp.role, 'employee');
    assert.equal(createdEmp.status, 'active');
    assert.deepEqual(createdEmp.permissions, []);

    // Duplicate email rejected with 409
    const dupRes = await request(app)
      .post('/api/v1/admins')
      .set('Cookie', superAdmin.cookieHeader)
      .send({
        email: empEmail.toUpperCase(),
        fullName: 'Dup',
        password: empPassword,
        role: 'admin',
      });
    assert.equal(dupRes.status, 409);
    assert.equal(dupRes.body.error.code, 'ADMIN_EMAIL_EXISTS');

    // 2. Employee logs in -> 0 permissions everywhere (403 on module routes)
    const empLogin = await request(app)
      .post('/api/v1/auth/login')
      .send({ email: empEmail, password: empPassword });
    assert.equal(empLogin.status, 200);
    assert.deepEqual(empLogin.body.data.admin.permissions, []);
    const empCookies = extractCookies(empLogin.headers['set-cookie']);
    const empCookieHeader = `japaika_admin_access=${empCookies.japaika_admin_access.value}`;
    const empRefreshHeader = `japaika_admin_refresh=${empCookies.japaika_admin_refresh.value}`;

    const blockedCatRes = await request(app).get('/api/v1/categories').set('Cookie', empCookieHeader);
    assert.equal(blockedCatRes.status, 403);

    // 3. Grant ONLY categories:create (requires categories:read in UI hints) -> NO automatic categories:read grant!
    const grantCreateOnlyRes = await request(app)
      .put(`/api/v1/admins/${createdEmp.id}/permissions`)
      .set('Cookie', superAdmin.cookieHeader)
      .send({ permissions: ['categories:create'] });
    assert.equal(grantCreateOnlyRes.status, 200);
    assert.deepEqual(grantCreateOnlyRes.body.data.admin.permissions, ['categories:create']);

    // categories:read must STILL return 403 because dependencies are never auto-granted
    const stillBlockedRead = await request(app)
      .get('/api/v1/categories')
      .set('Cookie', empCookieHeader);
    assert.equal(stillBlockedRead.status, 403);

    // Now explicitly grant categories:read too -> immediately accessible on same token without re-login!
    const grantReadRes = await request(app)
      .put(`/api/v1/admins/${createdEmp.id}/permissions`)
      .set('Cookie', superAdmin.cookieHeader)
      .send({ permissions: ['categories:read', 'categories:create'] });
    assert.equal(grantReadRes.status, 200);
    assert.deepEqual(grantReadRes.body.data.admin.permissions, [
      'categories:create',
      'categories:read',
    ]);

    const allowedReadRes = await request(app)
      .get('/api/v1/categories')
      .set('Cookie', empCookieHeader);
    assert.equal(allowedReadRes.status, 200);

    // Filter /api/v1/admins by ?permission=... (JSON_CONTAINS + super_admin inclusion)
    const permFilterRes = await request(app)
      .get(`/api/v1/admins?search=${encodeURIComponent(empEmail)}&permission=categories:read`)
      .set('Cookie', superAdmin.cookieHeader);
    assert.equal(permFilterRes.status, 200);
    assert.equal(permFilterRes.body.data.items.length, 1);
    assert.equal(permFilterRes.body.data.items[0].id, createdEmp.id);

    const permFilterMissRes = await request(app)
      .get(`/api/v1/admins?search=${encodeURIComponent(empEmail)}&permission=orders:refund`)
      .set('Cookie', superAdmin.cookieHeader);
    assert.equal(permFilterMissRes.status, 200);
    assert.equal(permFilterMissRes.body.data.items.length, 0);

    // 4. Promote to super_admin (clears granular rows, returns full permissions), then demote back -> resets to []!
    const promoteRes = await request(app)
      .patch(`/api/v1/admins/${createdEmp.id}`)
      .set('Cookie', superAdmin.cookieHeader)
      .send({ role: 'super_admin' });
    assert.equal(promoteRes.status, 200);
    assert.equal(promoteRes.body.data.admin.role, 'super_admin');
    assert.deepEqual(promoteRes.body.data.admin.permissions, [...ALL_PERMISSION_KEYS]);

    // Super admin accounts reject PUT /:id/permissions
    const immutableSuperPerms = await request(app)
      .put(`/api/v1/admins/${createdEmp.id}/permissions`)
      .set('Cookie', superAdmin.cookieHeader)
      .send({ permissions: ['orders:read'] });
    assert.equal(immutableSuperPerms.status, 400);
    assert.equal(immutableSuperPerms.body.error.code, 'SUPER_ADMIN_PERMISSIONS_IMMUTABLE');

    // Demote back to 'admin' without passing permissions -> permissions reset to []!
    const demoteRes = await request(app)
      .patch(`/api/v1/admins/${createdEmp.id}`)
      .set('Cookie', superAdmin.cookieHeader)
      .send({ role: 'admin', fullName: 'Demoted Staff Admin' });
    assert.equal(demoteRes.status, 200);
    assert.equal(demoteRes.body.data.admin.role, 'admin');
    assert.equal(demoteRes.body.data.admin.fullName, 'Demoted Staff Admin');
    assert.deepEqual(demoteRes.body.data.admin.permissions, []);

    const readAfterDemote = await request(app)
      .get('/api/v1/categories')
      .set('Cookie', empCookieHeader);
    assert.equal(readAfterDemote.status, 403);

    // 5. Reset password revokes existing refresh sessions & updates credentials
    const resetRes = await request(app)
      .post(`/api/v1/admins/${createdEmp.id}/reset-password`)
      .set('Cookie', superAdmin.cookieHeader)
      .send({ password: 'ResetStrongPass789!' });
    assert.equal(resetRes.status, 200);
    assert.equal(resetRes.body.data.revokedSessionsCount, 1);

    const refreshAfterReset = await request(app)
      .post('/api/v1/auth/refresh')
      .set('Cookie', empRefreshHeader);
    assert.equal(refreshAfterReset.status, 401);

    // 6. Suspend blocks immediate requests & archival soft-deletes cleanly
    const suspendRes = await request(app)
      .patch(`/api/v1/admins/${createdEmp.id}/status`)
      .set('Cookie', superAdmin.cookieHeader)
      .send({ status: 'suspended' });
    assert.equal(suspendRes.status, 200);
    assert.equal(suspendRes.body.data.admin.status, 'suspended');

    const meWhileSuspended = await request(app)
      .get('/api/v1/auth/me')
      .set('Cookie', empCookieHeader);
    assert.equal(meWhileSuspended.status, 403);
    assert.equal(meWhileSuspended.body.error.code, 'ACCOUNT_SUSPENDED');

    // Self-lockout protections for Super Admin
    const selfSuspend = await request(app)
      .patch(`/api/v1/admins/${superAdmin.admin.id}/status`)
      .set('Cookie', superAdmin.cookieHeader)
      .send({ status: 'suspended' });
    assert.equal(selfSuspend.status, 400);
    assert.equal(selfSuspend.body.error.code, 'SELF_ACTION_NOT_ALLOWED');

    const selfDemote = await request(app)
      .patch(`/api/v1/admins/${superAdmin.admin.id}`)
      .set('Cookie', superAdmin.cookieHeader)
      .send({ role: 'admin' });
    assert.equal(selfDemote.status, 400);
    assert.equal(selfDemote.body.error.code, 'SELF_ACTION_NOT_ALLOWED');

    // Archive employee
    const deleteRes = await request(app)
      .delete(`/api/v1/admins/${createdEmp.id}`)
      .set('Cookie', superAdmin.cookieHeader);
    assert.equal(deleteRes.status, 200);
    assert.equal(deleteRes.body.data.deleted, true);

    const getArchived = await request(app)
      .get(`/api/v1/admins/${createdEmp.id}`)
      .set('Cookie', superAdmin.cookieHeader);
    assert.equal(getArchived.status, 404);
  });
});
