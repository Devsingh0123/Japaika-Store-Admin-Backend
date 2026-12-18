import { Op, QueryTypes } from 'sequelize';
import {
  sequelize,
  Product,
  ProductMedia,
  Order,
  User,
  PRODUCT_STATUSES,
  PRODUCT_MEDIA_TYPES,
  ORDER_STATUSES,
  ALL_ORDER_STATUSES,
  PAYMENT_STATUSES,
} from '../models/index.js';
import { hasPermission } from '../middlewares/auth.middleware.js';
import { normalizeSupportedCountry } from './shippingSetting.service.js';
import {
  buildDateRangeFilter,
  resolveDateRangeWindow,
  toIsoOrNull,
  toPlainRecord,
} from '../utils/common.js';
import { decimalToMinorUnits, formatMinorUnits, formatSignedMinorUnits } from '../utils/money.js';

const CAPTURED_PAYMENT_STATUSES = Object.freeze([
  PAYMENT_STATUSES.PAID,
  PAYMENT_STATUSES.REFUND_PENDING,
  PAYMENT_STATUSES.REFUNDED,
]);

const PAID_TIMESTAMP_SQL = 'COALESCE(o.paid_at, o.created_at)';
const REFUNDED_TIMESTAMP_SQL = 'COALESCE(o.refunded_at, o.updated_at)';

