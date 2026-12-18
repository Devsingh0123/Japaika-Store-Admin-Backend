import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  Category,
  ProductCategory,
  Product,
  ProductVariant,
  ProductMedia,
  ALL_PRODUCT_TYPES,
  ALL_PRODUCT_STATUSES,
  ALL_PRODUCT_MEDIA_TYPES,
  SUPPORTED_MARKETS,
  SUPPORTED_COUNTRIES,
  DEFAULT_COUNTRY,
} from '../../models/index.js';
import {
  slugifyProduct,
  resolveAndValidateProductSlug,
  normalizeSku,
  buildOptionSignature,
  normalizeAndValidatePrices,
  sanitizeVariant,
  sanitizeProductTaxes,
  normalizeAndValidateTaxes,
  sanitizeProductSections,
  normalizeAndValidateProductSections,
  extractProductCategories,
  resolveCategoryAssignmentPlan,
  sanitizeMediaItem,
  sanitizeProductDetail,
  sanitizeProductListItem,
} from '../../services/product.service.js';
import { CLOUDINARY_FOLDERS } from '../../services/media.service.js';
import {
  hasValidPdfSignature,
  hasValidCertificateSignature,
  hasValidVideoSignature,
  hasValidProductMediaSignature,
} from '../../middlewares/upload.middleware.js';

describe('Product, ProductVariant & ProductMedia models alignment with DATABASE_SCHEMA.md', () => {
  it('defines products, product_variants (prices JSON), and product_media with exact snake_case columns and associations', () => {
    assert.equal(Product.getTableName(), 'products');
    assert.equal(Product.options.paranoid, true);
    assert.deepEqual(
      Object.values(Product.rawAttributes).map((a) => a.field),
      [
        'id',
        'name',
        'slug',
        'product_type',
        'status',
        'short_description',
        'sections',
        'variant_options',
        'taxes',
        'hsn_code',
        'certificate_url',
        'certificate_public_id',
        'certificate_resource_type',
        'certificate_label',
        'weight_grams',
        'length_cm',
        'width_cm',
        'height_cm',
        'shipping_notes',
        'is_featured',
        'is_best_seller',
        'seo_title',
        'seo_description',
        'published_at',
        'created_at',
        'updated_at',
        'deleted_at',
      ]
    );
    assert.deepEqual(Product.rawAttributes.productType.values, [...ALL_PRODUCT_TYPES]);
    assert.deepEqual(Product.rawAttributes.status.values, [...ALL_PRODUCT_STATUSES]);

    assert.equal(ProductVariant.getTableName(), 'product_variants');
    assert.equal(ProductVariant.options.paranoid, true);
    assert.deepEqual(
      Object.values(ProductVariant.rawAttributes).map((a) => a.field),
      [
        'id',
        'product_id',
        'sku',
        'title',
        'option_values',
        'option_signature',
        'prices',
        'stock_quantity',
        'low_stock_threshold',
        'is_active',
        'is_default',
        'sort_order',
        'created_at',
        'updated_at',
        'deleted_at',
      ]
    );

    assert.equal(SUPPORTED_MARKETS.IN.currency, 'INR');
    assert.equal(SUPPORTED_MARKETS.US.currency, 'USD');
    assert.deepEqual(SUPPORTED_COUNTRIES, ['IN', 'US']);
    assert.equal(DEFAULT_COUNTRY, 'IN');

    assert.equal(ProductMedia.getTableName(), 'product_media');
    assert.equal(ProductMedia.options.updatedAt, false);
    assert.deepEqual(
      Object.values(ProductMedia.rawAttributes).map((a) => a.field),
      [
        'id',
        'product_id',
        'media_type',
        'media_url',
        'media_public_id',
        'thumbnail_url',
        'mime_type',
        'duration_seconds',
        'alt_text',
        'is_primary',
        'sort_order',
        'created_at',
      ]
    );
    assert.deepEqual(ProductMedia.rawAttributes.mediaType.values, [...ALL_PRODUCT_MEDIA_TYPES]);

    assert.equal(ProductCategory.getTableName(), 'product_categories');
    assert.equal(ProductCategory.options.updatedAt, false);
    assert.deepEqual(
      Object.values(ProductCategory.rawAttributes).map((a) => a.field),
      ['product_id', 'category_id', 'is_primary', 'created_at']
    );

    assert.ok(Category.associations.products);
    assert.ok(Product.associations.categories);
    assert.ok(Product.associations.categoryLinks);
    assert.ok(ProductCategory.associations.product);
    assert.ok(Category.associations.productLinks);
    assert.ok(ProductCategory.associations.category);
    assert.equal(Product.associations.category, undefined);
    assert.ok(Product.associations.variants);
    assert.ok(Product.associations.media);
  });
});

