import { describe, it, afterEach, mock } from 'node:test';
import assert from 'node:assert/strict';
import { PERMISSION_CATALOG, PERMISSION_SET } from '../../config/permissions.js';
import { normalizePermissionList } from '../../services/admin.service.js';
import {
  LegalPage,
  LEGAL_PAGE_STATUSES,
  ALL_LEGAL_PAGE_STATUSES,
  ADMIN_ROLES,
} from '../../models/index.js';
import {
  validateSafeHref,
  sanitizeRichTextHtml,
  extractPlainTextFromHtml,
} from '../../utils/html.js';
import {
  assertValidLegalPageId,
  canPublishLegalPages,
  resolveAndValidateLegalSlug,
  assertPublishReady,
  sanitizeLegalPageListItem,
  sanitizeLegalPageDetail,
  createLegalPage,
} from '../../services/legalPage.service.js';

describe('Legal Pages models, permissions, rich-text sanitization & serializers unit tests', () => {
  afterEach(() => {
    mock.restoreAll();
  });

  it('registers legal permissions with advisory requires metadata and zero auto-grants', () => {
    const keys = [
      'legal:read',
      'legal:create',
      'legal:update',
      'legal:publish',
      'legal:delete',
    ];
    for (const key of keys) {
      assert.equal(PERMISSION_SET.has(key), true, `Expected ${key} in PERMISSION_SET`);
    }

    const readEntry = PERMISSION_CATALOG.find((item) => item.key === 'legal:read');
    const publishEntry = PERMISSION_CATALOG.find((item) => item.key === 'legal:publish');
    assert.equal(readEntry.module, 'legal');
    assert.deepEqual(readEntry.requires, []);
    assert.deepEqual(publishEntry.requires, ['legal:read']);

    const normalized = normalizePermissionList(['legal:publish']);
    assert.deepEqual(normalized, ['legal:publish']);
    assert.equal(normalized.includes('legal:read'), false);
  });

  it('defines aligned LegalPage Sequelize model schema', () => {
    assert.deepEqual(ALL_LEGAL_PAGE_STATUSES, [
      LEGAL_PAGE_STATUSES.DRAFT,
      LEGAL_PAGE_STATUSES.PUBLISHED,
    ]);
    assert.equal(LegalPage.tableName, 'legal_pages');
    assert.equal(LegalPage.options.paranoid, true);
    assert.equal(LegalPage.rawAttributes.slug.unique, true);
    assert.equal(Object.prototype.hasOwnProperty.call(LegalPage.rawAttributes, 'showInFooter'), false);
    assert.equal(LegalPage.rawAttributes.sortOrder.field, 'sort_order');
    assert.equal(LegalPage.rawAttributes.publishedAt.field, 'published_at');
  });

  it('validates IDs, slugs, and publish permission checks cleanly', () => {
    const validUuid = '11111111-2222-4333-8444-555555555555';
    assert.equal(assertValidLegalPageId(` ${validUuid} `), validUuid);
    assert.throws(
      () => assertValidLegalPageId('bad-id'),
      (err) => err.statusCode === 400 && err.code === 'VALIDATION_ERROR'
    );

    assert.equal(resolveAndValidateLegalSlug(undefined, 'Return & Refund Policy'), 'return-refund-policy');
    assert.equal(resolveAndValidateLegalSlug('  Custom-Policy-2026 ', 'Ignored'), 'custom-policy-2026');
    assert.throws(
      () => resolveAndValidateLegalSlug('Invalid Slug!', 'Fallback'),
      (err) => err.statusCode === 400 && err.code === 'VALIDATION_ERROR'
    );

    assert.equal(canPublishLegalPages({ role: ADMIN_ROLES.SUPER_ADMIN, permissions: [] }), true);
    assert.equal(
      canPublishLegalPages({ role: ADMIN_ROLES.EMPLOYEE, permissions: ['legal:create'] }),
      false
    );
    assert.equal(
      canPublishLegalPages({ role: ADMIN_ROLES.EMPLOYEE, permissions: ['legal:publish'] }),
      true
    );
  });

  it('sanitizes rich-text HTML cleanly and rejects XSS payloads', () => {
    const dirtyWordPaste =
      '<!--StartFragment--><style>.x{color:red}</style><h2 class="heading">Shipping <span style="font-size:12px">Terms</span></h2><div>We dispatch within <strong>2 business days</strong>. Visit <a href="https://japaika.example/help" target="_blank" onclick="alert(1)"></a></div>';
    assert.throws(
      () => sanitizeRichTextHtml(dirtyWordPaste),
      (err) => err.statusCode === 400 && err.code === 'VALIDATION_ERROR'
    );

    const benignPaste =
      '<!--Word--><style>.mso{}</style><h2 class="MsoNormal">Shipping <span style="color:red">Terms</span></h2><div>We dispatch within <strong>2 business days</strong>. Visit <a href="https://japaika.example/help" target="_blank" class="lnk">Support</a> or <a href="/contact">Contact Us</a>.</div>';
    const clean = sanitizeRichTextHtml(benignPaste);

    assert.equal(clean.includes('<style>'), false);
    assert.equal(clean.includes('Word'), false);
    assert.equal(clean.includes('class='), false);
    assert.equal(clean.includes('style='), false);
    assert.equal(
      clean,
      '<h2>Shipping Terms</h2><p>We dispatch within <strong>2 business days</strong>. Visit <a href="https://japaika.example/help" target="_blank" rel="noopener noreferrer">Support</a> or <a href="/contact">Contact Us</a>.</p>'
    );

    for (const badHtml of [
      '<p>Hello</p><script>alert(1)</script>',
      '<p><a href="javascript:alert(1)">Click</a></p>',
      '<iframe src="https://evil.test"></iframe>',
      '<p onmouseover="alert(1)">Hover</p>',
      '<svg onload="alert(1)"></svg>',
    ]) {
      assert.throws(
        () => sanitizeRichTextHtml(badHtml),
        (err) => err.statusCode === 400 && err.code === 'VALIDATION_ERROR'
      );
    }

    assert.equal(validateSafeHref('/legal/privacy'), '/legal/privacy');
    assert.equal(validateSafeHref('mailto:support@japaika.com'), 'mailto:support@japaika.com');
    assert.equal(validateSafeHref('//evil.com'), null);
    assert.equal(validateSafeHref('javascript:void(0)'), null);
  });

  it('extracts plain text from rich HTML and enforces readable publish length', () => {
    const emptyEditorHtml = '<p><br></p><p>&nbsp;</p>';
    assert.equal(extractPlainTextFromHtml(emptyEditorHtml), '');
    assert.throws(
      () => assertPublishReady({ title: 'Privacy', slug: 'privacy', content: emptyEditorHtml }),
      (err) => err.statusCode === 400 && err.code === 'PUBLISH_VALIDATION_FAILED'
    );

    const richHtml = '<h2>Privacy Policy</h2><p>We respect your personal privacy and protect data.</p>';
    assert.equal(
      extractPlainTextFromHtml(richHtml),
      'Privacy Policy We respect your personal privacy and protect data.'
    );
    assert.doesNotThrow(() =>
      assertPublishReady({ title: 'Privacy', slug: 'privacy', content: richHtml })
    );
  });

  it('enforces legal:publish when creating directly as published and serializes metadata cleanly', async () => {
    await assert.rejects(
      () =>
        createLegalPage(
          {
            title: 'Terms of Use',
            content: '<p>Full terms and conditions copy exceeding twenty characters.</p>',
            status: 'published',
          },
          { id: 'admin-1', role: ADMIN_ROLES.EMPLOYEE, permissions: ['legal:create'] }
        ),
      (err) => err.statusCode === 403 && err.code === 'FORBIDDEN'
    );

    const now = new Date('2026-12-01T10:00:00.000Z');
    const mockRow = {
      id: '11111111-2222-4333-8444-555555555555',
      title: 'Shipping Policy',
      slug: 'shipping-policy',
      summary: 'Domestic & international dispatch timelines',
      content: '<h2>Dispatch</h2><p>Orders ship within two business days across India and US.</p>',
      status: LEGAL_PAGE_STATUSES.PUBLISHED,
      sortOrder: 1,
      seoTitle: 'Shipping Policy | Japaika',
      seoDescription: 'Learn about shipping timelines',
      publishedAt: now,
      createdByAdmin: { id: 'a1', fullName: 'Owner', email: 'owner@japaika.test' },
      updatedByAdmin: { id: 'a1', fullName: 'Owner', email: 'owner@japaika.test' },
      created_at: now,
      updated_at: now,
    };

    const listItem = sanitizeLegalPageListItem(mockRow);
    assert.equal(listItem.isPublished, true);
    assert.equal(Object.prototype.hasOwnProperty.call(listItem, 'showInFooter'), false);
    assert.equal(listItem.excerpt, 'Dispatch Orders ship within two business days across India and US.');
    assert.equal(listItem.wordCount, 11);
    assert.equal(Object.prototype.hasOwnProperty.call(listItem, 'content'), false);

    const detail = sanitizeLegalPageDetail(mockRow);
    assert.equal(detail.content, mockRow.content);
  });
});
