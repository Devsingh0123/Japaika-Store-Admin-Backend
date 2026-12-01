import { describe, it, afterEach, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import request from 'supertest';
import app from '../../app.js';
import {
  sequelize,
  Admin,
  AdminRefreshToken,
  User,
  UserAddress,
  UserRefreshToken,
  UserOtp,
  Order,
  ADMIN_ROLES,
  ADMIN_STATUSES,
  USER_STATUSES,
  ORDER_STATUSES,
  PAYMENT_METHODS,
  PAYMENT_STATUSES,
} from '../../models/index.js';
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

describe('Customer (User) Management API integration tests (/api/v1/users)', () => {
  const testAdminEmails = new Set();
  const createdUserIds = new Set();
  const createdUserEmails = new Set();
  const createdOrderIds = new Set();

  async function createAndLoginAdmin(
    role = ADMIN_ROLES.ADMIN,
    permissions = ['users:read', 'users:update', 'users:block']
  ) {
    const email = `test.usr.adm.${role}.${crypto.randomUUID()}@japaika-admin-test.local`;
    const password = 'AdminUserMgmtPass123!';
    testAdminEmails.add(email);

    await Admin.create({
      id: crypto.randomUUID(),
      email,
      passwordHash: await hashPassword(password, 10),
      fullName: `UserMgmt ${role}`,
      role,
      permissions: role === ADMIN_ROLES.SUPER_ADMIN ? [] : permissions,
      status: ADMIN_STATUSES.ACTIVE,
    });

    const loginRes = await request(app).post('/api/v1/auth/login').send({ email, password });
    const accessCookie = extractCookies(loginRes.headers['set-cookie']).japaika_admin_access.value;
    return `japaika_admin_access=${accessCookie}`;
  }

  async function createTestUser(overrides = {}) {
    const id = overrides.id || crypto.randomUUID();
    const email =
      overrides.email || `test.customer.${crypto.randomUUID()}@japaika-admin-test.local`;

    createdUserIds.add(id);
    createdUserEmails.add(email);

    return User.create({
      id,
      email,
      fullName: 'Test Customer',
      phone: '+919876543210',
      isEmailVerified: true,
      status: USER_STATUSES.ACTIVE,
      lastLoginAt: new Date(),
      ...overrides,
      id,
      email,
    });
  }

  async function createTestOrder(userId, overrides = {}) {
    const id = overrides.id || crypto.randomUUID();
    const randomSuffix = crypto.randomBytes(3).toString('hex').toUpperCase();
    createdOrderIds.add(id);

    return Order.create({
      id,
      orderNumber: `JPK-20261201-${randomSuffix}`,
      userId,
      country: 'IN',
      currency: 'INR',
      status: ORDER_STATUSES.CONFIRMED,
      paymentMethod: PAYMENT_METHODS.RAZORPAY,
      paymentStatus: PAYMENT_STATUSES.PAID,
      subtotalAmount: '1000.00',
      discountAmount: '0.00',
      shippingAmount: '0.00',
      taxAmount: '0.00',
      grandTotalAmount: '1000.00',
      shippingAddress: {
        recipientName: 'Test Customer',
        phone: '+919876543210',
        line1: '10 Test Street',
        city: 'Mumbai',
        state: 'Maharashtra',
        postalCode: '400001',
        countryCode: 'IN',
      },
      ...overrides,
      id,
      userId,
    });
  }

  afterEach(async () => {
    delete process.env.DISABLE_RATE_LIMIT;

    if (createdOrderIds.size > 0) {
      await Order.destroy({ where: { id: [...createdOrderIds] } });
      createdOrderIds.clear();
    }

    if (createdUserIds.size > 0) {
      await UserAddress.destroy({ where: { userId: [...createdUserIds] }, force: true });
      await UserRefreshToken.destroy({ where: { userId: [...createdUserIds] } });
      if (createdUserEmails.size > 0) {
        await UserOtp.destroy({ where: { email: [...createdUserEmails] } });
      }
      await User.destroy({ where: { id: [...createdUserIds] }, force: true });
      createdUserIds.clear();
      createdUserEmails.clear();
    }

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

  it('enforces auth and strict RBAC without automatic permission grants', async () => {
    process.env.DISABLE_RATE_LIMIT = 'true';
    const user = await createTestUser();

    const unauthSummary = await request(app).get('/api/v1/users/summary');
    assert.equal(unauthSummary.status, 401);

    const zeroCookie = await createAndLoginAdmin(ADMIN_ROLES.EMPLOYEE, []);
    const readOnlyCookie = await createAndLoginAdmin(ADMIN_ROLES.EMPLOYEE, ['users:read']);
    const blockOnlyCookie = await createAndLoginAdmin(ADMIN_ROLES.EMPLOYEE, ['users:block']);

    // Zero-permission employee denied everywhere
    assert.equal(
      (await request(app).get('/api/v1/users').set('Cookie', zeroCookie)).status,
      403
    );
    assert.equal(
      (await request(app).get(`/api/v1/users/${user.id}`).set('Cookie', zeroCookie)).status,
      403
    );

    // Read-only admin can read summary/list/detail, cannot edit or block
    assert.equal(
      (await request(app).get('/api/v1/users/summary').set('Cookie', readOnlyCookie)).status,
      200
    );
    assert.equal(
      (await request(app).get(`/api/v1/users/${user.id}`).set('Cookie', readOnlyCookie)).status,
      200
    );
    assert.equal(
      (
        await request(app)
          .patch(`/api/v1/users/${user.id}`)
          .set('Cookie', readOnlyCookie)
          .send({ fullName: 'Blocked Edit' })
      ).status,
      403
    );
    assert.equal(
      (
        await request(app)
          .post(`/api/v1/users/${user.id}/block`)
          .set('Cookie', readOnlyCookie)
          .send({ reason: 'Unauthorized attempt' })
      ).status,
      403
    );

    // Explicit users:block without users:read does NOT auto-grant users:read
    const noAutoRead = await request(app).get('/api/v1/users').set('Cookie', blockOnlyCookie);
    assert.equal(noAutoRead.status, 403);

    const blockAllowed = await request(app)
      .post(`/api/v1/users/${user.id}/block`)
      .set('Cookie', blockOnlyCookie)
      .send({ reason: 'Fraud verification failed' });
    assert.equal(blockAllowed.status, 200);
    assert.equal(blockAllowed.body.data.user.status, USER_STATUSES.SUSPENDED);
  });

  it('lists, searches, filters, and summarizes customers with currency-split order aggregates', async () => {
    process.env.DISABLE_RATE_LIMIT = 'true';
    const superCookie = await createAndLoginAdmin(ADMIN_ROLES.SUPER_ADMIN);

    const marker = crypto.randomUUID().slice(0, 8);
    const windowStart = new Date(Date.now() - 2000).toISOString();

    const activeBuyer = await createTestUser({
      email: `test.buyer.${marker}@japaika-admin-test.local`,
      fullName: `Buyer ${marker}`,
      phone: '+919988776655',
      isEmailVerified: true,
      status: USER_STATUSES.ACTIVE,
    });
    const blockedNoOrders = await createTestUser({
      email: `test.blocked.${marker}@japaika-admin-test.local`,
      fullName: `Blocked ${marker}`,
      phone: null,
      isEmailVerified: false,
      status: USER_STATUSES.SUSPENDED,
    });

    // 1 paid INR order, 1 paid USD order, 1 cancelled paid order (excluded from paid spend)
    await createTestOrder(activeBuyer.id, {
      currency: 'INR',
      country: 'IN',
      status: ORDER_STATUSES.DELIVERED,
      paymentStatus: PAYMENT_STATUSES.PAID,
      grandTotalAmount: '1499.50',
    });
    await createTestOrder(activeBuyer.id, {
      currency: 'USD',
      country: 'US',
      status: ORDER_STATUSES.SHIPPED,
      paymentStatus: PAYMENT_STATUSES.PAID,
      grandTotalAmount: '59.25',
    });
    await createTestOrder(activeBuyer.id, {
      currency: 'INR',
      country: 'IN',
      status: ORDER_STATUSES.CANCELLED,
      paymentStatus: PAYMENT_STATUSES.PAID,
      grandTotalAmount: '9999.00',
    });

    const summaryRes = await request(app)
      .get('/api/v1/users/summary')
      .query({ dateFrom: windowStart })
      .set('Cookie', superCookie);
    assert.equal(summaryRes.status, 200);
    assert.ok(summaryRes.body.data.summary.totalUsers >= 2);
    assert.ok(summaryRes.body.data.summary.activeUsers >= 1);
    assert.ok(summaryRes.body.data.summary.blockedUsers >= 1);
    assert.ok(summaryRes.body.data.summary.usersWithOrders >= 1);

    const buyerSearchRes = await request(app)
      .get('/api/v1/users')
      .query({
        search: marker,
        status: USER_STATUSES.ACTIVE,
        isEmailVerified: 'true',
        hasOrders: 'true',
      })
      .set('Cookie', superCookie);
    assert.equal(buyerSearchRes.status, 200);
    assert.equal(buyerSearchRes.body.data.users.length, 1);
    const buyerItem = buyerSearchRes.body.data.users[0];
    assert.equal(buyerItem.id, activeBuyer.id);
    assert.equal(buyerItem.orderCount, 3);
    assert.equal(buyerItem.paidOrderCount, 2);
    assert.deepEqual(buyerItem.totalSpent, { INR: '1499.50', USD: '59.25' });
    assert.ok(buyerItem.lastOrderAt);

    const noOrderRes = await request(app)
      .get('/api/v1/users')
      .query({
        search: marker,
        status: USER_STATUSES.SUSPENDED,
        isEmailVerified: 'false',
        hasOrders: 'false',
      })
      .set('Cookie', superCookie);
    assert.equal(noOrderRes.status, 200);
    assert.equal(noOrderRes.body.data.users.length, 1);
    assert.equal(noOrderRes.body.data.users[0].id, blockedNoOrders.id);
    assert.equal(noOrderRes.body.data.users[0].isBlocked, true);
    assert.equal(noOrderRes.body.data.users[0].orderCount, 0);
  });

  it('retrieves full customer detail, updates editable profile fields, and blocks/unblocks with session revocation', async () => {
    process.env.DISABLE_RATE_LIMIT = 'true';
    const adminCookie = await createAndLoginAdmin(ADMIN_ROLES.ADMIN, [
      'users:read',
      'users:update',
      'users:block',
    ]);

    const user = await createTestUser({
      fullName: 'Initial Name',
      phone: '+919111222333',
    });

    await UserAddress.create({
      id: crypto.randomUUID(),
      userId: user.id,
      label: 'home',
      fullName: 'Initial Name',
      phone: '+919111222333',
      addressLine1: '42 Residency Road',
      city: 'Bengaluru',
      district: 'Bengaluru Urban',
      state: 'Karnataka',
      postalCode: '560025',
      country: 'IN',
      isDefault: true,
    });

    await createTestOrder(user.id, {
      currency: 'INR',
      status: ORDER_STATUSES.CONFIRMED,
      paymentStatus: PAYMENT_STATUSES.PAID,
      grandTotalAmount: '850.00',
    });

    // Seed 2 active refresh tokens + 1 expired token + 2 pending OTPs
    const activeToken1Id = crypto.randomUUID();
    const activeToken2Id = crypto.randomUUID();
    await UserRefreshToken.bulkCreate([
      {
        id: activeToken1Id,
        userId: user.id,
        tokenHash: crypto.randomBytes(32).toString('hex'),
        familyId: crypto.randomUUID(),
        expiresAt: new Date(Date.now() + 86400 * 1000),
      },
      {
        id: activeToken2Id,
        userId: user.id,
        tokenHash: crypto.randomBytes(32).toString('hex'),
        familyId: crypto.randomUUID(),
        expiresAt: new Date(Date.now() + 86400 * 1000),
      },
      {
        id: crypto.randomUUID(),
        userId: user.id,
        tokenHash: crypto.randomBytes(32).toString('hex'),
        familyId: crypto.randomUUID(),
        expiresAt: new Date(Date.now() - 86400 * 1000),
      },
    ]);

    await UserOtp.bulkCreate([
      {
        id: crypto.randomUUID(),
        email: user.email,
        otpHash: crypto.randomBytes(32).toString('hex'),
        expiresAt: new Date(Date.now() + 600 * 1000),
      },
      {
        id: crypto.randomUUID(),
        email: user.email,
        otpHash: crypto.randomBytes(32).toString('hex'),
        expiresAt: new Date(Date.now() + 600 * 1000),
      },
    ]);

    // Invalid UUID and missing user
    assert.equal(
      (await request(app).get('/api/v1/users/bad-id').set('Cookie', adminCookie)).status,
      400
    );
    assert.equal(
      (
        await request(app)
          .get(`/api/v1/users/${crypto.randomUUID()}`)
          .set('Cookie', adminCookie)
      ).status,
      404
    );

    // Detail endpoint includes addresses, active session count, recent orders
    const detailRes = await request(app).get(`/api/v1/users/${user.id}`).set('Cookie', adminCookie);
    assert.equal(detailRes.status, 200);
    assert.equal(detailRes.body.data.user.activeSessionCount, 2);
    assert.equal(detailRes.body.data.user.addresses.length, 1);
    assert.equal(detailRes.body.data.user.recentOrders.length, 1);
    assert.equal(detailRes.body.data.user.recentOrders[0].grandTotalAmount, '850.00');

    // Update contact details: rejects invalid phone and rejects immutable fields
    const badPhoneRes = await request(app)
      .patch(`/api/v1/users/${user.id}`)
      .set('Cookie', adminCookie)
      .send({ phone: '0000' });
    assert.equal(badPhoneRes.status, 400);

    const emailImmutableRes = await request(app)
      .patch(`/api/v1/users/${user.id}`)
      .set('Cookie', adminCookie)
      .send({ email: 'hacked@example.com' });
    assert.equal(emailImmutableRes.status, 400);

    const updateRes = await request(app)
      .patch(`/api/v1/users/${user.id}`)
      .set('Cookie', adminCookie)
      .send({ fullName: 'Updated Name', phone: '+91 9900112233' });
    assert.equal(updateRes.status, 200);
    assert.equal(updateRes.body.data.user.fullName, 'Updated Name');
    assert.equal(updateRes.body.data.user.phone, '+91 9900112233');

    // Block requires valid reason
    const shortReasonRes = await request(app)
      .post(`/api/v1/users/${user.id}/block`)
      .set('Cookie', adminCookie)
      .send({ reason: 'no' });
    assert.equal(shortReasonRes.status, 400);

    // Block user -> suspends, revokes active/unrevoked refresh tokens & pending OTPs
    const blockRes = await request(app)
      .post(`/api/v1/users/${user.id}/block`)
      .set('Cookie', adminCookie)
      .send({ reason: 'Chargeback abuse detected' });
    assert.equal(blockRes.status, 200);
    assert.equal(blockRes.body.data.user.status, USER_STATUSES.SUSPENDED);
    assert.equal(blockRes.body.data.user.isBlocked, true);
    assert.equal(blockRes.body.data.user.activeSessionCount, 0);
    assert.equal(blockRes.body.data.revokedSessionsCount, 3);
    assert.equal(blockRes.body.data.invalidatedOtpsCount, 2);

    const dbTokensAfterBlock = await UserRefreshToken.findAll({ where: { userId: user.id } });
    assert.equal(dbTokensAfterBlock.every((t) => Boolean(t.revokedAt)), true);
    const dbOtpsAfterBlock = await UserOtp.findAll({ where: { email: user.email } });
    assert.equal(dbOtpsAfterBlock.every((o) => Boolean(o.consumedAt)), true);

    // Re-blocking returns 409 USER_ALREADY_BLOCKED
    const alreadyBlockedRes = await request(app)
      .post(`/api/v1/users/${user.id}/block`)
      .set('Cookie', adminCookie)
      .send({ reason: 'Duplicate attempt' });
    assert.equal(alreadyBlockedRes.status, 409);
    assert.equal(alreadyBlockedRes.body.error.code, 'USER_ALREADY_BLOCKED');

    // Unblock restores status without un-revoking old refresh tokens
    const unblockRes = await request(app)
      .post(`/api/v1/users/${user.id}/unblock`)
      .set('Cookie', adminCookie)
      .send({ reason: 'Identity re-verified by support' });
    assert.equal(unblockRes.status, 200);
    assert.equal(unblockRes.body.data.user.status, USER_STATUSES.ACTIVE);
    assert.equal(unblockRes.body.data.user.isBlocked, false);
    assert.equal(unblockRes.body.data.user.activeSessionCount, 0);

    // Re-unblocking returns 409 USER_ALREADY_ACTIVE
    const alreadyActiveRes = await request(app)
      .post(`/api/v1/users/${user.id}/unblock`)
      .set('Cookie', adminCookie)
      .send({});
    assert.equal(alreadyActiveRes.status, 409);
    assert.equal(alreadyActiveRes.body.error.code, 'USER_ALREADY_ACTIVE');
  });
});
