import { describe, it, afterEach, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import request from 'supertest';
import app from '../../app.js';
import {
  sequelize,
  Admin,
  AdminRefreshToken,
  Category,
  ProductCategory,
  Product,
  ProductVariant,
  User,
  Order,
  OrderItem,
  Review,
  ADMIN_ROLES,
  ADMIN_STATUSES,
  PRODUCT_TYPES,
  PRODUCT_STATUSES,
  USER_STATUSES,
  ORDER_STATUSES,
  PAYMENT_METHODS,
  PAYMENT_STATUSES,
  REVIEW_SOURCES,
  REVIEW_STATUSES,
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

describe('Reviews Management API integration tests (/api/v1/reviews)', () => {
  const testAdminEmails = new Set();
  const createdCategoryIds = new Set();
  const createdProductIds = new Set();
  const createdVariantIds = new Set();
  const createdUserIds = new Set();
  const createdOrderIds = new Set();
  const createdOrderItemIds = new Set();
  const createdReviewIds = new Set();

  async function createAndLoginAdmin(
    role = ADMIN_ROLES.ADMIN,
    permissions = [
      'reviews:read',
      'reviews:create',
      'reviews:update',
      'reviews:moderate',
      'reviews:delete',
      'products:read',
    ]
  ) {
    const email = `test.rev.adm.${role}.${crypto.randomUUID()}@japaika-admin-test.local`;
    const password = 'AdminReviewPass123!';
    testAdminEmails.add(email);

    await Admin.create({
      id: crypto.randomUUID(),
      email,
      passwordHash: await hashPassword(password, 10),
      fullName: `Review ${role}`,
      role,
      permissions: role === ADMIN_ROLES.SUPER_ADMIN ? [] : permissions,
      status: ADMIN_STATUSES.ACTIVE,
    });

    const loginRes = await request(app).post('/api/v1/auth/login').send({ email, password });
    const accessCookie = extractCookies(loginRes.headers['set-cookie']).japaika_admin_access.value;
    return `japaika_admin_access=${accessCookie}`;
  }

  async function createTestProduct(suffix) {
    const categoryId = crypto.randomUUID();
    createdCategoryIds.add(categoryId);
    await Category.create({
      id: categoryId,
      name: `Review Cat ${suffix}`,
      slug: `review-cat-${suffix}`,
      isActive: true,
    });

    const productId = crypto.randomUUID();
    createdProductIds.add(productId);
    const product = await Product.create({
      id: productId,
      name: `Review Sapphire ${suffix}`,
      slug: `review-sapphire-${suffix}`,
      productType: PRODUCT_TYPES.SIMPLE,
      status: PRODUCT_STATUSES.ACTIVE,
      taxes: { IN: { label: 'GST', rate: 3 }, US: { label: 'Tax', rate: 0 } },
    });

    await ProductCategory.create({
      productId,
      categoryId,
      isPrimary: true,
    });

    const variantId = crypto.randomUUID();
    createdVariantIds.add(variantId);
    const variant = await ProductVariant.create({
      id: variantId,
      productId,
      sku: `REV-${suffix.slice(0, 8).toUpperCase()}`,
      title: 'Default',
      prices: { IN: { currency: 'INR', price: 15000, salePrice: null } },
      stockQuantity: 4,
      isDefault: true,
      isActive: true,
    });

    return { product, variant };
  }

  async function createDeliveredCustomerOrder({ product, variant, suffix }) {
    const userId = crypto.randomUUID();
    createdUserIds.add(userId);
    const user = await User.create({
      id: userId,
      email: `rev.cust.${suffix}@japaika-test.local`,
      fullName: `Ananya Buyer ${suffix}`,
      phone: '+919876543210',
      status: USER_STATUSES.ACTIVE,
      isEmailVerified: true,
    });

    const orderId = crypto.randomUUID();
    createdOrderIds.add(orderId);
    const order = await Order.create({
      id: orderId,
      orderNumber: `JPK-20261208-${suffix.slice(0, 6).toUpperCase()}`,
      userId,
      status: ORDER_STATUSES.DELIVERED,
      country: 'IN',
      currency: 'INR',
      subtotalAmount: '15000.00',
      discountAmount: '0.00',
      shippingAmount: '0.00',
      taxAmount: '436.89',
      grandTotalAmount: '15000.00',
      shippingAddress: {
        fullName: user.fullName,
        phone: '+919876543210',
        addressLine1: '12 MG Road',
        city: 'Bengaluru',
        state: 'Karnataka',
        postalCode: '560001',
        country: 'IN',
      },
      paymentMethod: PAYMENT_METHODS.RAZORPAY,
      paymentStatus: PAYMENT_STATUSES.PAID,
      deliveredAt: new Date('2026-12-07T10:00:00.000Z'),
    });

    const orderItemId = crypto.randomUUID();
    createdOrderItemIds.add(orderItemId);
    await OrderItem.create({
      id: orderItemId,
      orderId,
      productId: product.id,
      variantId: variant.id,
      productName: product.name,
      productSlug: product.slug,
      variantTitle: variant.title,
      sku: variant.sku,
      taxLabel: 'GST',
      taxRate: '3.00',
      quantity: 1,
      unitPrice: '15000.00',
      unitEffectivePrice: '15000.00',
      lineTotal: '15000.00',
      taxAmount: '436.89',
    });

    return { user, order };
  }

  afterEach(async () => {
    delete process.env.DISABLE_RATE_LIMIT;

    if (createdReviewIds.size > 0) {
      await Review.destroy({ where: { id: [...createdReviewIds] }, force: true });
      createdReviewIds.clear();
    }
    if (createdOrderItemIds.size > 0) {
      await OrderItem.destroy({ where: { id: [...createdOrderItemIds] } });
      createdOrderItemIds.clear();
    }
    if (createdOrderIds.size > 0) {
      await Order.destroy({ where: { id: [...createdOrderIds] }, force: true });
      createdOrderIds.clear();
    }
    if (createdVariantIds.size > 0) {
      await ProductVariant.destroy({ where: { id: [...createdVariantIds] }, force: true });
      createdVariantIds.clear();
    }
    if (createdProductIds.size > 0) {
      await Product.destroy({ where: { id: [...createdProductIds] }, force: true });
      createdProductIds.clear();
    }
    if (createdCategoryIds.size > 0) {
      await Category.destroy({ where: { id: [...createdCategoryIds] }, force: true });
      createdCategoryIds.clear();
    }
    if (createdUserIds.size > 0) {
      await User.destroy({ where: { id: [...createdUserIds] }, force: true });
      createdUserIds.clear();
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

  it('enforces authentication and strict RBAC across reviews permissions', async () => {
    process.env.DISABLE_RATE_LIMIT = 'true';

    assert.equal((await request(app).get('/api/v1/reviews')).status, 401);

    const zeroCookie = await createAndLoginAdmin(ADMIN_ROLES.EMPLOYEE, []);
    const readOnlyCookie = await createAndLoginAdmin(ADMIN_ROLES.EMPLOYEE, ['reviews:read']);
    const creatorOnlyCookie = await createAndLoginAdmin(ADMIN_ROLES.EMPLOYEE, [
      'reviews:read',
      'reviews:create',
    ]);
    const moderateOnlyCookie = await createAndLoginAdmin(ADMIN_ROLES.EMPLOYEE, [
      'reviews:moderate',
    ]);

    assert.equal((await request(app).get('/api/v1/reviews').set('Cookie', zeroCookie)).status, 403);
    assert.equal(
      (
        await request(app)
          .post('/api/v1/reviews')
          .set('Cookie', readOnlyCookie)
          .send({
            productId: crypto.randomUUID(),
            reviewerName: 'Blocked Reader',
            rating: 5,
            comment: 'Read-only admin should receive 403 Forbidden.',
          })
      ).status,
      403
    );

    const suffix = crypto.randomBytes(4).toString('hex');
    const { product } = await createTestProduct(suffix);

    // Creator without reviews:moderate cannot create directly as approved
    const directApproveDenied = await request(app)
      .post('/api/v1/reviews')
      .set('Cookie', creatorOnlyCookie)
      .send({
        productId: product.id,
        reviewerName: 'Vikram Rao',
        rating: 5,
        comment: 'Attempting direct publish without moderate permission.',
        status: REVIEW_STATUSES.APPROVED,
      });
    assert.equal(directApproveDenied.status, 403);

    // Creator CAN create pending admin review
    const pendingRes = await request(app)
      .post('/api/v1/reviews')
      .set('Cookie', creatorOnlyCookie)
      .send({
        productId: product.id,
        reviewerName: 'Vikram Rao',
        reviewerLocation: 'Mumbai, IN',
        rating: 5,
        title: 'Genuine studio review',
        comment: 'Visited store and loved the stone certification clarity.',
      });
    assert.equal(pendingRes.status, 201);
    createdReviewIds.add(pendingRes.body.data.review.id);
    assert.equal(pendingRes.body.data.review.status, REVIEW_STATUSES.PENDING);
    assert.equal(pendingRes.body.data.review.source, REVIEW_SOURCES.ADMIN);

    // Explicit reviews:moderate without reviews:read does NOT grant list access
    assert.equal(
      (await request(app).get('/api/v1/reviews').set('Cookie', moderateOnlyCookie)).status,
      403
    );

    // Moderate-only employee CAN approve review
    const approveRes = await request(app)
      .patch(`/api/v1/reviews/${pendingRes.body.data.review.id}/status`)
      .set('Cookie', moderateOnlyCookie)
      .send({
        status: REVIEW_STATUSES.APPROVED,
        moderationNote: 'Approved by moderator.',
      });
    assert.equal(approveRes.status, 200);
    assert.equal(approveRes.body.data.review.status, REVIEW_STATUSES.APPROVED);
    assert.equal(approveRes.body.data.review.moderationNote, 'Approved by moderator.');
    assert.ok(approveRes.body.data.review.moderatedAt);
    assert.ok(approveRes.body.data.review.moderatedByAdmin);
  });

  it('supports summary KPIs, search/filtering, moderation of customer reviews, admin CRUD, product ratingSummary, and soft-delete', async () => {
    process.env.DISABLE_RATE_LIMIT = 'true';

    const adminCookie = await createAndLoginAdmin(ADMIN_ROLES.ADMIN);
    const suffix = crypto.randomBytes(4).toString('hex');
    const { product, variant } = await createTestProduct(suffix);
    const { user, order } = await createDeliveredCustomerOrder({ product, variant, suffix });

    // Seed a pending customer-submitted review directly (as written by user-backend)
    const customerReviewId = crypto.randomUUID();
    createdReviewIds.add(customerReviewId);
    await Review.create({
      id: customerReviewId,
      productId: product.id,
      userId: user.id,
      orderId: order.id,
      source: REVIEW_SOURCES.CUSTOMER,
      reviewerName: user.fullName,
      reviewerLocation: 'Bengaluru, IN',
      rating: 4,
      title: 'Great gemstone clarity',
      comment: 'Packaging and delivery experience were very smooth.',
      images: [
        {
          url: 'https://res.cloudinary.com/demo/image/upload/cust-review.jpg',
          altText: 'Unboxing pic',
        },
      ],
      isVerifiedPurchase: true,
      status: REVIEW_STATUSES.PENDING,
    });

    // Admin adds a genuine approved review via POST /api/v1/reviews
    const createAdminRes = await request(app)
      .post('/api/v1/reviews')
      .set('Cookie', adminCookie)
      .send({
        productId: product.id,
        reviewerName: `Rohan Kulkarni ${suffix}`,
        reviewerLocation: 'Pune, IN',
        rating: 5,
        title: 'Authentic & radiant',
        comment: 'Verified certificate matched every carat measurement accurately.',
        isVerifiedPurchase: true,
        status: REVIEW_STATUSES.APPROVED,
      });
    assert.equal(createAdminRes.status, 201);
    const adminReviewId = createAdminRes.body.data.review.id;
    createdReviewIds.add(adminReviewId);
    assert.equal(createAdminRes.body.data.review.source, REVIEW_SOURCES.ADMIN);
    assert.equal(createAdminRes.body.data.review.status, REVIEW_STATUSES.APPROVED);

    // Check product-scoped /summary before approving customer review
    const summaryBeforeRes = await request(app)
      .get(`/api/v1/reviews/summary?productId=${product.id}`)
      .set('Cookie', adminCookie);
    assert.equal(summaryBeforeRes.status, 200);
    assert.deepEqual(summaryBeforeRes.body.data.summary.counts, {
      totalReviews: 2,
      pendingReviews: 1,
      approvedReviews: 1,
      rejectedReviews: 0,
      customerReviews: 1,
      adminReviews: 1,
      verifiedPurchaseReviews: 2,
      withImagesReviews: 1,
    });
    assert.deepEqual(summaryBeforeRes.body.data.summary.ratingSummary, {
      averageRating: 5,
      totalReviews: 1,
      distribution: { 5: 1, 4: 0, 3: 0, 2: 0, 1: 0 },
    });

    // Admins CANNOT edit customer-submitted review content via PATCH /api/v1/reviews/:id
    const editCustomerDenied = await request(app)
      .patch(`/api/v1/reviews/${customerReviewId}`)
      .set('Cookie', adminCookie)
      .send({ rating: 5, comment: 'Attempting to rewrite buyer feedback.' });
    assert.equal(editCustomerDenied.status, 400);
    assert.equal(editCustomerDenied.body.error.code, 'REVIEW_CONTENT_LOCKED');

    // Admins CAN moderate customer review to approved with a moderation note
    const moderateRes = await request(app)
      .patch(`/api/v1/reviews/${customerReviewId}/status`)
      .set('Cookie', adminCookie)
      .send({
        status: REVIEW_STATUSES.APPROVED,
        moderationNote: 'Verified buyer delivery & authentic image.',
      });
    assert.equal(moderateRes.status, 200);
    assert.equal(moderateRes.body.data.review.status, REVIEW_STATUSES.APPROVED);
    assert.equal(moderateRes.body.data.review.customer.email, user.email);
    assert.equal(moderateRes.body.data.review.order.orderNumber, order.orderNumber);

    // Admins CAN edit admin-created review (rating + images)
    const updateAdminRes = await request(app)
      .patch(`/api/v1/reviews/${adminReviewId}`)
      .set('Cookie', adminCookie)
      .send({
        rating: 4,
        images: [{ url: 'https://res.cloudinary.com/demo/image/upload/adm-img.webp', altText: 'Studio' }],
      });
    assert.equal(updateAdminRes.status, 200);
    assert.equal(updateAdminRes.body.data.review.rating, 4);
    assert.equal(updateAdminRes.body.data.review.hasImages, true);

    // Check updated product ratingSummary on both /api/v1/products & /api/v1/products/:id & /api/v1/reviews/summary
    const productDetailRes = await request(app)
      .get(`/api/v1/products/${product.id}`)
      .set('Cookie', adminCookie);
    assert.equal(productDetailRes.status, 200);
    assert.deepEqual(productDetailRes.body.data.product.ratingSummary, {
      averageRating: 4,
      totalReviews: 2,
      distribution: { 5: 0, 4: 2, 3: 0, 2: 0, 1: 0 },
    });

    const productListRes = await request(app)
      .get(`/api/v1/products?search=${suffix}`)
      .set('Cookie', adminCookie);
    assert.equal(productListRes.status, 200);
    const listedProduct = productListRes.body.data.items.find((p) => p.id === product.id);
    assert.deepEqual(listedProduct.ratingSummary, {
      averageRating: 4,
      totalReviews: 2,
    });

    // List filters: search by customer email, withImages=true, source=customer
    const filteredListRes = await request(app)
      .get(
        `/api/v1/reviews?productId=${product.id}&source=customer&withImages=true&search=${encodeURIComponent(
          user.email
        )}`
      )
      .set('Cookie', adminCookie);
    assert.equal(filteredListRes.status, 200);
    assert.equal(filteredListRes.body.data.items.length, 1);
    assert.equal(filteredListRes.body.data.items[0].id, customerReviewId);

    // GET /api/v1/reviews/:id detail
    const detailRes = await request(app)
      .get(`/api/v1/reviews/${customerReviewId}`)
      .set('Cookie', adminCookie);
    assert.equal(detailRes.status, 200);
    assert.equal(detailRes.body.data.review.moderationNote, 'Verified buyer delivery & authentic image.');

    // Reject & revert to pending clears moderatedAt/moderatedByAdmin
    const pendingAgainRes = await request(app)
      .patch(`/api/v1/reviews/${customerReviewId}/status`)
      .set('Cookie', adminCookie)
      .send({ status: REVIEW_STATUSES.PENDING, moderationNote: 'Re-checking image.' });
    assert.equal(pendingAgainRes.status, 200);
    assert.equal(pendingAgainRes.body.data.review.moderatedAt, null);
    assert.equal(pendingAgainRes.body.data.review.moderatedByAdmin, null);

    // Soft-delete admin review
    const deleteRes = await request(app)
      .delete(`/api/v1/reviews/${adminReviewId}`)
      .set('Cookie', adminCookie);
    assert.equal(deleteRes.status, 200);
    assert.deepEqual(deleteRes.body.data, { id: adminReviewId, deleted: true });

    const notFoundAfterDelete = await request(app)
      .get(`/api/v1/reviews/${adminReviewId}`)
      .set('Cookie', adminCookie);
    assert.equal(notFoundAfterDelete.status, 404);
    assert.equal(notFoundAfterDelete.body.error.code, 'REVIEW_NOT_FOUND');

    const rawDeletedRow = await Review.findByPk(adminReviewId, { paranoid: false });
    assert.ok(rawDeletedRow?.deleted_at || rawDeletedRow?.deletedAt);
  });
});
