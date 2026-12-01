import { describe, it, afterEach, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import request from 'supertest';
import app from '../../app.js';
import {
  sequelize,
  Admin,
  AdminRefreshToken,
  Faq,
  ADMIN_ROLES,
  ADMIN_STATUSES,
  FAQ_STATUSES,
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

describe('FAQ Management API integration tests (/api/v1/faqs)', () => {
  const testAdminEmails = new Set();
  const createdFaqIds = new Set();

  async function createAndLoginAdmin(
    role = ADMIN_ROLES.ADMIN,
    permissions = ['faqs:read', 'faqs:create', 'faqs:update', 'faqs:publish', 'faqs:delete']
  ) {
    const email = `test.faq.adm.${role}.${crypto.randomUUID()}@japaika-admin-test.local`;
    const password = 'AdminFaqPass123!';
    testAdminEmails.add(email);

    await Admin.create({
      id: crypto.randomUUID(),
      email,
      passwordHash: await hashPassword(password, 10),
      fullName: `FAQ ${role}`,
      role,
      permissions: role === ADMIN_ROLES.SUPER_ADMIN ? [] : permissions,
      status: ADMIN_STATUSES.ACTIVE,
    });

    const loginRes = await request(app).post('/api/v1/auth/login').send({ email, password });
    const accessCookie = extractCookies(loginRes.headers['set-cookie']).japaika_admin_access.value;
    return `japaika_admin_access=${accessCookie}`;
  }

  afterEach(async () => {
    delete process.env.DISABLE_RATE_LIMIT;

    if (createdFaqIds.size > 0) {
      await Faq.destroy({ where: { id: [...createdFaqIds] }, force: true });
      createdFaqIds.clear();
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

  it('enforces authentication and strict RBAC across faqs permissions', async () => {
    process.env.DISABLE_RATE_LIMIT = 'true';

    assert.equal((await request(app).get('/api/v1/faqs')).status, 401);

    const zeroCookie = await createAndLoginAdmin(ADMIN_ROLES.EMPLOYEE, []);
    const readOnlyCookie = await createAndLoginAdmin(ADMIN_ROLES.EMPLOYEE, ['faqs:read']);
    const creatorOnlyCookie = await createAndLoginAdmin(ADMIN_ROLES.EMPLOYEE, [
      'faqs:read',
      'faqs:create',
    ]);
    const publishOnlyCookie = await createAndLoginAdmin(ADMIN_ROLES.EMPLOYEE, ['faqs:publish']);

    assert.equal((await request(app).get('/api/v1/faqs').set('Cookie', zeroCookie)).status, 403);
    assert.equal(
      (
        await request(app)
          .post('/api/v1/faqs')
          .set('Cookie', readOnlyCookie)
          .send({ question: 'Sample?', answer: '<p>Read only cannot create.</p>' })
      ).status,
      403
    );

    // Creator without publish permission can save draft, blocked from direct publish
    const publishDenied = await request(app)
      .post('/api/v1/faqs')
      .set('Cookie', creatorOnlyCookie)
      .send({
        question: 'Can creator publish directly?',
        answer: '<p>Should fail with 403 Forbidden cleanly.</p>',
        status: FAQ_STATUSES.PUBLISHED,
      });
    assert.equal(publishDenied.status, 403);

    const draftCreated = await request(app)
      .post('/api/v1/faqs')
      .set('Cookie', creatorOnlyCookie)
      .send({
        question: `Draft Question ${crypto.randomUUID().slice(0, 6)}?`,
        answer: '<p>Readable answer text longer than ten characters.</p>',
      });
    assert.equal(draftCreated.status, 201);
    const createdId = draftCreated.body.data.faq.id;
    createdFaqIds.add(createdId);
    assert.equal(draftCreated.body.data.faq.status, FAQ_STATUSES.DRAFT);

    // Explicit faqs:publish without faqs:read does NOT auto-grant read
    assert.equal(
      (await request(app).get('/api/v1/faqs').set('Cookie', publishOnlyCookie)).status,
      403
    );
    const pubOk = await request(app)
      .patch(`/api/v1/faqs/${createdId}/status`)
      .set('Cookie', publishOnlyCookie)
      .send({ status: FAQ_STATUSES.PUBLISHED });
    assert.equal(pubOk.status, 200);
    assert.equal(pubOk.body.data.faq.status, FAQ_STATUSES.PUBLISHED);
  });

  it('supports create, custom/null categories, dynamic summary categories, publish/unpublish, reorder & soft delete', async () => {
    process.env.DISABLE_RATE_LIMIT = 'true';
    const superCookie = await createAndLoginAdmin(ADMIN_ROLES.SUPER_ADMIN);
    const marker = crypto.randomUUID().slice(0, 8);
    const customCategory = `Shipping ${marker}`;

    // Unsafe script answer rejected
    const xssRes = await request(app)
      .post('/api/v1/faqs')
      .set('Cookie', superCookie)
      .send({
        question: `XSS test ${marker}?`,
        answer: '<p>Safe prefix</p><script>alert(1)</script>',
      });
    assert.equal(xssRes.status, 400);

    // Categorized FAQ with pasted styling (sanitized)
    const create1 = await request(app)
      .post('/api/v1/faqs')
      .set('Cookie', superCookie)
      .send({
        category: customCategory,
        question: `How long does dispatch take (${marker})?`,
        answer: '<p class="MsoNormal">Orders ship in <span style="color:red">48 hours</span>.</p>',
        sortOrder: 5,
      });
    assert.equal(create1.status, 201);
    const faq1 = create1.body.data.faq;
    createdFaqIds.add(faq1.id);
    assert.equal(faq1.category, customCategory);
    assert.equal(faq1.answer, '<p>Orders ship in 48 hours.</p>');

    // Uncategorized FAQ (`category: null`)
    const create2 = await request(app)
      .post('/api/v1/faqs')
      .set('Cookie', superCookie)
      .send({
        category: null,
        question: `Is packaging discreet (${marker})?`,
        answer: '<p>Yes, every shipment uses plain protective packaging.</p>',
        status: FAQ_STATUSES.PUBLISHED,
        sortOrder: 10,
      });
    assert.equal(create2.status, 201);
    const faq2 = create2.body.data.faq;
    createdFaqIds.add(faq2.id);
    assert.equal(faq2.category, null);
    assert.equal(faq2.status, FAQ_STATUSES.PUBLISHED);

    // Summary exposes dynamic categories & counts
    const summaryRes = await request(app)
      .get('/api/v1/faqs/summary')
      .set('Cookie', superCookie);
    assert.equal(summaryRes.status, 200);
    assert.ok(summaryRes.body.data.summary.categories.includes(customCategory));
    assert.ok(summaryRes.body.data.summary.uncategorizedFaqs >= 1);

    // Filter by category and uncategorized
    const byCategoryRes = await request(app)
      .get('/api/v1/faqs')
      .query({ category: customCategory })
      .set('Cookie', superCookie);
    assert.equal(byCategoryRes.status, 200);
    assert.equal(byCategoryRes.body.data.faqs.length, 1);
    assert.equal(byCategoryRes.body.data.faqs[0].id, faq1.id);

    const uncatRes = await request(app)
      .get('/api/v1/faqs')
      .query({ uncategorized: 'true', search: marker })
      .set('Cookie', superCookie);
    assert.equal(uncatRes.status, 200);
    assert.equal(uncatRes.body.data.faqs.length, 1);
    assert.equal(uncatRes.body.data.faqs[0].id, faq2.id);

    // Reorder + edit + unpublish + delete
    const reorderRes = await request(app)
      .patch('/api/v1/faqs/reorder')
      .set('Cookie', superCookie)
      .send({
        items: [
          { id: faq2.id, sortOrder: 1 },
          { id: faq1.id, sortOrder: 2 },
        ],
      });
    assert.equal(reorderRes.status, 200);
    assert.equal(reorderRes.body.data.faqs[0].id, faq2.id);

    const unpubRes = await request(app)
      .patch(`/api/v1/faqs/${faq2.id}/status`)
      .set('Cookie', superCookie)
      .send({ status: FAQ_STATUSES.DRAFT });
    assert.equal(unpubRes.status, 200);
    assert.equal(unpubRes.body.data.faq.status, FAQ_STATUSES.DRAFT);

    const delRes = await request(app)
      .delete(`/api/v1/faqs/${faq1.id}`)
      .set('Cookie', superCookie);
    assert.equal(delRes.status, 200);
    assert.equal(
      (await request(app).get(`/api/v1/faqs/${faq1.id}`).set('Cookie', superCookie)).status,
      404
    );
  });
});
