import { describe, it, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import {
  User,
  Order,
  OrderItem,
  ORDER_STATUSES,
  ALL_ORDER_STATUSES,
  PAYMENT_METHODS,
  ALL_PAYMENT_METHODS,
  PAYMENT_STATUSES,
  ALL_PAYMENT_STATUSES,
  CANCELLED_BY_ACTORS,
  ALL_CANCELLED_BY_ACTORS,
} from '../../models/index.js';
import {
  resolveOrderLookup,
  validateTrackingUrl,
  getAllowedNextStatuses,
  isOrderInvoiceEligible,
  serializeAdminOrderDetail,
} from '../../services/order.service.js';
import razorpayService, {
  getRazorpayConfig,
  getRazorpayClient,
  createRefund,
  fetchOrderPayments,
} from '../../services/razorpay.service.js';
import {
  getInvoiceServiceConfig,
  sanitizeInvoiceFilename,
  fetchOrderInvoiceJson,
  fetchOrderInvoicePdf,
} from '../../services/invoiceProxy.service.js';

describe('Order models, transitions, serializers, Razorpay & Invoice Proxy unit tests', () => {
  const originalFetch = globalThis.fetch;
  const originalGetRazorpayClient = razorpayService.getRazorpayClient;
  const originalKeyId = process.env.RAZORPAY_KEY_ID;
  const originalKeySecret = process.env.RAZORPAY_KEY_SECRET;
  const originalInternalUrl = process.env.USER_BACKEND_INTERNAL_URL;
  const originalInternalApiKey = process.env.INTERNAL_API_KEY;

  afterEach(() => {
    globalThis.fetch = originalFetch;
    razorpayService.getRazorpayClient = originalGetRazorpayClient;

    if (originalKeyId === undefined) delete process.env.RAZORPAY_KEY_ID;
    else process.env.RAZORPAY_KEY_ID = originalKeyId;

    if (originalKeySecret === undefined) delete process.env.RAZORPAY_KEY_SECRET;
    else process.env.RAZORPAY_KEY_SECRET = originalKeySecret;

    if (originalInternalUrl === undefined) delete process.env.USER_BACKEND_INTERNAL_URL;
    else process.env.USER_BACKEND_INTERNAL_URL = originalInternalUrl;

    if (originalInternalApiKey === undefined) delete process.env.INTERNAL_API_KEY;
    else process.env.INTERNAL_API_KEY = originalInternalApiKey;
  });

  it('defines Order, OrderItem, and User schemas & enums matching docs/DATABASE_SCHEMA.md §12', () => {
    assert.equal(User.getTableName(), 'users');
    assert.equal(Order.getTableName(), 'orders');
    assert.equal(OrderItem.getTableName(), 'order_items');

    assert.deepEqual(ALL_ORDER_STATUSES, [
      'pending_payment',
      'confirmed',
      'processing',
      'packed',
      'shipped',
      'delivered',
      'cancelled',
    ]);
    assert.deepEqual(ALL_PAYMENT_METHODS, ['razorpay', 'cod']);
    assert.deepEqual(ALL_PAYMENT_STATUSES, [
      'pending',
      'paid',
      'failed',
      'refund_pending',
      'refunded',
    ]);
    assert.deepEqual(ALL_CANCELLED_BY_ACTORS, ['customer', 'admin']);

    assert.ok(Order.rawAttributes.invoiceNumber);
    assert.equal(Order.rawAttributes.invoiceNumber.field, 'invoice_number');
    assert.ok(Order.rawAttributes.invoiceIssuedAt);
    assert.equal(Order.rawAttributes.invoiceIssuedAt.field, 'invoice_issued_at');
    assert.ok(Order.rawAttributes.razorpaySignature);
    assert.equal(Order.rawAttributes.razorpaySignature.field, 'razorpay_signature');
    assert.equal(Order.rawAttributes.stockRestored.field, 'stock_restored');
    assert.equal(OrderItem.rawAttributes.unitEffectivePrice.field, 'unit_effective_price');
    assert.equal(OrderItem.rawAttributes.taxLabel.field, 'tax_label');
    assert.equal(OrderItem.rawAttributes.taxRate.field, 'tax_rate');
    assert.equal('gstRate' in OrderItem.rawAttributes, false);
  });

  it('resolves UUID or orderNumber lookup and rejects malformed identifiers', () => {
    const uuid = '550e8400-e29b-41d4-a716-446655440000';
    assert.deepEqual(resolveOrderLookup(uuid), { id: uuid });
    assert.deepEqual(resolveOrderLookup('jpk-20261127-ab12cd'), {
      orderNumber: 'JPK-20261127-AB12CD',
    });

    assert.throws(
      () => resolveOrderLookup('bad-order-id'),
      (err) => err.statusCode === 400 && err.code === 'VALIDATION_ERROR'
    );
  });

  it('sanitizes trackingUrl and rejects unsafe protocols', () => {
    assert.equal(validateTrackingUrl(undefined), undefined);
    assert.equal(validateTrackingUrl(null), null);
    assert.equal(validateTrackingUrl('   '), null);
    assert.equal(
      validateTrackingUrl(' https://track.example.com/awb/12345 '),
      'https://track.example.com/awb/12345'
    );

    assert.throws(
      () => validateTrackingUrl('javascript:alert(1)'),
      (err) => err.statusCode === 400 && err.code === 'VALIDATION_ERROR'
    );
    assert.throws(
      () => validateTrackingUrl('data:text/html,<script>'),
      (err) => err.statusCode === 400 && err.code === 'VALIDATION_ERROR'
    );
    assert.throws(
      () => validateTrackingUrl('not-a-valid-url'),
      (err) => err.statusCode === 400 && err.code === 'VALIDATION_ERROR'
    );
  });

  it('computes allowedNextStatuses respecting Razorpay payment gate and terminal states', () => {
    assert.deepEqual(
      getAllowedNextStatuses({
        status: ORDER_STATUSES.CONFIRMED,
        paymentMethod: PAYMENT_METHODS.RAZORPAY,
        paymentStatus: PAYMENT_STATUSES.PENDING,
      }),
      []
    );

    assert.deepEqual(
      getAllowedNextStatuses({
        status: ORDER_STATUSES.CONFIRMED,
        paymentMethod: PAYMENT_METHODS.RAZORPAY,
        paymentStatus: PAYMENT_STATUSES.PAID,
      }),
      [ORDER_STATUSES.PROCESSING, ORDER_STATUSES.PACKED]
    );

    assert.deepEqual(
      getAllowedNextStatuses({
        status: ORDER_STATUSES.PACKED,
        paymentMethod: PAYMENT_METHODS.COD,
        paymentStatus: PAYMENT_STATUSES.PENDING,
      }),
      [ORDER_STATUSES.SHIPPED]
    );

    assert.deepEqual(
      getAllowedNextStatuses({
        status: ORDER_STATUSES.CANCELLED,
        paymentMethod: PAYMENT_METHODS.RAZORPAY,
        paymentStatus: PAYMENT_STATUSES.REFUNDED,
      }),
      []
    );
  });

  it('omits razorpaySignature in serialized order detail', () => {
    const serialized = serializeAdminOrderDetail({
      id: 'ord-1',
      orderNumber: 'JPK-20261127-AAAAAA',
      status: ORDER_STATUSES.CONFIRMED,
      paymentMethod: PAYMENT_METHODS.RAZORPAY,
      paymentStatus: PAYMENT_STATUSES.PAID,
      country: 'IN',
      currency: 'INR',
      subtotalAmount: '1000.00',
      discountAmount: '100.00',
      shippingAmount: '0.00',
      taxAmount: '26.21',
      grandTotalAmount: '900.00',
      shippingAddress: { fullName: 'A', phone: '1', addressLine1: 'Line', city: 'C', state: 'S', postalCode: '560001', country: 'IN' },
      razorpayOrderId: 'order_123',
      razorpayPaymentId: 'pay_123',
      razorpaySignature: 'secret_hmac_signature_should_never_leak',
      stockRestored: false,
      items: [
        {
          id: '22222222-2222-4222-8222-222222222222',
          productId: '33333333-3333-4333-8333-333333333333',
          variantId: '44444444-4444-4444-8444-444444444444',
          productName: 'Blue Sapphire',
          variantTitle: 'Default',
          sku: 'JPK-BS-01',
          hsnCode: '7103',
          taxLabel: 'GST',
          taxRate: '3.00',
          quantity: 1,
          unitPrice: '900.00',
          unitSalePrice: null,
          unitEffectivePrice: '900.00',
          lineTotal: '900.00',
          taxAmount: '26.21',
          productImageUrl: null,
          certificateUrl: null,
        },
      ],
    });

    assert.equal('razorpaySignature' in serialized, false);
    assert.equal('razorpaySignature' in serialized.payment, false);
    assert.equal(serialized.payment.razorpayOrderId, 'order_123');
    assert.equal(serialized.payment.razorpayPaymentId, 'pay_123');
    assert.equal(serialized.items.length, 1);
    assert.equal(serialized.items[0].hsnCode, '7103');
    assert.equal(serialized.items[0].taxLabel, 'GST');
    assert.equal(serialized.items[0].taxRate, '3.00');
    assert.equal(serialized.items[0].taxAmount, '26.21');
    assert.equal('gstRate' in serialized.items[0], false);
    assert.equal(CANCELLED_BY_ACTORS.ADMIN, 'admin');
  });

  it('validates Razorpay credentials and executes refund & payment-fetch SDK calls cleanly', async () => {
    assert.throws(
      () => getRazorpayConfig({}),
      (err) => err.statusCode === 503 && err.code === 'PAYMENT_GATEWAY_UNCONFIGURED'
    );

    process.env.RAZORPAY_KEY_ID = 'rzp_test_abc';
    process.env.RAZORPAY_KEY_SECRET = 'rzp_secret_xyz';

    const { client: sdkClient, keyId } = getRazorpayClient();
    assert.equal(keyId, 'rzp_test_abc');
    assert.equal(typeof sdkClient.payments?.refund, 'function');
    assert.equal(typeof sdkClient.orders?.fetchPayments, 'function');

    let capturedRefundCall = null;
    razorpayService.getRazorpayClient = () => ({
      keyId: 'rzp_test_abc',
      client: {
        payments: {
          refund: async (paymentId, payload) => {
            capturedRefundCall = { paymentId, payload };
            return {
              id: 'rfnd_Test123',
              amount: 1620000,
              currency: 'INR',
              status: 'processed',
              speed_requested: 'normal',
              speed_processed: 'normal',
            };
          },
        },
        orders: {
          fetchPayments: async (orderId) => {
            assert.equal(orderId, 'order_Test123');
            return { items: [{ id: 'pay_1', status: 'captured', amount: 50000 }] };
          },
        },
      },
    });

    const refund = await createRefund({
      razorpayPaymentId: 'pay_Test999',
      amountMinor: 1620000,
      speed: 'normal',
      receipt: 'JPK-20261127-AAAAAA',
      notes: { reason: 'Admin test' },
    });

    assert.equal(capturedRefundCall.paymentId, 'pay_Test999');
    assert.equal(capturedRefundCall.payload.amount, 1620000);
    assert.equal(capturedRefundCall.payload.speed, 'normal');
    assert.equal(capturedRefundCall.payload.receipt, 'JPK-20261127-AAAAAA');
    assert.deepEqual(capturedRefundCall.payload.notes, { reason: 'Admin test' });
    assert.equal(refund.razorpayRefundId, 'rfnd_Test123');
    assert.equal(refund.amountMinor, 1620000);
    assert.equal(refund.status, 'processed');

    const items = await fetchOrderPayments('order_Test123');
    assert.equal(items.length, 1);
    assert.equal(items[0].id, 'pay_1');

    // Gateway API error mapping (SDK error -> 502 PAYMENT_GATEWAY_ERROR)
    razorpayService.getRazorpayClient = () => ({
      keyId: 'rzp_test_abc',
      client: {
        payments: {
          refund: async () => {
            throw { statusCode: 400, error: { description: 'Payment already fully refunded.' } };
          },
        },
        orders: {
          fetchPayments: async () => {
            throw new Error('network down');
          },
        },
      },
    });

    await assert.rejects(
      () => createRefund({ razorpayPaymentId: 'pay_Test999', amountMinor: 100 }),
      (err) =>
        err.statusCode === 502 &&
        err.code === 'PAYMENT_GATEWAY_ERROR' &&
        err.message.includes('already fully refunded')
    );

    // Network error mapping (502 PAYMENT_GATEWAY_UNAVAILABLE)
    await assert.rejects(
      () => fetchOrderPayments('order_Test123'),
      (err) => err.statusCode === 502 && err.code === 'PAYMENT_GATEWAY_UNAVAILABLE'
    );
  });

  it('evaluates invoice eligibility and includes invoice fields in serialized order detail', () => {
    assert.equal(isOrderInvoiceEligible(null), false);
    assert.equal(
      isOrderInvoiceEligible({ paymentStatus: PAYMENT_STATUSES.PENDING, paidAt: null }),
      false
    );
    assert.equal(
      isOrderInvoiceEligible({ paymentStatus: PAYMENT_STATUSES.FAILED, paidAt: null }),
      false
    );
    assert.equal(
      isOrderInvoiceEligible({ paymentStatus: PAYMENT_STATUSES.PAID, paidAt: null }),
      true
    );
    assert.equal(
      isOrderInvoiceEligible({ paymentStatus: PAYMENT_STATUSES.REFUND_PENDING, paidAt: new Date() }),
      true
    );
    assert.equal(
      isOrderInvoiceEligible({ paymentStatus: PAYMENT_STATUSES.REFUNDED, paidAt: new Date() }),
      true
    );

    const serialized = serializeAdminOrderDetail({
      id: 'ord-inv-1',
      orderNumber: 'JPK-20261130-ABC123',
      invoiceNumber: 'JPK/26-27/00042',
      invoiceIssuedAt: '2026-11-30T05:00:00.000Z',
      status: ORDER_STATUSES.CONFIRMED,
      paymentMethod: PAYMENT_METHODS.RAZORPAY,
      paymentStatus: PAYMENT_STATUSES.PAID,
      country: 'IN',
      currency: 'INR',
      subtotalAmount: '1000.00',
      discountAmount: '0.00',
      shippingAmount: '0.00',
      taxAmount: '29.13',
      grandTotalAmount: '1000.00',
      shippingAddress: {
        fullName: 'A',
        phone: '1',
        addressLine1: 'Line',
        city: 'C',
        state: 'S',
        postalCode: '560001',
        country: 'IN',
      },
      stockRestored: false,
      items: [],
    });

    assert.deepEqual(serialized.invoice, {
      invoiceNumber: 'JPK/26-27/00042',
      issuedAt: '2026-11-30T05:00:00.000Z',
    });
    assert.equal(serialized.canViewInvoice, true);
  });

  it('validates internal API key config and proxies invoice JSON & PDF via X-Internal-Api-Key', async () => {
    assert.throws(
      () => getInvoiceServiceConfig({}),
      (err) => err.statusCode === 503 && err.code === 'INVOICE_SERVICE_UNCONFIGURED'
    );
    assert.throws(
      () => getInvoiceServiceConfig({ INTERNAL_API_KEY: 'internal_api_key_test_value_32_characters_long' }),
      (err) => err.statusCode === 503 && err.code === 'INVOICE_SERVICE_UNCONFIGURED'
    );
    assert.throws(
      () => getInvoiceServiceConfig({ NODE_ENV: 'development', USER_BACKEND_INTERNAL_URL: 'http://127.0.0.1:5000' }),
      (err) => err.statusCode === 503 && err.code === 'INVOICE_SERVICE_UNCONFIGURED'
    );
    assert.throws(
      () =>
        getInvoiceServiceConfig({
          USER_BACKEND_INTERNAL_URL: 'http://127.0.0.1:5000',
          INTERNAL_API_KEY: 'too_short_key',
        }),
      (err) => err.statusCode === 503 && err.code === 'INVOICE_SERVICE_UNCONFIGURED'
    );
    assert.throws(
      () => getInvoiceServiceConfig({ USER_BACKEND_INTERNAL_URL: 'ftp://internal.local' }),
      (err) => err.statusCode === 500 && err.code === 'INVOICE_SERVICE_MISCONFIGURED'
    );
    assert.throws(
      () =>
        getInvoiceServiceConfig({
          USER_BACKEND_INTERNAL_URL: 'http://127.0.0.1:5000',
          INTERNAL_API_KEY: 'shared_secret_same_as_jwt_access_key_1234',
          ADMIN_JWT_ACCESS_SECRET: 'shared_secret_same_as_jwt_access_key_1234',
        }),
      (err) => err.statusCode === 500 && err.code === 'INVOICE_SERVICE_MISCONFIGURED'
    );

    assert.equal(sanitizeInvoiceFilename('JPK/26-27/00001'), 'JPK-26-27-00001.pdf');

    process.env.USER_BACKEND_INTERNAL_URL = 'http://127.0.0.1:5000/';
    process.env.INTERNAL_API_KEY = 'internal_api_key_test_value_32_characters_long';

    let seenCall = null;
    globalThis.fetch = async (url, init) => {
      seenCall = { url, init };
      return new Response(
        JSON.stringify({
          success: true,
          data: { invoice: { invoiceNumber: 'JPK/26-27/00001', orderNumber: 'JPK-20261130-ABC123' } },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    };

    const invoice = await fetchOrderInvoiceJson('jpk-20261130-abc123');
    assert.equal(
      seenCall.url,
      'http://127.0.0.1:5000/api/v1/internal/orders/JPK-20261130-ABC123/invoice'
    );
    assert.equal(seenCall.init.headers['X-Internal-Api-Key'], 'internal_api_key_test_value_32_characters_long');
    assert.equal(seenCall.url.includes('internal_api_key'), false);
    assert.equal(invoice.invoiceNumber, 'JPK/26-27/00001');

    // PDF fetch
    globalThis.fetch = async (url, init) => {
      seenCall = { url, init };
      return new Response(Buffer.from('%PDF-1.4\n%fake-pdf'), {
        status: 200,
        headers: {
          'Content-Type': 'application/pdf',
          'Content-Disposition': 'inline; filename="JPK-26-27-00001.pdf"',
          'X-Invoice-Number': 'JPK/26-27/00001',
        },
      });
    };

    const pdf = await fetchOrderInvoicePdf('JPK-20261130-ABC123', { disposition: 'inline' });
    assert.equal(
      seenCall.url,
      'http://127.0.0.1:5000/api/v1/internal/orders/JPK-20261130-ABC123/invoice/pdf?disposition=inline'
    );
    assert.equal(seenCall.init.headers['X-Internal-Api-Key'], 'internal_api_key_test_value_32_characters_long');
    assert.equal(pdf.disposition, 'inline');
    assert.equal(pdf.filename, 'JPK-26-27-00001.pdf');
    assert.equal(pdf.invoiceNumber, 'JPK/26-27/00001');
    assert.equal(pdf.pdfBuffer.subarray(0, 5).toString('utf8'), '%PDF-');

    // Upstream 409 pass-through
    globalThis.fetch = async () =>
      new Response(
        JSON.stringify({ success: false, error: { code: 'INVOICE_UNAVAILABLE', message: 'Not paid' } }),
        { status: 409, headers: { 'Content-Type': 'application/json' } }
      );
    await assert.rejects(
      () => fetchOrderInvoiceJson('JPK-20261130-ABC123'),
      (err) => err.statusCode === 409 && err.code === 'INVOICE_UNAVAILABLE'
    );

    // Upstream 401 -> 502 INVOICE_SERVICE_AUTH_ERROR
    globalThis.fetch = async () =>
      new Response(
        JSON.stringify({ success: false, error: { code: 'UNAUTHORIZED', message: 'Bad key' } }),
        { status: 401, headers: { 'Content-Type': 'application/json' } }
      );
    await assert.rejects(
      () => fetchOrderInvoicePdf('JPK-20261130-ABC123'),
      (err) => err.statusCode === 502 && err.code === 'INVOICE_SERVICE_AUTH_ERROR'
    );

    // Non-PDF response -> 502
    globalThis.fetch = async () =>
      new Response('<html>not pdf</html>', { status: 200, headers: { 'Content-Type': 'text/html' } });
    await assert.rejects(
      () => fetchOrderInvoicePdf('JPK-20261130-ABC123'),
      (err) => err.statusCode === 502 && err.code === 'INVOICE_SERVICE_UNAVAILABLE'
    );

    // Network failure -> 502
    globalThis.fetch = async () => {
      throw new Error('ECONNREFUSED');
    };
    await assert.rejects(
      () => fetchOrderInvoiceJson('JPK-20261130-ABC123'),
      (err) => err.statusCode === 502 && err.code === 'INVOICE_SERVICE_UNAVAILABLE'
    );
  });
});
