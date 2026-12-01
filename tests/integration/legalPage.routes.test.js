import { describe, it, afterEach, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import request from 'supertest';
import app from '../../app.js';
import {
  sequelize,
  Admin,
  AdminRefreshToken,
  LegalPage,
  ADMIN_ROLES,
  ADMIN_STATUSES,
  LEGAL_PAGE_STATUSES,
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

describe('Legal Pages Management API integration tests (/api/v1/legal-pages)', () => {
  const testAdminEmails = new Set();
  const createdPageIds = new Set();

  async function createAndLoginAdmin(
    role = ADMIN_ROLES.ADMIN,
    permissions = [
      'legal:read',
      'legal:create',
      'legal:update',
      'legal:publish',
      'legal:delete',
    ]
  ) {
    const email = `test.legal.adm.${role}.${crypto.randomUUID()}@japaika-admin-test.local`;
    const password = 'AdminLegalPass123!';
    testAdminEmails.add(email);

    await Admin.create({
      id: crypto.randomUUID(),
      email,
      passwordHash: await hashPassword(password, 10),
      fullName: `Legal ${role}`,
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

    if (createdPageIds.size > 0) {
      await LegalPage.destroy({ where: { id: [...createdPageIds] }, force: true });
      createdPageIds.clear();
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

  it('enforces authentication and strict RBAC across legal permissions', async () => {
    process.env.DISABLE_RATE_LIMIT = 'true';

    assert.equal((await request(app).get('/api/v1/legal-pages')).status, 401);

    const zeroCookie = await createAndLoginAdmin(ADMIN_ROLES.EMPLOYEE, []);
    const readOnlyCookie = await createAndLoginAdmin(ADMIN_ROLES.EMPLOYEE, ['legal:read']);
    const creatorOnlyCookie = await createAndLoginAdmin(ADMIN_ROLES.EMPLOYEE, [
      'legal:read',
      'legal:create',
    ]);
    const publishOnlyCookie = await createAndLoginAdmin(ADMIN_ROLES.EMPLOYEE, [
      'legal:publish',
    ]);

    assert.equal(
      (await request(app).get('/api/v1/legal-pages').set('Cookie', zeroCookie)).status,
      403
    );
    assert.equal(
      (
        await request(app)
          .post('/api/v1/legal-pages')
          .set('Cookie', readOnlyCookie)
          .send({ title: 'Draft Page', content: '<p>Draft text</p>' })
      ).status,
      403
    );

    // Creator without publish permission can create draft but gets 403 trying to publish directly
    const directPublishDenied = await request(app)
      .post('/api/v1/legal-pages')
      .set('Cookie', creatorOnlyCookie)
      .send({
        title: `Policy ${crypto.randomUUID().slice(0, 6)}`,
        content: '<p>Substantial legal policy text for testing publish rules.</p>',
        status: LEGAL_PAGE_STATUSES.PUBLISHED,
      });
    assert.equal(directPublishDenied.status, 403);

    const draftCreated = await request(app)
      .post('/api/v1/legal-pages')
      .set('Cookie', creatorOnlyCookie)
      .send({
        title: `Draft ${crypto.randomUUID().slice(0, 6)}`,
        content: '<p>Substantial legal policy text for testing publish rules.</p>',
      });
    assert.equal(draftCreated.status, 201);
    const createdId = draftCreated.body.data.legalPage.id;
    createdPageIds.add(createdId);
    assert.equal(draftCreated.body.data.legalPage.status, LEGAL_PAGE_STATUSES.DRAFT);

    // Explicit legal_pages:publish without legal_pages:read does NOT auto-grant read
    assert.equal(
      (await request(app).get('/api/v1/legal-pages').set('Cookie', publishOnlyCookie)).status,
      403
    );
    const publishedOk = await request(app)
      .patch(`/api/v1/legal-pages/${createdId}/status`)
      .set('Cookie', publishOnlyCookie)
      .send({ status: LEGAL_PAGE_STATUSES.PUBLISHED });
    assert.equal(publishedOk.status, 200);
    assert.equal(publishedOk.body.data.legalPage.status, LEGAL_PAGE_STATUSES.PUBLISHED);
  });

  it('supports create, sanitized rich text, publish/unpublish, reorder, soft-delete, and slug reuse', async () => {
    process.env.DISABLE_RATE_LIMIT = 'true';
    const superCookie = await createAndLoginAdmin(ADMIN_ROLES.SUPER_ADMIN);
    const marker = crypto.randomUUID().slice(0, 8);
    const sharedSlug = `privacy-policy-${marker}`;

    // Unsafe script payload rejected
    const xssRes = await request(app)
      .post('/api/v1/legal-pages')
      .set('Cookie', superCookie)
      .send({
        title: `Bad Page ${marker}`,
        slug: `bad-${marker}`,
        content: '<p>Hi</p><script>alert(1)</script>',
      });
    assert.equal(xssRes.status, 400);

    // Rejected if legacy showInFooter field is submitted
    const footerRejected = await request(app)
      .post('/api/v1/legal-pages')
      .set('Cookie', superCookie)
      .send({
        title: `Footer Reject ${marker}`,
        slug: `footer-reject-${marker}`,
        content: '<p>Test content without footer placement.</p>',
        showInFooter: true,
      });
    assert.equal(footerRejected.status, 400);

    // Create draft page with pasted Word styling (safely sanitized)
    const createRes = await request(app)
      .post('/api/v1/legal-pages')
      .set('Cookie', superCookie)
      .send({
        title: `Privacy Policy ${marker}`,
        slug: sharedSlug,
        summary: 'Customer data handling',
        content:
          '<h2 class="MsoTitle">Privacy <span style="color:red">Notice</span></h2><p>We safeguard customer data securely across India and US.</p>',
        sortOrder: 5,
      });
    assert.equal(createRes.status, 201);
    const page1 = createRes.body.data.legalPage;
    createdPageIds.add(page1.id);
    assert.equal(page1.slug, sharedSlug);
    assert.equal(page1.status, LEGAL_PAGE_STATUSES.DRAFT);
    assert.equal(Object.prototype.hasOwnProperty.call(page1, 'showInFooter'), false);

    const summaryRes = await request(app)
      .get('/api/v1/legal-pages/summary')
      .set('Cookie', superCookie);
    assert.equal(summaryRes.status, 200);
    assert.equal(
      Object.prototype.hasOwnProperty.call(summaryRes.body.data.summary, 'footerPages'),
      false
    );
    assert.equal(
      page1.content,
      '<h2>Privacy Notice</h2><p>We safeguard customer data securely across India and US.</p>'
    );

    // Duplicate slug rejected with 409
    const dupRes = await request(app)
      .post('/api/v1/legal-pages')
      .set('Cookie', superCookie)
      .send({ title: 'Dup', slug: sharedSlug, content: '<p>Duplicate</p>' });
    assert.equal(dupRes.status, 409);
    assert.equal(dupRes.body.error.code, 'LEGAL_PAGE_SLUG_EXISTS');

    // Publish, unpublish, and edit
    const pubRes = await request(app)
      .patch(`/api/v1/legal-pages/${page1.id}/status`)
      .set('Cookie', superCookie)
      .send({ status: LEGAL_PAGE_STATUSES.PUBLISHED });
    assert.equal(pubRes.status, 200);
    assert.ok(pubRes.body.data.legalPage.publishedAt);

    const unpubRes = await request(app)
      .patch(`/api/v1/legal-pages/${page1.id}/status`)
      .set('Cookie', superCookie)
      .send({ status: LEGAL_PAGE_STATUSES.DRAFT });
    assert.equal(unpubRes.status, 200);
    assert.equal(unpubRes.body.data.legalPage.status, LEGAL_PAGE_STATUSES.DRAFT);

    // Reorder second page
    const create2Res = await request(app)
      .post('/api/v1/legal-pages')
      .set('Cookie', superCookie)
      .send({
        title: `Terms of Use ${marker}`,
        content: '<p>Terms and conditions copy exceeding twenty characters.</p>',
        sortOrder: 10,
      });
    assert.equal(create2Res.status, 201);
    const page2 = create2Res.body.data.legalPage;
    createdPageIds.add(page2.id);

    const reorderRes = await request(app)
      .patch('/api/v1/legal-pages/reorder')
      .set('Cookie', superCookie)
      .send({
        items: [
          { id: page2.id, sortOrder: 1 },
          { id: page1.id, sortOrder: 2 },
        ],
      });
    assert.equal(reorderRes.status, 200);
    assert.equal(reorderRes.body.data.legalPages[0].id, page2.id);

    // Soft-delete frees slug for immediate recreation
    const delRes = await request(app)
      .delete(`/api/v1/legal-pages/${page1.id}`)
      .set('Cookie', superCookie);
    assert.equal(delRes.status, 200);

    const recreateRes = await request(app)
      .post('/api/v1/legal-pages')
      .set('Cookie', superCookie)
      .send({
        title: `Privacy Policy Recreated ${marker}`,
        slug: sharedSlug,
        content: '<p>Fresh policy content replacing deleted version cleanly.</p>',
      });
    assert.equal(recreateRes.status, 201);
    createdPageIds.add(recreateRes.body.data.legalPage.id);
    assert.equal(recreateRes.body.data.legalPage.slug, sharedSlug);
  });
});
