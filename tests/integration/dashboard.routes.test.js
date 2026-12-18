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
  Category,
  ProductCategory,
  Product,
  ProductVariant,
  Order,
  OrderItem,
  ADMIN_ROLES,
  ADMIN_STATUSES,
  PRODUCT_TYPES,
  PRODUCT_STATUSES,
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

describe('Operational Dashboard API integration tests (/api/v1/dashboard)', () => {
  const testAdminEmails = new Set();
  const createdUserIds = new Set();
  const createdCategoryIds = new Set();
  const createdProductIds = new Set();
  const createdVariantIds = new Set();
  const createdOrderIds = new Set();

  async function createAndLoginAdmin(role = ADMIN_ROLES.SUPER_ADMIN, permissions = []) {
    const email = `test.dash.${role}.${crypto.randomUUID()}@japaika-admin-test.local`;
    const password = 'AdminDashPass123!';
    testAdminEmails.add(email);

    await Admin.create({
      id: crypto.randomUUID(),
      email,
      passwordHash: await hashPassword(password, 10),
      fullName: `Dash ${role}`,
      role,
      permissions: role === ADMIN_ROLES.SUPER_ADMIN ? [] : permissions,
      status: ADMIN_STATUSES.ACTIVE,
    });

    const loginRes = await request(app).post('/api/v1/auth/login').send({ email, password });
    const accessCookie = extractCookies(loginRes.headers['set-cookie']).japaika_admin_access.value;
    return `japaika_admin_access=${accessCookie}`;
  }

  async function createTestUser({ createdAt } = {}) {
    const id = crypto.randomUUID();
    createdUserIds.add(id);
    const user = await User.create({
      id,
      email: `test.dash.user.${id}@japaika-test.local`,
      fullName: 'Dash Customer',
      phone: '+919876543210',
      isEmailVerified: true,
      status: 'active',
    });

    if (createdAt) {
      await sequelize.query('UPDATE users SET created_at = ? WHERE id = ?', {
        replacements: [createdAt, id],
      });
    }

    return user;
  }

  async function createTestOrderWithItems({
    userId,
    country = 'IN',
    currency = 'INR',
    status = ORDER_STATUSES.DELIVERED,
    paymentStatus = PAYMENT_STATUSES.PAID,
    grandTotalAmount = '1000.00',
    refundAmount = null,
    createdAt,
    paidAt = null,
    refundedAt = null,
    cancelledAt = null,
    items = [],
  }) {
    const orderId = crypto.randomUUID();
    createdOrderIds.add(orderId);
    const orderNumber = `JPK-20240610-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;

    await Order.create({
      id: orderId,
      orderNumber,
      userId,
      country,
      currency,
      status,
      paymentMethod: PAYMENT_METHODS.RAZORPAY,
      paymentStatus,
      subtotalAmount: grandTotalAmount,
      discountAmount: '0.00',
      shippingAmount: '0.00',
      taxAmount: '0.00',
      grandTotalAmount,
      refundAmount,
      shippingAddress: {
        fullName: 'Dash Customer',
        phone: '+919876543210',
        addressLine1: '12 Temple Street',
        city: country === 'IN' ? 'Jaipur' : 'Austin',
        state: country === 'IN' ? 'Rajasthan' : 'TX',
        postalCode: country === 'IN' ? '302001' : '78701',
        country,
      },
      paidAt,
      refundedAt,
      cancelledAt,
    });

    if (createdAt) {
      await sequelize.query(
        'UPDATE orders SET created_at = ?, updated_at = ? WHERE id = ?',
        { replacements: [createdAt, refundedAt || createdAt, orderId] }
      );
    }

    for (const item of items) {
      await OrderItem.create({
        id: crypto.randomUUID(),
        orderId,
        productId: item.productId,
        variantId: item.variantId,
        productName: item.productName,
        productSlug: item.productSlug,
        variantTitle: 'Default',
        sku: item.sku,
        taxLabel: country === 'IN' ? 'GST' : 'Tax',
        taxRate: country === 'IN' ? '3.00' : '0.00',
        quantity: item.quantity,
        unitPrice: item.unitPrice,
        unitEffectivePrice: item.unitPrice,
        lineTotal: (Number(item.unitPrice) * item.quantity).toFixed(2),
        taxAmount: '0.00',
      });
    }

    return orderId;
  }

  afterEach(async () => {
    if (createdOrderIds.size > 0) {
      const ids = [...createdOrderIds];
      await OrderItem.destroy({ where: { orderId: ids } });
      await Order.destroy({ where: { id: ids } });
      createdOrderIds.clear();
    }

    if (createdVariantIds.size > 0) {
      await ProductVariant.destroy({
        where: { id: [...createdVariantIds] },
        force: true,
      });
      createdVariantIds.clear();
    }

    if (createdProductIds.size > 0) {
      await Product.destroy({
        where: { id: [...createdProductIds] },
        force: true,
      });
      createdProductIds.clear();
    }

    if (createdCategoryIds.size > 0) {
      await Category.destroy({
        where: { id: [...createdCategoryIds] },
        force: true,
      });
      createdCategoryIds.clear();
    }

    if (createdUserIds.size > 0) {
      await User.destroy({
        where: { id: [...createdUserIds] },
        force: true,
      });
      createdUserIds.clear();
    }

    if (testAdminEmails.size > 0) {
      const admins = await Admin.findAll({
        where: { email: [...testAdminEmails] },
        paranoid: false,
      });
      const adminIds = admins.map((a) => a.id);
      if (adminIds.length > 0) {
        await AdminRefreshToken.destroy({ where: { adminId: adminIds } });
        await Admin.destroy({ where: { id: adminIds }, force: true });
      }
      testAdminEmails.clear();
    }
  });

  after(async () => {
    await sequelize.close();
  });

  it('rejects unauthenticated requests and invalid query filters', async () => {
    const unauthRes = await request(app).get('/api/v1/dashboard');
    assert.equal(unauthRes.status, 401);

    const superCookie = await createAndLoginAdmin(ADMIN_ROLES.SUPER_ADMIN);

    const badPreset = await request(app)
      .get('/api/v1/dashboard?preset=yearly')
      .set('Cookie', superCookie);
    assert.equal(badPreset.status, 400);
    assert.equal(badPreset.body.error.code, 'VALIDATION_ERROR');

    const reversedDates = await request(app)
      .get('/api/v1/dashboard?dateFrom=2024-06-15&dateTo=2024-06-10')
      .set('Cookie', superCookie);
    assert.equal(reversedDates.status, 400);
    assert.equal(reversedDates.body.error.code, 'VALIDATION_ERROR');

    const badCountry = await request(app)
      .get('/api/v1/dashboard?country=GB')
      .set('Cookie', superCookie);
    assert.equal(badCountry.status, 400);
  });

  it('returns streamlined dashboard KPIs, accurate INR/USD netRevenue & partial refunds, trends, units-sold best sellers, date-independent recentOrders, and RBAC slices', async () => {
    const superCookie = await createAndLoginAdmin(ADMIN_ROLES.SUPER_ADMIN);
    const ordersOnlyCookie = await createAndLoginAdmin(ADMIN_ROLES.EMPLOYEE, ['orders:read']);
    const catalogOnlyCookie = await createAndLoginAdmin(ADMIN_ROLES.EMPLOYEE, ['products:read']);
    const usersOnlyCookie = await createAndLoginAdmin(ADMIN_ROLES.EMPLOYEE, ['users:read']);
    const zeroPermCookie = await createAndLoginAdmin(ADMIN_ROLES.EMPLOYEE, []);

    const suffix = crypto.randomBytes(4).toString('hex');
    const categoryId = crypto.randomUUID();
    createdCategoryIds.add(categoryId);
    await Category.create({
      id: categoryId,
      name: `Dash Cat ${suffix}`,
      slug: `dash-cat-${suffix}`,
      isActive: true,
    });

    const prodAId = crypto.randomUUID();
    const prodBId = crypto.randomUUID();
    const prodArchivedId = crypto.randomUUID();
    createdProductIds.add(prodAId);
    createdProductIds.add(prodBId);
    createdProductIds.add(prodArchivedId);

    await Product.bulkCreate([
      {
        id: prodAId,
        name: `Sapphire High Value ${suffix}`,
        slug: `sapphire-hv-${suffix}`,
        productType: PRODUCT_TYPES.SIMPLE,
        status: PRODUCT_STATUSES.ACTIVE,
      },
      {
        id: prodBId,
        name: `Rudraksha Volume ${suffix}`,
        slug: `rudraksha-vol-${suffix}`,
        productType: PRODUCT_TYPES.SIMPLE,
        status: PRODUCT_STATUSES.ACTIVE,
      },
      {
        id: prodArchivedId,
        name: `Archived Item ${suffix}`,
        slug: `archived-${suffix}`,
        productType: PRODUCT_TYPES.SIMPLE,
        status: PRODUCT_STATUSES.ARCHIVED,
      },
    ]);

    await ProductCategory.bulkCreate([
      { productId: prodAId, categoryId, isPrimary: true },
      { productId: prodBId, categoryId, isPrimary: true },
      { productId: prodArchivedId, categoryId, isPrimary: true },
    ]);

    const varAId = crypto.randomUUID();
    const varBId = crypto.randomUUID();
    createdVariantIds.add(varAId);
    createdVariantIds.add(varBId);

    await ProductVariant.bulkCreate([
      {
        id: varAId,
        productId: prodAId,
        sku: `DSKU-A-${suffix}`.toUpperCase(),
        prices: { IN: { currency: 'INR', price: 1500 }, US: { currency: 'USD', price: 50 } },
        stockQuantity: 3,
        lowStockThreshold: 5,
        isActive: true,
        isDefault: true,
      },
      {
        id: varBId,
        productId: prodBId,
        sku: `DSKU-B-${suffix}`.toUpperCase(),
        prices: { IN: { currency: 'INR', price: 2000 }, US: { currency: 'USD', price: 50 } },
        stockQuantity: 2,
        lowStockThreshold: 5,
        isActive: true,
        isDefault: true,
      },
    ]);

    const customerInWindow = await createTestUser({
      createdAt: new Date('2024-06-11T09:00:00.000Z'),
    });

    // Order 1 (IN): Delivered & Paid ₹3000 (2x ProdA)
    await createTestOrderWithItems({
      userId: customerInWindow.id,
      country: 'IN',
      currency: 'INR',
      status: ORDER_STATUSES.DELIVERED,
      paymentStatus: PAYMENT_STATUSES.PAID,
      grandTotalAmount: '3000.00',
      createdAt: new Date('2024-06-10T10:00:00.000Z'),
      paidAt: new Date('2024-06-10T10:05:00.000Z'),
      items: [
        {
          productId: prodAId,
          variantId: varAId,
          productName: `Sapphire High Value ${suffix}`,
          productSlug: `sapphire-hv-${suffix}`,
          sku: `DSKU-A-${suffix}`.toUpperCase(),
          quantity: 2,
          unitPrice: '1500.00',
        },
      ],
    });

    // Order 2 (IN): Delivered ₹2000, Partial Refund ₹500 on 2024-06-12 -> Net INR retains ₹1500
    await createTestOrderWithItems({
      userId: customerInWindow.id,
      country: 'IN',
      currency: 'INR',
      status: ORDER_STATUSES.DELIVERED,
      paymentStatus: PAYMENT_STATUSES.REFUNDED,
      grandTotalAmount: '2000.00',
      refundAmount: '500.00',
      createdAt: new Date('2024-06-11T10:00:00.000Z'),
      paidAt: new Date('2024-06-11T10:02:00.000Z'),
      refundedAt: new Date('2024-06-12T11:00:00.000Z'),
      items: [
        {
          productId: prodBId,
          variantId: varBId,
          productName: `Rudraksha Volume ${suffix}`,
          productSlug: `rudraksha-vol-${suffix}`,
          sku: `DSKU-B-${suffix}`.toUpperCase(),
          quantity: 1,
          unitPrice: '2000.00',
        },
      ],
    });

    // Order 3 (IN): Cancelled & Full Refund ₹1000 -> Net impact ₹0, NOT in best-selling units
    await createTestOrderWithItems({
      userId: customerInWindow.id,
      country: 'IN',
      currency: 'INR',
      status: ORDER_STATUSES.CANCELLED,
      paymentStatus: PAYMENT_STATUSES.REFUNDED,
      grandTotalAmount: '1000.00',
      refundAmount: '1000.00',
      createdAt: new Date('2024-06-11T12:00:00.000Z'),
      paidAt: new Date('2024-06-11T12:01:00.000Z'),
      cancelledAt: new Date('2024-06-12T08:00:00.000Z'),
      refundedAt: new Date('2024-06-12T14:00:00.000Z'),
      items: [
        {
          productId: prodAId,
          variantId: varAId,
          productName: `Sapphire High Value ${suffix}`,
          productSlug: `sapphire-hv-${suffix}`,
          sku: `DSKU-A-${suffix}`.toUpperCase(),
          quantity: 10,
          unitPrice: '100.00',
        },
      ],
    });

    // Order 4 (IN): Cancelled with pending refund ₹4000 -> Still captured in gross, refunded = 0 until completed
    await createTestOrderWithItems({
      userId: customerInWindow.id,
      country: 'IN',
      currency: 'INR',
      status: ORDER_STATUSES.CANCELLED,
      paymentStatus: PAYMENT_STATUSES.REFUND_PENDING,
      grandTotalAmount: '4000.00',
      refundAmount: '4000.00',
      createdAt: new Date('2024-06-13T09:00:00.000Z'),
      paidAt: new Date('2024-06-13T09:01:00.000Z'),
      cancelledAt: new Date('2024-06-13T10:00:00.000Z'),
      items: [],
    });

    // Order 5 (IN): Unpaid failed ₹9999 -> Excluded from revenue & best-selling products
    await createTestOrderWithItems({
      userId: customerInWindow.id,
      country: 'IN',
      currency: 'INR',
      status: ORDER_STATUSES.PENDING_PAYMENT,
      paymentStatus: PAYMENT_STATUSES.FAILED,
      grandTotalAmount: '9999.00',
      createdAt: new Date('2024-06-13T11:00:00.000Z'),
      items: [],
    });

    // Order 6 (US): Confirmed & Paid $200 (4x ProdB -> ProdB total = 5 units > ProdA 2 units!)
    const recentOrderId = await createTestOrderWithItems({
      userId: customerInWindow.id,
      country: 'US',
      currency: 'USD',
      status: ORDER_STATUSES.CONFIRMED,
      paymentStatus: PAYMENT_STATUSES.PAID,
      grandTotalAmount: '200.00',
      createdAt: new Date('2024-06-12T15:00:00.000Z'),
      paidAt: new Date('2024-06-12T15:02:00.000Z'),
      items: [
        {
          productId: prodBId,
          variantId: varBId,
          productName: `Rudraksha Volume ${suffix}`,
          productSlug: `rudraksha-vol-${suffix}`,
          sku: `DSKU-B-${suffix}`.toUpperCase(),
          quantity: 4,
          unitPrice: '50.00',
        },
      ],
    });

    // 1. Query historical window 2024-06-10 .. 2024-06-14 as super_admin
    const res = await request(app)
      .get('/api/v1/dashboard?dateFrom=2024-06-10&dateTo=2024-06-14&limit=20')
      .set('Cookie', superCookie);

    assert.equal(res.status, 200);
    const data = res.body.data;
    assert.deepEqual(data.access, {
      orders: true,
      products: true,
      users: true,
    });
    assert.equal('reviews' in data, false);

    assert.deepEqual(data.orders.kpis, { totalOrdersInPeriod: 6 });
    assert.equal(data.orders.statusBreakdown.delivered, 2);
    assert.equal(data.orders.statusBreakdown.cancelled, 2);
    assert.equal(data.orders.statusBreakdown.confirmed, 1);
    assert.equal(data.orders.statusBreakdown.pending_payment, 1);
    assert.equal('paymentStatusBreakdown' in data.orders, false);

    // INR: Orders 1(3000) + 2(2000) + 3(1000) + 4(4000) = 10000 gross; refunds = 500 + 1000 = 1500; net = 8500
    assert.deepEqual(data.orders.revenue, {
      INR: { netRevenue: '8500.00' },
      USD: { netRevenue: '200.00' },
    });

    // 5 continuous days in streamlined trends (2024-06-10 .. 2024-06-14)
    assert.equal(data.orders.trends.length, 5);
    assert.deepEqual(data.orders.trends[2], {
      date: '2024-06-12',
      INR: { netRevenue: '-1500.00' },
      USD: { netRevenue: '200.00' },
    });

    // Best-selling ranked strictly by unitsSold DESC (ProdB = 5 units, ProdA = 2 units)
    assert.equal(data.orders.bestSellingProducts.length, 2);
    assert.deepEqual(data.orders.bestSellingProducts[0], {
      rank: 1,
      productId: prodBId,
      name: `Rudraksha Volume ${suffix}`,
      slug: `rudraksha-vol-${suffix}`,
      primaryImageUrl: null,
      unitsSold: 5,
      revenue: { INR: '2000.00', USD: '200.00' },
    });
    assert.equal(data.orders.bestSellingProducts[1].productId, prodAId);
    assert.equal(data.orders.bestSellingProducts[1].unitsSold, 2);

    // Recent orders queue uses minimal fields only
    assert.equal('pendingFulfillment' in data.orders.queues, false);
    assert.equal('pendingRefunds' in data.orders.queues, false);
    const matchedRecent = data.orders.queues.recentOrders.find((o) => o.id === recentOrderId);
    assert.ok(matchedRecent);
    assert.deepEqual(Object.keys(matchedRecent).sort(), [
      'country',
      'createdAt',
      'currency',
      'customer',
      'grandTotalAmount',
      'id',
      'orderNumber',
      'status',
    ]);

    // Streamlined inventory & customers slices
    assert.deepEqual(Object.keys(data.inventory), ['summary']);
    assert.deepEqual(Object.keys(data.inventory.summary).sort(), [
      'activeProducts',
      'archivedProducts',
      'draftProducts',
    ]);
    assert.ok(data.inventory.summary.activeProducts >= 2);
    assert.ok(data.inventory.summary.archivedProducts >= 1);

    assert.deepEqual(Object.keys(data.customers), ['totalUsers']);
    assert.ok(data.customers.totalUsers >= 1);

    // Country filter narrows analytics strictly to US
    const usOnlyRes = await request(app)
      .get('/api/v1/dashboard?dateFrom=2024-06-10&dateTo=2024-06-14&country=US&limit=20')
      .set('Cookie', superCookie);
    assert.equal(usOnlyRes.status, 200);
    assert.equal(usOnlyRes.body.data.orders.revenue.INR.netRevenue, '0.00');
    assert.equal(usOnlyRes.body.data.orders.revenue.USD.netRevenue, '200.00');
    assert.equal(usOnlyRes.body.data.orders.bestSellingProducts[0].unitsSold, 4);

    // recentOrders stays independent of date window even in an empty analytics period
    const emptyWindowRes = await request(app)
      .get('/api/v1/dashboard?dateFrom=2025-01-01&dateTo=2025-01-02&limit=20')
      .set('Cookie', superCookie);
    assert.equal(emptyWindowRes.status, 200);
    assert.equal(emptyWindowRes.body.data.orders.kpis.totalOrdersInPeriod, 0);
    assert.ok(
      emptyWindowRes.body.data.orders.queues.recentOrders.some((o) => o.id === recentOrderId)
    );

    // Permission-aware partial responses (zero 403s)
    const ordersOnlyRes = await request(app)
      .get('/api/v1/dashboard?dateFrom=2024-06-10&dateTo=2024-06-14')
      .set('Cookie', ordersOnlyCookie);
    assert.equal(ordersOnlyRes.status, 200);
    assert.ok(ordersOnlyRes.body.data.orders);
    assert.equal(ordersOnlyRes.body.data.inventory, null);
    assert.equal(ordersOnlyRes.body.data.customers, null);

    const catalogOnlyRes = await request(app)
      .get('/api/v1/dashboard')
      .set('Cookie', catalogOnlyCookie);
    assert.equal(catalogOnlyRes.status, 200);
    assert.equal(catalogOnlyRes.body.data.orders, null);
    assert.ok(catalogOnlyRes.body.data.inventory);
    assert.equal(catalogOnlyRes.body.data.customers, null);

    const usersOnlyRes = await request(app)
      .get('/api/v1/dashboard')
      .set('Cookie', usersOnlyCookie);
    assert.equal(usersOnlyRes.status, 200);
    assert.equal(usersOnlyRes.body.data.orders, null);
    assert.equal(usersOnlyRes.body.data.inventory, null);
    assert.ok(usersOnlyRes.body.data.customers);

    const zeroPermRes = await request(app)
      .get('/api/v1/dashboard')
      .set('Cookie', zeroPermCookie);
    assert.equal(zeroPermRes.status, 200);
    assert.deepEqual(zeroPermRes.body.data.access, {
      orders: false,
      products: false,
      users: false,
    });
    assert.equal(zeroPermRes.body.data.orders, null);
    assert.equal(zeroPermRes.body.data.inventory, null);
    assert.equal(zeroPermRes.body.data.customers, null);
  });
});
