import { AppError } from '../utils/http.js';

export const DEFAULT_TIMEOUT_MS = 15000;
export const INTERNAL_API_KEY_HEADER = 'X-Internal-Api-Key';

export function getInvoiceServiceConfig(raw = process.env) {
  const rawBaseUrl = (raw.USER_BACKEND_INTERNAL_URL || '').trim();
  if (!rawBaseUrl) {
    throw new AppError(
      503,
      'INVOICE_SERVICE_UNCONFIGURED',
      'USER_BACKEND_INTERNAL_URL must be explicitly configured in .env.'
    );
  }

  const baseUrl = rawBaseUrl.replace(/\/+$/, '');

  let parsedUrl;
  try {
    parsedUrl = new URL(baseUrl);
  } catch {
    throw new AppError(
      500,
      'INVOICE_SERVICE_MISCONFIGURED',
      'USER_BACKEND_INTERNAL_URL must be a valid http:// or https:// URL.'
    );
  }

  if (parsedUrl.protocol !== 'http:' && parsedUrl.protocol !== 'https:') {
    throw new AppError(
      500,
      'INVOICE_SERVICE_MISCONFIGURED',
      'USER_BACKEND_INTERNAL_URL must use http:// or https:// protocol.'
    );
  }

  const apiKey = (raw.INTERNAL_API_KEY || '').trim();

  if (apiKey.length < 32) {
    throw new AppError(
      503,
      'INVOICE_SERVICE_UNCONFIGURED',
      'INTERNAL_API_KEY must be explicitly configured in .env with at least 32 characters.'
    );
  }

  const accessSecret = (raw.ADMIN_JWT_ACCESS_SECRET || '').trim();
  const refreshSecret = (raw.ADMIN_JWT_REFRESH_SECRET || '').trim();
  if (
    (accessSecret && apiKey === accessSecret) ||
    (refreshSecret && apiKey === refreshSecret)
  ) {
    throw new AppError(
      500,
      'INVOICE_SERVICE_MISCONFIGURED',
      'INTERNAL_API_KEY must not reuse ADMIN_JWT_ACCESS_SECRET or ADMIN_JWT_REFRESH_SECRET.'
    );
  }

  return { baseUrl, apiKey };
}

export function sanitizeInvoiceFilename(invoiceNumber, fallback = 'invoice') {
  const safe = String(invoiceNumber || fallback)
    .trim()
    .replace(/[^A-Za-z0-9._-]+/g, '-')
    .replace(/^-+|-+$/g, '');
  const cleanBase = (safe || fallback).replace(/\.pdf$/i, '');
  return `${cleanBase || fallback}.pdf`;
}

function extractFilenameFromDisposition(headerValue, fallbackName) {
  if (typeof headerValue === 'string') {
    const match = headerValue.match(/filename\*?=(?:UTF-8'')?"?([^";\r\n]+)"?/i);
    if (match && match[1]) {
      return sanitizeInvoiceFilename(match[1], fallbackName);
    }
  }
  return sanitizeInvoiceFilename(fallbackName);
}

function mapUpstreamError(status, parsedBody) {
  const upstreamCode = parsedBody?.error?.code;
  const upstreamMessage = parsedBody?.error?.message;

  if (status === 404) {
    return new AppError(
      404,
      upstreamCode || 'ORDER_NOT_FOUND',
      upstreamMessage || 'Order not found.'
    );
  }

  if (status === 409) {
    return new AppError(
      409,
      upstreamCode || 'INVOICE_UNAVAILABLE',
      upstreamMessage || 'Invoice is not available for this order.'
    );
  }

  if (status === 401 || status === 403) {
    return new AppError(
      502,
      'INVOICE_SERVICE_AUTH_ERROR',
      'Internal invoice service authentication failed.'
    );
  }

  if (status === 400) {
    return new AppError(
      400,
      upstreamCode || 'VALIDATION_ERROR',
      upstreamMessage || 'Invalid invoice request.'
    );
  }

  return new AppError(
    502,
    'INVOICE_SERVICE_UNAVAILABLE',
    'Invoice service is temporarily unavailable. Please try again.'
  );
}