describe('Product slug, SKU, option signature, regional pricing, country taxes & unified media helpers', () => {
  it('generates and validates product slugs and SKUs', () => {
    assert.equal(
      slugifyProduct('  Ceylon Yellow Sapphire (Pukhraj) 5.25 Ratti! '),
      'ceylon-yellow-sapphire-pukhraj-5-25-ratti'
    );
    assert.equal(
      resolveAndValidateProductSlug('', 'Nepali 5 Mukhi Rudraksha'),
      'nepali-5-mukhi-rudraksha'
    );
    assert.throws(() => resolveAndValidateProductSlug('bad__slug!!', 'Fallback'), {
      code: 'VALIDATION_ERROR',
    });

    assert.equal(normalizeSku(' jpk-puk-001 ', 'pukhraj'), 'JPK-PUK-001');
    assert.match(normalizeSku('', 'pukhraj', 0), /^JPK-PUKHRAJ-1[A-F0-9]{6}$/);
  });

  it('validates regional prices (IN/INR & US/USD), omits null entries, and rejects invalid currencies or sale prices', () => {
    assert.equal(buildOptionSignature('simple', null), 'default');
    assert.equal(
      buildOptionSignature('variant', { Size: '14', Metal: 'Silver' }),
      'metal=silver|size=14'
    );
    assert.throws(() => buildOptionSignature('variant', {}), {
      code: 'VALIDATION_ERROR',
    });

    assert.deepEqual(normalizeAndValidatePrices({}), {});
    assert.deepEqual(normalizeAndValidatePrices(null), {});

    // Dual-market + currency inference + null entry removal
    assert.deepEqual(
      normalizeAndValidatePrices({
        in: { price: 20000, salePrice: 18000 },
        US: { currency: 'USD', price: 280 },
      }),
      {
        IN: { currency: 'INR', price: 20000, salePrice: 18000 },
        US: { currency: 'USD', price: 280, salePrice: null },
      }
    );

    // Single-market US-only + null IN omission
    assert.deepEqual(
      normalizeAndValidatePrices({
        IN: null,
        US: { currency: 'USD', price: 150, salePrice: 120 },
      }),
      {
        US: { currency: 'USD', price: 150, salePrice: 120 },
      }
    );

    // Unsupported country
    assert.throws(() => normalizeAndValidatePrices({ UK: { price: 100 } }), {
      code: 'VALIDATION_ERROR',
    });

    // Currency mismatch
    assert.throws(
      () => normalizeAndValidatePrices({ IN: { currency: 'USD', price: 100 } }),
      { code: 'VALIDATION_ERROR' }
    );

    // Invalid sale prices
    assert.throws(
      () => normalizeAndValidatePrices({ IN: { currency: 'INR', price: 15000, salePrice: 15000 } }),
      { code: 'INVALID_SALE_PRICE' }
    );
    assert.throws(
      () => normalizeAndValidatePrices({ US: { currency: 'USD', price: 200, salePrice: 0 } }),
      { code: 'INVALID_SALE_PRICE' }
    );

    // Sanitized variant computes per-market effectivePrice and omits flat price fields
    const sanitized = sanitizeVariant({
      id: '11111111-1111-4111-8111-111111111111',
      product_id: '22222222-2222-4222-8222-222222222222',
      sku: 'JPK-PUKH-1',
      prices: JSON.stringify({
        IN: { currency: 'INR', price: 20000, salePrice: 18000 },
        US: { currency: 'USD', price: 280, salePrice: null },
      }),
      stock_quantity: 5,
      low_stock_threshold: 2,
      is_active: true,
      is_default: true,
      sort_order: 0,
    });

    assert.deepEqual(sanitized.prices, {
      IN: { currency: 'INR', price: 20000, salePrice: 18000, effectivePrice: 18000 },
      US: { currency: 'USD', price: 280, salePrice: null, effectivePrice: 280 },
    });
    assert.equal('price' in sanitized, false);
    assert.equal('salePrice' in sanitized, false);
    assert.equal('effectivePrice' in sanitized, false);

    const defaultTaxes = normalizeAndValidateTaxes(undefined);
    assert.deepEqual(defaultTaxes, {
      IN: { label: 'GST', rate: 0 },
      US: { label: 'Tax', rate: 0 },
    });

    const updatedTaxes = normalizeAndValidateTaxes(
      {
        IN: { label: 'GST', rate: 3 },
        US: { label: 'Sales Tax', rate: 8.25 },
      },
      defaultTaxes
    );
    assert.deepEqual(updatedTaxes, {
      IN: { label: 'GST', rate: 3 },
      US: { label: 'Sales Tax', rate: 8.25 },
    });

    const partialTaxes = normalizeAndValidateTaxes(
      { US: { rate: 6.5 } },
      updatedTaxes
    );
    assert.deepEqual(partialTaxes, {
      IN: { label: 'GST', rate: 3 },
      US: { label: 'Sales Tax', rate: 6.5 },
    });

    assert.deepEqual(sanitizeProductTaxes({ IN: { label: 'GST', rate: 5 } }), {
      IN: { label: 'GST', rate: 5 },
      US: { label: 'Tax', rate: 0 },
    });

    assert.throws(() => normalizeAndValidateTaxes({ GB: { label: 'VAT', rate: 20 } }), {
      code: 'VALIDATION_ERROR',
    });
    assert.throws(() => normalizeAndValidateTaxes({ IN: { label: '   ', rate: 3 } }), {
      code: 'VALIDATION_ERROR',
    });
    assert.throws(() => normalizeAndValidateTaxes({ US: { label: 'Tax', rate: 101 } }), {
      code: 'VALIDATION_ERROR',
    });
    assert.throws(() => normalizeAndValidateTaxes({ US: { label: 'Tax', rate: 8.125 } }), {
      code: 'VALIDATION_ERROR',
    });
  });

  it('validates image, video (MP4/WebM), and PDF certificate magic-byte signatures and sanitizes media items', () => {
    assert.equal(CLOUDINARY_FOLDERS.PRODUCTS, 'japaika-ecom/products');
    assert.equal(CLOUDINARY_FOLDERS.CERTIFICATES, 'japaika-ecom/certificates');

    const pdfBuf = Buffer.from('%PDF-1.7\nsample laboratory certificate', 'ascii');
    const mp4Buf = Buffer.from([
      0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6f, 0x6d,
    ]);
    const webmBuf = Buffer.from([
      0x1a, 0x45, 0xdf, 0xa3, 0x9f, 0x42, 0x86, 0x81, 0x01, 0x42, 0xf7, 0x81,
    ]);
    const badBuf = Buffer.from('not a pdf, image, or video file', 'ascii');

    assert.equal(hasValidPdfSignature(pdfBuf), true);
    assert.equal(hasValidPdfSignature(badBuf), false);
    assert.equal(hasValidCertificateSignature(pdfBuf, 'application/pdf'), true);
    assert.equal(hasValidCertificateSignature(badBuf, 'application/pdf'), false);

    assert.equal(hasValidVideoSignature(mp4Buf, 'video/mp4'), true);
    assert.equal(hasValidVideoSignature(webmBuf, 'video/webm'), true);
    assert.equal(hasValidVideoSignature(badBuf, 'video/mp4'), false);
    assert.equal(hasValidProductMediaSignature(mp4Buf, 'video/mp4'), true);
    assert.equal(hasValidProductMediaSignature(webmBuf, 'video/webm'), true);
    assert.equal(hasValidProductMediaSignature(badBuf, 'image/png'), false);

    const sanitizedVideo = sanitizeMediaItem({
      id: '11111111-1111-4111-8111-111111111111',
      product_id: '22222222-2222-4222-8222-222222222222',
      media_type: 'video',
      media_url: 'https://res.cloudinary.com/demo/video/upload/japaika-ecom/products/vid1.mp4',
      media_public_id: 'japaika-ecom/products/vid1',
      thumbnail_url: 'https://res.cloudinary.com/demo/video/upload/japaika-ecom/products/vid1.jpg',
      mime_type: 'video/mp4',
      duration_seconds: '12.50',
      alt_text: '360 gemstone preview',
      is_primary: false,
      sort_order: 1,
      created_at: new Date('2026-11-23T10:00:00.000Z'),
    });

    assert.equal(sanitizedVideo.mediaType, 'video');
    assert.equal(sanitizedVideo.durationSeconds, 12.5);
    assert.equal(sanitizedVideo.isPrimary, false);

    const serializedProduct = sanitizeProductListItem({
      id: '33333333-3333-4333-8333-333333333333',
      name: 'Ceylon Sapphire',
      slug: 'ceylon-sapphire',
      product_type: 'simple',
      status: 'active',
      categories: [
        {
          id: 'cat-sec-1',
          name: 'Healing Stones',
          slug: 'healing-stones',
          parent_id: null,
          is_active: true,
          ProductCategory: { isPrimary: false },
        },
        {
          id: 'cat-pri-1',
          name: 'Gemstones',
          slug: 'gemstones',
          parent_id: null,
          is_active: true,
          ProductCategory: { isPrimary: true },
        },
      ],
      taxes: { IN: { label: 'GST', rate: 3 }, US: { label: 'Tax', rate: 0 } },
      is_featured: false,
      is_best_seller: true,
      variants: [],
      media: [],
      created_at: new Date('2026-12-02T10:00:00.000Z'),
      updated_at: new Date('2026-12-02T10:00:00.000Z'),
    });
    assert.deepEqual(serializedProduct.category, {
      id: 'cat-pri-1',
      name: 'Gemstones',
      slug: 'gemstones',
    });
    assert.equal(serializedProduct.isFeatured, false);
    assert.equal(serializedProduct.isBestSeller, true);
    assert.deepEqual(serializedProduct.taxes, {
      IN: { label: 'GST', rate: 3 },
      US: { label: 'Tax', rate: 0 },
    });
    assert.equal('gstRate' in serializedProduct, false);

    const serializedDefaultDetail = sanitizeProductDetail({
      id: '44444444-4444-4444-8444-444444444444',
      name: 'Rudraksha Mala',
      slug: 'rudraksha-mala',
      product_type: 'simple',
      status: 'draft',
      categories: [
        {
          id: 'cat-sub-1',
          name: 'Blue Sapphire',
          slug: 'blue-sapphire',
          parent_id: 'cat-pri-1',
          is_active: false,
          ProductCategory: { isPrimary: false },
        },
        {
          id: 'cat-pri-1',
          name: 'Gemstones',
          slug: 'gemstones',
          parent_id: null,
          is_active: true,
          ProductCategory: { isPrimary: true },
        },
      ],
      taxes: { IN: { label: 'GST', rate: 0 }, US: { label: 'Tax', rate: 0 } },
      variants: [],
      media: [],
    });
    assert.equal(serializedDefaultDetail.primaryCategoryId, 'cat-pri-1');
    assert.deepEqual(serializedDefaultDetail.categoryIds, ['cat-pri-1', 'cat-sub-1']);
    assert.deepEqual(serializedDefaultDetail.category, {
      id: 'cat-pri-1',
      name: 'Gemstones',
      slug: 'gemstones',
      parentId: null,
      isActive: true,
    });
    assert.equal(serializedDefaultDetail.categories.length, 2);
    assert.equal(serializedDefaultDetail.categories[0].isPrimary, true);
    assert.equal(serializedDefaultDetail.categories[1].isActive, false);
    assert.equal('categoryId' in serializedDefaultDetail, false);
    assert.equal(serializedDefaultDetail.isBestSeller, false);
    assert.equal('gstRate' in serializedDefaultDetail, false);
    assert.deepEqual(serializedDefaultDetail.sections, []);
    assert.equal('description' in serializedDefaultDetail, false);
    assert.equal('traditionalSignificance' in serializedDefaultDetail, false);
    assert.equal('wearingInstructions' in serializedDefaultDetail, false);
    assert.equal('careInstructions' in serializedDefaultDetail, false);
    assert.equal('specifications' in serializedDefaultDetail, false);
  });

  it('validates, sanitizes, assigns stable IDs, and preserves ordering for unlimited dynamic product sections', () => {
    assert.equal(normalizeAndValidateProductSections(undefined), undefined);
    assert.deepEqual(normalizeAndValidateProductSections(null), []);
    assert.deepEqual(normalizeAndValidateProductSections([]), []);

    // Supports more than 10 sections cleanly (no fixed limit) and auto-assigns UUIDs when omitted
    const manySectionsInput = Array.from({ length: 12 }, (_, idx) => ({
      ...(idx === 0 ? { id: 'sec-overview' } : {}),
      heading: `  Section Heading ${idx + 1}  `,
      content: `<p class="MsoNormal">Details for <strong>item ${idx + 1}</strong>.</p>`,
    }));
    const normalizedMany = normalizeAndValidateProductSections(manySectionsInput);
    assert.equal(normalizedMany.length, 12);
    assert.equal(normalizedMany[0].id, 'sec-overview');
    assert.equal(normalizedMany[0].heading, 'Section Heading 1');
    assert.equal(normalizedMany[0].content, '<p>Details for <strong>item 1</strong>.</p>');
    assert.ok(normalizedMany[11].id.length >= 32);
    assert.equal(normalizedMany[11].heading, 'Section Heading 12');

    // Rejects duplicate explicit IDs, missing headings, empty readable content, and unsafe HTML
    assert.throws(
      () =>
        normalizeAndValidateProductSections([
          { id: 'dup-id', heading: 'First', content: '<p>Valid text</p>' },
          { id: 'dup-id', heading: 'Second', content: '<p>More text</p>' },
        ]),
      { code: 'VALIDATION_ERROR' }
    );
    assert.throws(
      () => normalizeAndValidateProductSections([{ heading: '   ', content: '<p>Valid</p>' }]),
      { code: 'VALIDATION_ERROR' }
    );
    assert.throws(
      () => normalizeAndValidateProductSections([{ heading: 'Care', content: '<p><br></p>' }]),
      { code: 'VALIDATION_ERROR' }
    );
    assert.throws(
      () =>
        normalizeAndValidateProductSections([
          { heading: 'Unsafe', content: '<p>Hello</p><script>alert(1)</script>' },
        ]),
      { code: 'VALIDATION_ERROR' }
    );

    const sanitizedDetail = sanitizeProductDetail({
      id: '55555555-5555-4555-8555-555555555555',
      name: 'Emerald Pendant',
      slug: 'emerald-pendant',
      product_type: 'simple',
      status: 'active',
      short_description: 'Colombian natural emerald pendant',
      sections: JSON.stringify([
        { id: 'sec-2', heading: 'Care', content: '<p>Wipe gently.</p>' },
        { id: 'sec-1', heading: 'Overview', content: '<p>Handcrafted gold.</p>' },
      ]),
      specifications: [{ key: 'Origin', value: 'Should not leak' }],
      variants: [],
      media: [],
    });
    assert.deepEqual(
      sanitizedDetail.sections.map((s) => s.id),
      ['sec-2', 'sec-1']
    );
    assert.equal('specifications' in sanitizedDetail, false);
    assert.deepEqual(sanitizeProductSections('invalid-json'), []);
  });

  it('resolves multi-category assignment plans with primary auto-default, preservation, and validation', () => {
    const c1 = '11111111-1111-4111-8111-111111111111';
    const c2 = '22222222-2222-4222-8222-222222222222';
    const c3 = '33333333-3333-4333-8333-333333333333';

    assert.deepEqual(resolveCategoryAssignmentPlan({}), {
      nextCategoryIds: [],
      nextPrimaryCategoryId: null,
      shouldSync: false,
    });

    // Auto-defaults primaryCategoryId to categoryIds[0] when omitted
    assert.deepEqual(
      resolveCategoryAssignmentPlan({
        categoryIdsInput: [c1, c2, c1],
      }),
      {
        nextCategoryIds: [c1, c2],
        nextPrimaryCategoryId: c1,
        shouldSync: true,
      }
    );

    // Preserves existing primary when updating categoryIds without specifying primaryCategoryId
    assert.deepEqual(
      resolveCategoryAssignmentPlan({
        categoryIdsInput: [c3, c2],
        existingLinks: [
          { categoryId: c1, isPrimary: false },
          { categoryId: c2, isPrimary: true },
        ],
      }),
      {
        nextCategoryIds: [c3, c2],
        nextPrimaryCategoryId: c2,
        shouldSync: true,
      }
    );

    // Falls back to categoryIds[0] when previous primary was removed
    assert.deepEqual(
      resolveCategoryAssignmentPlan({
        categoryIdsInput: [c3, c1],
        existingLinks: [
          { categoryId: c1, isPrimary: false },
          { categoryId: c2, isPrimary: true },
        ],
      }),
      {
        nextCategoryIds: [c3, c1],
        nextPrimaryCategoryId: c3,
        shouldSync: true,
      }
    );

    // Switches primary when only primaryCategoryId is passed for an already-assigned category
    assert.deepEqual(
      resolveCategoryAssignmentPlan({
        primaryCategoryIdInput: c1,
        existingLinks: [
          { categoryId: c1, isPrimary: false },
          { categoryId: c2, isPrimary: true },
        ],
      }),
      {
        nextCategoryIds: [c1, c2],
        nextPrimaryCategoryId: c1,
        shouldSync: true,
      }
    );

    // Rejects primaryCategoryId not present in categoryIds or assigned links
    assert.throws(
      () =>
        resolveCategoryAssignmentPlan({
          categoryIdsInput: [c1, c2],
          primaryCategoryIdInput: c3,
        }),
      { code: 'VALIDATION_ERROR' }
    );
    assert.throws(
      () =>
        resolveCategoryAssignmentPlan({
          primaryCategoryIdInput: c3,
          existingLinks: [{ categoryId: c1, isPrimary: true }],
        }),
      { code: 'VALIDATION_ERROR' }
    );
    assert.throws(
      () =>
        resolveCategoryAssignmentPlan({
          categoryIdsInput: [],
          primaryCategoryIdInput: c1,
        }),
      { code: 'VALIDATION_ERROR' }
    );

    assert.deepEqual(extractProductCategories({ categories: [] }), []);
  });
});