function formatUtcBucketKey(date, granularity = 'day') {
  const year = date.getUTCFullYear();
  const month = String(date.getUTCMonth() + 1).padStart(2, '0');
  if (granularity === 'month') {
    return `${year}-${month}`;
  }
  const day = String(date.getUTCDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function buildSqlWhereFilters({ country, startDate, endDate, timestampExpr, prefix }) {
  const clauses = [];
  const replacements = {};

  if (country) {
    clauses.push(`o.country = :${prefix}Country`);
    replacements[`${prefix}Country`] = country;
  }

  if (startDate) {
    clauses.push(`${timestampExpr} >= :${prefix}Start`);
    replacements[`${prefix}Start`] = startDate;
  }

  if (endDate) {
    clauses.push(`${timestampExpr} <= :${prefix}End`);
    replacements[`${prefix}End`] = endDate;
  }

  return {
    sqlAnd: clauses.length > 0 ? `AND ${clauses.join(' AND ')}` : '',
    replacements,
  };
}

/**
 * Computes separate INR and USD netRevenue (gross captured minus completed refunds)
 * without double subtraction or cross-currency mixing, accurately handling partial refunds.
 */
export function buildCurrencyRevenueSummary(capturedRows = [], refundRows = []) {
  const totalsByCurrency = {
    INR: { grossMinor: 0, refundedMinor: 0 },
    USD: { grossMinor: 0, refundedMinor: 0 },
  };

  for (const row of capturedRows) {
    const curr = String(row.currency || '').toUpperCase();
    if (!Object.prototype.hasOwnProperty.call(totalsByCurrency, curr)) continue;
    totalsByCurrency[curr].grossMinor += decimalToMinorUnits(row.grossRevenue);
  }

  for (const row of refundRows) {
    const curr = String(row.currency || '').toUpperCase();
    if (!Object.prototype.hasOwnProperty.call(totalsByCurrency, curr)) continue;
    totalsByCurrency[curr].refundedMinor += decimalToMinorUnits(row.refundedAmount);
  }

  return {
    INR: {
      netRevenue: formatSignedMinorUnits(
        totalsByCurrency.INR.grossMinor - totalsByCurrency.INR.refundedMinor
      ),
    },
    USD: {
      netRevenue: formatSignedMinorUnits(
        totalsByCurrency.USD.grossMinor - totalsByCurrency.USD.refundedMinor
      ),
    },
  };
}

function enumerateTrendBuckets(window, observedKeys = []) {
  const keys = [];
  const granularity = window.granularity || 'day';

  let cursorStart = window.startDate ? new Date(window.startDate) : null;
  let cursorEnd = window.endDate ? new Date(window.endDate) : null;

  if (!cursorStart && observedKeys.length > 0) {
    const sorted = [...observedKeys].sort();
    const first = sorted[0];
    const last = sorted[sorted.length - 1];
    cursorStart = new Date(
      granularity === 'month' ? `${first}-01T00:00:00.000Z` : `${first}T00:00:00.000Z`
    );
    const now = new Date();
    const parsedLast = new Date(
      granularity === 'month' ? `${last}-01T00:00:00.000Z` : `${last}T00:00:00.000Z`
    );
    cursorEnd = parsedLast > now ? parsedLast : now;
  }

  if (
    !cursorStart ||
    !cursorEnd ||
    Number.isNaN(cursorStart.getTime()) ||
    Number.isNaN(cursorEnd.getTime())
  ) {
    return [formatUtcBucketKey(new Date(), granularity)];
  }

  if (granularity === 'month') {
    let year = cursorStart.getUTCFullYear();
    let month = cursorStart.getUTCMonth();
    const endYear = cursorEnd.getUTCFullYear();
    const endMonth = cursorEnd.getUTCMonth();

    let guard = 0;
    while ((year < endYear || (year === endYear && month <= endMonth)) && guard < 120) {
      keys.push(`${year}-${String(month + 1).padStart(2, '0')}`);
      month += 1;
      if (month > 11) {
        month = 0;
        year += 1;
      }
      guard += 1;
    }
    return keys;
  }

  const cursor = new Date(
    Date.UTC(cursorStart.getUTCFullYear(), cursorStart.getUTCMonth(), cursorStart.getUTCDate())
  );
  const endDay = new Date(
    Date.UTC(cursorEnd.getUTCFullYear(), cursorEnd.getUTCMonth(), cursorEnd.getUTCDate())
  );

  let guard = 0;
  while (cursor <= endDay && guard < 366) {
    keys.push(formatUtcBucketKey(cursor, 'day'));
    cursor.setUTCDate(cursor.getUTCDate() + 1);
    guard += 1;
  }

  return keys;
}

/**
 * Combines payment-capture and refund SQL buckets into a continuous zero-filled
 * net-revenue trend series with INR and USD kept strictly separate.
 */
export function buildTrendSeries({ window, revenueRows = [], refundRows = [] }) {
  const bucketMap = new Map();

  const ensureBucket = (key) => {
    if (!bucketMap.has(key)) {
      bucketMap.set(key, {
        INR: { grossMinor: 0, refundedMinor: 0 },
        USD: { grossMinor: 0, refundedMinor: 0 },
      });
    }
    return bucketMap.get(key);
  };

  for (const row of revenueRows) {
    const curr = String(row.currency || '').toUpperCase();
    if (!row.bucket || (curr !== 'INR' && curr !== 'USD')) continue;
    ensureBucket(row.bucket)[curr].grossMinor += decimalToMinorUnits(row.grossRevenue);
  }

  for (const row of refundRows) {
    const curr = String(row.currency || '').toUpperCase();
    if (!row.bucket || (curr !== 'INR' && curr !== 'USD')) continue;
    ensureBucket(row.bucket)[curr].refundedMinor += decimalToMinorUnits(row.refundedAmount);
  }

  const orderedKeys = enumerateTrendBuckets(window, [...bucketMap.keys()]);

  return orderedKeys.map((date) => {
    const entry = bucketMap.get(date) || {
      INR: { grossMinor: 0, refundedMinor: 0 },
      USD: { grossMinor: 0, refundedMinor: 0 },
    };

    return {
      date,
      INR: {
        netRevenue: formatSignedMinorUnits(entry.INR.grossMinor - entry.INR.refundedMinor),
      },
      USD: {
        netRevenue: formatSignedMinorUnits(entry.USD.grossMinor - entry.USD.refundedMinor),
      },
    };
  });
}

function serializeRecentOrder(orderInstance) {
  const order = toPlainRecord(orderInstance);
  return {
    id: order.id,
    orderNumber: order.orderNumber,
    status: order.status,
    country: order.country,
    currency: order.currency,
    grandTotalAmount: formatMinorUnits(decimalToMinorUnits(order.grandTotalAmount)),
    customer: order.user
      ? {
          id: order.user.id,
          email: order.user.email,
          fullName: order.user.fullName ?? null,
        }
      : null,
    createdAt: toIsoOrNull(order.created_at ?? order.createdAt),
  };
}

async function getOrdersDashboardSlice({ window, country, limit }) {
  const dateFmt = window.granularity === 'month' ? '%Y-%m' : '%Y-%m-%d';

  const statusWhere = {};
  if (country) {
    statusWhere.country = country;
  }
  const createdRange = buildDateRangeFilter(window.dateFrom, window.dateTo);
  if (createdRange) {
    statusWhere.created_at = createdRange;
  }

  const paidFilter = buildSqlWhereFilters({
    country,
    startDate: window.startDate,
    endDate: window.endDate,
    timestampExpr: PAID_TIMESTAMP_SQL,
    prefix: 'paid',
  });
  const refundedFilter = buildSqlWhereFilters({
    country,
    startDate: window.startDate,
    endDate: window.endDate,
    timestampExpr: REFUNDED_TIMESTAMP_SQL,
    prefix: 'refund',
  });
  const countryWhere = country ? { country } : {};

  const [
    statusRows,
    capturedRows,
    refundRows,
    trendRevenueRows,
    trendRefundRows,
    bestSellerRows,
    recentOrdersRaw,
  ] = await Promise.all([
    Order.findAll({
      where: statusWhere,
      attributes: ['status', [sequelize.fn('COUNT', sequelize.col('id')), 'count']],
      group: ['status'],
      raw: true,
    }),

    sequelize.query(
      `SELECT
        o.currency AS currency,
        SUM(o.grand_total_amount) AS grossRevenue
      FROM orders o
      WHERE o.payment_status IN (:capturedStatuses)
      ${paidFilter.sqlAnd}
      GROUP BY o.currency`,
      {
        replacements: {
          capturedStatuses: [...CAPTURED_PAYMENT_STATUSES],
          ...paidFilter.replacements,
        },
        type: QueryTypes.SELECT,
      }
    ),

    sequelize.query(
      `SELECT
        o.currency AS currency,
        SUM(COALESCE(o.refund_amount, o.grand_total_amount)) AS refundedAmount
      FROM orders o
      WHERE o.payment_status = :refundedStatus
      ${refundedFilter.sqlAnd}
      GROUP BY o.currency`,
      {
        replacements: {
          refundedStatus: PAYMENT_STATUSES.REFUNDED,
          ...refundedFilter.replacements,
        },
        type: QueryTypes.SELECT,
      }
    ),

    sequelize.query(
      `SELECT
        DATE_FORMAT(${PAID_TIMESTAMP_SQL}, :dateFmt) AS bucket,
        o.currency AS currency,
        SUM(o.grand_total_amount) AS grossRevenue
      FROM orders o
      WHERE o.payment_status IN (:capturedStatuses)
      ${paidFilter.sqlAnd}
      GROUP BY bucket, o.currency
      ORDER BY bucket ASC`,
      {
        replacements: {
          dateFmt,
          capturedStatuses: [...CAPTURED_PAYMENT_STATUSES],
          ...paidFilter.replacements,
        },
        type: QueryTypes.SELECT,
      }
    ),

    sequelize.query(
      `SELECT
        DATE_FORMAT(${REFUNDED_TIMESTAMP_SQL}, :dateFmt) AS bucket,
        o.currency AS currency,
        SUM(COALESCE(o.refund_amount, o.grand_total_amount)) AS refundedAmount
      FROM orders o
      WHERE o.payment_status = :refundedStatus
      ${refundedFilter.sqlAnd}
      GROUP BY bucket, o.currency
      ORDER BY bucket ASC`,
      {
        replacements: {
          dateFmt,
          refundedStatus: PAYMENT_STATUSES.REFUNDED,
          ...refundedFilter.replacements,
        },
        type: QueryTypes.SELECT,
      }
    ),

    sequelize.query(
      `SELECT
        COALESCE(oi.product_id, CONCAT('slug:', oi.product_slug)) AS groupKey,
        MAX(oi.product_id) AS productId,
        MAX(oi.product_name) AS productName,
        MAX(oi.product_slug) AS productSlug,
        MAX(oi.image_url) AS imageUrl,
        SUM(oi.quantity) AS unitsSold,
        COUNT(DISTINCT oi.order_id) AS orderCount,
        SUM(CASE WHEN o.currency = 'INR' THEN oi.line_total ELSE 0 END) AS inrRevenue,
        SUM(CASE WHEN o.currency = 'USD' THEN oi.line_total ELSE 0 END) AS usdRevenue
      FROM order_items oi
      INNER JOIN orders o ON o.id = oi.order_id
      WHERE o.status != :cancelledStatus
        AND o.payment_status IN (:capturedStatuses)
        ${paidFilter.sqlAnd}
      GROUP BY groupKey
      ORDER BY unitsSold DESC, orderCount DESC, productName ASC
      LIMIT :limit`,
      {
        replacements: {
          cancelledStatus: ORDER_STATUSES.CANCELLED,
          capturedStatuses: [...CAPTURED_PAYMENT_STATUSES],
          limit,
          ...paidFilter.replacements,
        },
        type: QueryTypes.SELECT,
      }
    ),

    Order.findAll({
      where: countryWhere,
      attributes: [
        'id',
        'orderNumber',
        'status',
        'country',
        'currency',
        'grandTotalAmount',
        'created_at',
      ],
      include: [
        {
          model: User,
          as: 'user',
          attributes: ['id', 'email', 'fullName'],
          required: false,
          paranoid: false,
        },
      ],
      order: [
        ['created_at', 'DESC'],
        ['id', 'ASC'],
      ],
      limit,
    }),
  ]);

  const statusBreakdown = {};
  for (const statusKey of ALL_ORDER_STATUSES) {
    statusBreakdown[statusKey] = 0;
  }

  let totalOrdersInPeriod = 0;
  for (const row of statusRows) {
    const count = Number(row.count || 0);
    if (Object.prototype.hasOwnProperty.call(statusBreakdown, row.status)) {
      statusBreakdown[row.status] = count;
    }
    totalOrdersInPeriod += count;
  }

  // Lightweight live name/slug/primary-image lookup (fallback to immutable order_items snapshot)
  const productById = new Map();
  const productIds = [...new Set(bestSellerRows.map((r) => r.productId).filter(Boolean))];
  if (productIds.length > 0) {
    const liveProducts = await Product.findAll({
      where: { id: { [Op.in]: productIds } },
      attributes: ['id', 'name', 'slug'],
      include: [
        {
          model: ProductMedia,
          as: 'media',
          where: { mediaType: PRODUCT_MEDIA_TYPES.IMAGE },
          attributes: ['id', 'mediaUrl', 'isPrimary', 'sortOrder'],
          required: false,
        },
      ],
    });

    for (const product of liveProducts) {
      const plain = toPlainRecord(product);
      const media = [...(Array.isArray(plain.media) ? plain.media : [])].sort((a, b) => {
        if (Boolean(a.isPrimary) !== Boolean(b.isPrimary)) return a.isPrimary ? -1 : 1;
        return Number(a.sortOrder || 0) - Number(b.sortOrder || 0);
      });

      productById.set(plain.id, {
        name: plain.name,
        slug: plain.slug,
        primaryImageUrl: media[0]?.mediaUrl ?? null,
      });
    }
  }

  return {
    kpis: {
      totalOrdersInPeriod,
    },
    revenue: buildCurrencyRevenueSummary(capturedRows, refundRows),
    statusBreakdown,
    trends: buildTrendSeries({
      window,
      revenueRows: trendRevenueRows,
      refundRows: trendRefundRows,
    }),
    bestSellingProducts: bestSellerRows.map((row, idx) => {
      const live = row.productId ? productById.get(row.productId) : null;
      return {
        rank: idx + 1,
        productId: row.productId ?? null,
        name: live?.name ?? row.productName,
        slug: live?.slug ?? row.productSlug,
        primaryImageUrl: live?.primaryImageUrl ?? row.imageUrl ?? null,
        unitsSold: Number(row.unitsSold || 0),
        revenue: {
          INR: formatMinorUnits(decimalToMinorUnits(row.inrRevenue)),
          USD: formatMinorUnits(decimalToMinorUnits(row.usdRevenue)),
        },
      };
    }),
    queues: {
      recentOrders: recentOrdersRaw.map(serializeRecentOrder),
    },
  };
}

async function getInventoryDashboardSlice() {
  const productStatusRows = await Product.findAll({
    attributes: ['status', [sequelize.fn('COUNT', sequelize.col('id')), 'count']],
    group: ['status'],
    raw: true,
  });

  const summary = {
    activeProducts: 0,
    draftProducts: 0,
    archivedProducts: 0,
  };

  for (const row of productStatusRows) {
    const count = Number(row.count || 0);
    if (row.status === PRODUCT_STATUSES.ACTIVE) summary.activeProducts = count;
    else if (row.status === PRODUCT_STATUSES.DRAFT) summary.draftProducts = count;
    else if (row.status === PRODUCT_STATUSES.ARCHIVED) summary.archivedProducts = count;
  }

  return { summary };
}

async function getCustomersDashboardSlice() {
  const totalUsers = await User.count();
  return { totalUsers: Number(totalUsers || 0) };
}

export async function getDashboardOverview({
  admin,
  preset = '30d',
  dateFrom,
  dateTo,
  country,
  limit = 5,
} = {}) {
  const window = resolveDateRangeWindow({ preset, dateFrom, dateTo });
  const normalizedCountry = country ? normalizeSupportedCountry(country) : null;

  const access = {
    orders: hasPermission(admin, 'orders:read'),
    products: hasPermission(admin, 'products:read'),
    users: hasPermission(admin, 'users:read'),
  };

  const [ordersSlice, inventorySlice, customersSlice] = await Promise.all([
    access.orders
      ? getOrdersDashboardSlice({ window, country: normalizedCountry, limit })
      : Promise.resolve(null),
    access.products ? getInventoryDashboardSlice() : Promise.resolve(null),
    access.users ? getCustomersDashboardSlice() : Promise.resolve(null),
  ]);

  return {
    period: {
      preset: window.preset,
      dateFrom: window.dateFrom,
      dateTo: window.dateTo,
      country: normalizedCountry,
      granularity: window.granularity,
      timezone: window.timezone,
    },
    access,
    orders: ordersSlice,
    inventory: inventorySlice,
    customers: customersSlice,
  };
}