async function parseErrorResponse(response) {
  try {
    return await response.json();
  } catch {
    return null;
  }
}

function normalizeOrderNumber(orderNumber) {
  const normalized = typeof orderNumber === 'string' ? orderNumber.trim().toUpperCase() : '';
  if (!normalized) {
    throw new AppError(400, 'VALIDATION_ERROR', 'Order number is required for invoice lookup.', [
      { field: 'orderNumber', message: 'Order number is required.' },
    ]);
  }
  return normalized;
}

export async function fetchOrderInvoiceJson(
  orderNumber,
  { timeoutMs = DEFAULT_TIMEOUT_MS } = {}
) {
  const normalized = normalizeOrderNumber(orderNumber);
  const { baseUrl, apiKey } = getInvoiceServiceConfig();
  const url = `${baseUrl}/api/v1/internal/orders/${encodeURIComponent(normalized)}/invoice`;

  let response;
  try {
    response = await globalThis.fetch(url, {
      method: 'GET',
      headers: {
        [INTERNAL_API_KEY_HEADER]: apiKey,
        Accept: 'application/json',
      },
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch {
    throw new AppError(
      502,
      'INVOICE_SERVICE_UNAVAILABLE',
      'Invoice service is temporarily unavailable. Please try again.'
    );
  }

  if (!response.ok) {
    const parsedError = await parseErrorResponse(response);
    throw mapUpstreamError(response.status, parsedError);
  }

  let parsed = null;
  try {
    parsed = await response.json();
  } catch {
    parsed = null;
  }

  const invoice = parsed?.data?.invoice;
  if (!invoice || typeof invoice !== 'object') {
    throw new AppError(
      502,
      'INVOICE_SERVICE_UNAVAILABLE',
      'Invoice service returned an unexpected payload.'
    );
  }

  return invoice;
}

export async function fetchOrderInvoicePdf(
  orderNumber,
  { disposition = 'attachment', timeoutMs = DEFAULT_TIMEOUT_MS } = {}
) {
  const normalized = normalizeOrderNumber(orderNumber);
  const safeDisposition = disposition === 'inline' ? 'inline' : 'attachment';
  const { baseUrl, apiKey } = getInvoiceServiceConfig();
  const url = `${baseUrl}/api/v1/internal/orders/${encodeURIComponent(normalized)}/invoice/pdf?disposition=${safeDisposition}`;

  let response;
  try {
    response = await globalThis.fetch(url, {
      method: 'GET',
      headers: {
        [INTERNAL_API_KEY_HEADER]: apiKey,
        Accept: 'application/pdf',
      },
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch {
    throw new AppError(
      502,
      'INVOICE_SERVICE_UNAVAILABLE',
      'Invoice service is temporarily unavailable. Please try again.'
    );
  }

  if (!response.ok) {
    const parsedError = await parseErrorResponse(response);
    throw mapUpstreamError(response.status, parsedError);
  }

  const contentType = String(response.headers.get('content-type') || '').toLowerCase();
  if (!contentType.includes('application/pdf')) {
    throw new AppError(
      502,
      'INVOICE_SERVICE_UNAVAILABLE',
      'Invoice service did not return a PDF document.'
    );
  }

  const pdfBuffer = Buffer.from(await response.arrayBuffer());
  if (pdfBuffer.length === 0) {
    throw new AppError(
      502,
      'INVOICE_SERVICE_UNAVAILABLE',
      'Invoice service returned an empty PDF document.'
    );
  }

  const rawInvoiceHeader = response.headers.get('x-invoice-number');
  const invoiceNumber =
    typeof rawInvoiceHeader === 'string' && rawInvoiceHeader.trim()
      ? rawInvoiceHeader.trim()
      : null;

  const filename = extractFilenameFromDisposition(
    response.headers.get('content-disposition'),
    invoiceNumber || normalized
  );

  return {
    pdfBuffer,
    disposition: safeDisposition,
    filename,
    invoiceNumber,
  };
}

const invoiceProxyService = {
  getInvoiceServiceConfig,
  sanitizeInvoiceFilename,
  fetchOrderInvoiceJson,
  fetchOrderInvoicePdf,
};

export default invoiceProxyService;
