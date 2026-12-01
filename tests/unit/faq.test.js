import { describe, it, afterEach, mock } from 'node:test';
import assert from 'node:assert/strict';
import { PERMISSION_CATALOG, PERMISSION_SET } from '../../config/permissions.js';
import { normalizePermissionList } from '../../services/admin.service.js';
import {
  Faq,
  FAQ_STATUSES,
  ALL_FAQ_STATUSES,
  ADMIN_ROLES,
} from '../../models/index.js';
import { sanitizeRichTextHtml } from '../../services/legalPage.service.js';
import {
  MAX_FAQ_ANSWER_LENGTH,
  assertValidFaqId,
  normalizeFaqCategory,
  canPublishFaqs,
  assertFaqPublishReady,
  sanitizeFaqListItem,
  sanitizeFaqDetail,
  createFaq,
} from '../../services/faq.service.js';

describe('FAQ Management models, permissions, sanitization & serializers unit tests', () => {
  afterEach(() => {
    mock.restoreAll();
  });

  it('registers faqs permissions with advisory requires metadata and zero auto-grants', () => {
    const keys = [
      'faqs:read',
      'faqs:create',
      'faqs:update',
      'faqs:publish',
      'faqs:delete',
    ];
    for (const key of keys) {
      assert.equal(PERMISSION_SET.has(key), true, `Expected ${key} in PERMISSION_SET`);
    }

    const readEntry = PERMISSION_CATALOG.find((item) => item.key === 'faqs:read');
    const publishEntry = PERMISSION_CATALOG.find((item) => item.key === 'faqs:publish');
    assert.equal(readEntry.module, 'faqs');
    assert.deepEqual(readEntry.requires, []);
    assert.deepEqual(publishEntry.requires, ['faqs:read']);

    const normalized = normalizePermissionList(['faqs:publish']);
    assert.deepEqual(normalized, ['faqs:publish']);
    assert.equal(normalized.includes('faqs:read'), false);
  });

  it('defines aligned single-table Faq Sequelize schema with optional category and no page coupling', () => {
    assert.deepEqual(ALL_FAQ_STATUSES, [FAQ_STATUSES.DRAFT, FAQ_STATUSES.PUBLISHED]);
    assert.equal(Faq.tableName, 'faqs');
    assert.equal(Faq.options.paranoid, true);
    assert.equal(Faq.rawAttributes.category.allowNull, true);
    assert.equal(Faq.rawAttributes.sortOrder.field, 'sort_order');
    assert.equal(Faq.rawAttributes.publishedAt.field, 'published_at');
    assert.equal(Object.prototype.hasOwnProperty.call(Faq.rawAttributes, 'page'), false);
    assert.equal(Object.prototype.hasOwnProperty.call(Faq.rawAttributes, 'placement'), false);
    assert.equal(Object.prototype.hasOwnProperty.call(Faq.rawAttributes, 'showInFooter'), false);
  });

  it('validates FAQ IDs, optional free-form categories, and publish permission checks cleanly', () => {
    const validUuid = '11111111-2222-4333-8444-555555555555';
    assert.equal(assertValidFaqId(` ${validUuid} `), validUuid);
    assert.throws(
      () => assertValidFaqId('bad-id'),
      (err) => err.statusCode === 400 && err.code === 'VALIDATION_ERROR'
    );

    assert.equal(normalizeFaqCategory(undefined), undefined);
    assert.equal(normalizeFaqCategory(null), null);
    assert.equal(normalizeFaqCategory('   '), null);
    assert.equal(normalizeFaqCategory('  Shipping & Dispatch  '), 'Shipping & Dispatch');
    assert.throws(
      () => normalizeFaqCategory('x'.repeat(101)),
      (err) => err.statusCode === 400 && err.code === 'VALIDATION_ERROR'
    );

    assert.equal(canPublishFaqs({ role: ADMIN_ROLES.SUPER_ADMIN, permissions: [] }), true);
    assert.equal(
      canPublishFaqs({ role: ADMIN_ROLES.EMPLOYEE, permissions: ['faqs:create'] }),
      false
    );
    assert.equal(
      canPublishFaqs({ role: ADMIN_ROLES.EMPLOYEE, permissions: ['faqs:publish'] }),
      true
    );
  });

  it('sanitizes rich-text answers, rejects XSS payloads, and enforces readable publish length', () => {
    const clean = sanitizeRichTextHtml(
      '<p class="MsoNormal">We ship within <strong>48 hours</strong>. See <a href="/legal/shipping-policy">Shipping Policy</a>.</p>',
      { maxLength: MAX_FAQ_ANSWER_LENGTH, field: 'answer', label: 'FAQ answer' }
    );
    assert.equal(
      clean,
      '<p>We ship within <strong>48 hours</strong>. See <a href="/legal/shipping-policy">Shipping Policy</a>.</p>'
    );

    assert.throws(
      () =>
        sanitizeRichTextHtml('<p>Answer</p><script>alert(1)</script>', {
          maxLength: MAX_FAQ_ANSWER_LENGTH,
          field: 'answer',
          label: 'FAQ answer',
        }),
      (err) => err.statusCode === 400 && err.code === 'VALIDATION_ERROR'
    );

    assert.throws(
      () => assertFaqPublishReady({ question: 'How fast?', answer: '<p><br></p>' }),
      (err) => err.statusCode === 400 && err.code === 'PUBLISH_VALIDATION_FAILED'
    );
    assert.doesNotThrow(() =>
      assertFaqPublishReady({
        question: 'How fast do orders ship?',
        answer: '<p>Orders are dispatched within 2 business days.</p>',
      })
    );
  });

  it('enforces faqs:publish when creating directly as published and serializes metadata cleanly', async () => {
    await assert.rejects(
      () =>
        createFaq(
          {
            question: 'Do you ship internationally?',
            answer: '<p>Yes, we currently ship across India and the United States.</p>',
            status: 'published',
          },
          { id: 'admin-1', role: ADMIN_ROLES.EMPLOYEE, permissions: ['faqs:create'] }
        ),
      (err) => err.statusCode === 403 && err.code === 'FORBIDDEN'
    );

    const now = new Date('2026-12-01T12:00:00.000Z');
    const mockRow = {
      id: '11111111-2222-4333-8444-555555555555',
      category: 'Authenticity & Care',
      question: 'Are natural gemstones lab-certified?',
      answer: '<p>Every gemstone includes an independent <strong>lab certificate</strong>.</p>',
      status: FAQ_STATUSES.PUBLISHED,
      sortOrder: 2,
      publishedAt: now,
      createdByAdmin: { id: 'a1', fullName: 'Owner', email: 'owner@japaika.test' },
      updatedByAdmin: { id: 'a1', fullName: 'Owner', email: 'owner@japaika.test' },
      created_at: now,
      updated_at: now,
    };

    const listItem = sanitizeFaqListItem(mockRow);
    assert.equal(listItem.category, 'Authenticity & Care');
    assert.equal(listItem.isPublished, true);
    assert.equal(listItem.excerpt, 'Every gemstone includes an independent lab certificate.');
    assert.equal(Object.prototype.hasOwnProperty.call(listItem, 'answer'), false);

    const detail = sanitizeFaqDetail(mockRow);
    assert.equal(detail.answer, mockRow.answer);
  });
});
