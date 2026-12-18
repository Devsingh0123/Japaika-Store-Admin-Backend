import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  ADMIN_ROLES,
  ADMIN_STATUSES,
} from '../../models/index.js';
import {
  formatMinorUnits,
  formatSignedMinorUnits,
  parseDecimalToMinorUnits,
  decimalToMinorUnits,
} from '../../utils/money.js';
import {
  buildDateRangeFilter,
  resolveDateRangeWindow,
} from '../../utils/common.js';
import {
  hasPermission,
  hasAllPermissions,
  hasAnyPermission,
} from '../../middlewares/auth.middleware.js';
import {
  buildCurrencyRevenueSummary,
  buildTrendSeries,
} from '../../services/dashboard.service.js';

describe('Operational Dashboard shared helpers, RBAC checks & financial analytics unit tests', () => {
  it('formats signed minor units and converts decimal amounts safely without floats', () => {
    assert.equal(formatMinorUnits(0), '0.00');
    assert.equal(formatMinorUnits(12345), '123.45');
    assert.equal(formatSignedMinorUnits(12345), '123.45');
    assert.equal(formatSignedMinorUnits(0), '0.00');
    assert.equal(formatSignedMinorUnits(-50000), '-500.00');
    assert.equal(decimalToMinorUnits('2500.50'), 250050);
    assert.equal(decimalToMinorUnits(null), 0);
    assert.equal(parseDecimalToMinorUnits('99.95', 'amount'), 9995);
  });

  it('resolves dashboard date-range presets, explicit ISO windows, and validates errors', () => {
    const fixedNow = new Date('2026-12-17T10:30:00.000Z');

    const weekWindow = resolveDateRangeWindow({ preset: '7d', now: fixedNow });
    assert.equal(weekWindow.preset, '7d');
    assert.equal(weekWindow.dateFrom, '2026-12-11T00:00:00.000Z');
    assert.equal(weekWindow.dateTo, '2026-12-17T10:30:00.000Z');
    assert.equal(weekWindow.granularity, 'day');

    const monthStartWindow = resolveDateRangeWindow({ preset: 'this_month', now: fixedNow });
    assert.equal(monthStartWindow.dateFrom, '2026-12-01T00:00:00.000Z');

    const allWindow = resolveDateRangeWindow({ preset: 'all', now: fixedNow });
    assert.equal(allWindow.dateFrom, null);
    assert.equal(allWindow.dateTo, null);
    assert.equal(allWindow.granularity, 'month');

    const customShort = resolveDateRangeWindow({
      dateFrom: '2026-11-01',
      dateTo: '2026-11-15',
      now: fixedNow,
    });
    assert.equal(customShort.preset, 'custom');
    assert.equal(customShort.dateFrom, '2026-11-01T00:00:00.000Z');
    assert.equal(customShort.dateTo, '2026-11-15T23:59:59.999Z');
    assert.equal(customShort.granularity, 'day');

    const customLong = resolveDateRangeWindow({
      dateFrom: '2026-01-01',
      dateTo: '2026-12-17',
      now: fixedNow,
    });
    assert.equal(customLong.granularity, 'month');

    assert.throws(
      () => resolveDateRangeWindow({ dateFrom: '2026-12-18', dateTo: '2026-12-10' }),
      { code: 'VALIDATION_ERROR' }
    );
    assert.throws(
      () => buildDateRangeFilter('not-a-date', undefined),
      { code: 'VALIDATION_ERROR' }
    );
  });

  it('evaluates permission helpers consistently across roles and statuses', () => {
    const superAdmin = {
      id: '1',
      role: ADMIN_ROLES.SUPER_ADMIN,
      status: ADMIN_STATUSES.ACTIVE,
      permissions: [],
    };
    const ordersEmployee = {
      id: '2',
      role: ADMIN_ROLES.EMPLOYEE,
      status: ADMIN_STATUSES.ACTIVE,
      permissions: ['orders:read', 'products:read'],
    };
    const suspendedAdmin = {
      id: '3',
      role: ADMIN_ROLES.SUPER_ADMIN,
      status: ADMIN_STATUSES.SUSPENDED,
      permissions: [],
    };

    assert.equal(hasPermission(superAdmin, 'orders:read'), true);
    assert.equal(hasPermission(ordersEmployee, 'orders:read'), true);
    assert.equal(hasPermission(ordersEmployee, 'users:read'), false);
    assert.equal(hasAllPermissions(ordersEmployee, ['orders:read', 'products:read']), true);
    assert.equal(hasAllPermissions(ordersEmployee, ['orders:read', 'users:read']), false);
    assert.equal(hasAnyPermission(ordersEmployee, ['users:read', 'products:read']), true);
    assert.equal(hasPermission(suspendedAdmin, 'orders:read'), false);
  });

  it('aggregates separate INR/USD netRevenue preventing refund double-subtraction and handling partial refunds', () => {
    const capturedRows = [
      { currency: 'INR', grossRevenue: '3000.00' }, // ₹1000 paid + ₹1000 full refund + ₹1000 partial refund
      { currency: 'USD', grossRevenue: '200.00' },
    ];

    const refundRows = [
      { currency: 'INR', refundedAmount: '1250.00' }, // ₹1000 full + ₹250 partial
    ];

    const summary = buildCurrencyRevenueSummary(capturedRows, refundRows);

    assert.deepEqual(summary, {
      INR: { netRevenue: '1750.00' },
      USD: { netRevenue: '200.00' },
    });

    // Cross-period refund exceeding current-period captured payments yields signed negative netRevenue
    const crossPeriodRefundOnly = buildCurrencyRevenueSummary([], [
      { currency: 'USD', refundedAmount: '125.00' },
    ]);
    assert.deepEqual(crossPeriodRefundOnly, {
      INR: { netRevenue: '0.00' },
      USD: { netRevenue: '-125.00' },
    });
  });

  it('zero-fills continuous daily netRevenue trend buckets cleanly without mixing INR and USD', () => {
    const window = resolveDateRangeWindow({
      dateFrom: '2026-12-01',
      dateTo: '2026-12-03',
    });

    const trends = buildTrendSeries({
      window,
      revenueRows: [
        { bucket: '2026-12-01', currency: 'INR', grossRevenue: '1500.00' },
        { bucket: '2026-12-01', currency: 'USD', grossRevenue: '80.00' },
      ],
      refundRows: [
        { bucket: '2026-12-03', currency: 'INR', refundedAmount: '500.00' },
      ],
    });

    assert.deepEqual(trends, [
      { date: '2026-12-01', INR: { netRevenue: '1500.00' }, USD: { netRevenue: '80.00' } },
      { date: '2026-12-02', INR: { netRevenue: '0.00' }, USD: { netRevenue: '0.00' } },
      { date: '2026-12-03', INR: { netRevenue: '-500.00' }, USD: { netRevenue: '0.00' } },
    ]);
  });
});
