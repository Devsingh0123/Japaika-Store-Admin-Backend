import { Op } from 'sequelize';
import { AppError } from './http.js';

export const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export const DATE_ONLY_REGEX = /^\d{4}-\d{2}-\d{2}$/;
const DAY_MS = 24 * 60 * 60 * 1000;

export function escapeLikeTerm(term) {
  return String(term).replace(/[\\%_]/g, '\\$&');
}

export function parseJsonField(value, fallback = null) {
  if (value === null || value === undefined) return fallback;
  if (typeof value === 'string') {
    try {
      return JSON.parse(value);
    } catch {
      return fallback;
    }
  }
  return value;
}

export function toPlainRecord(instance) {
  if (!instance) return instance;
  return typeof instance.get === 'function' ? instance.get({ plain: true }) : instance;
}

export function toIsoOrNull(value) {
  if (!value) return null;
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

/**
 * Parses an ISO 8601 date string into a valid UTC Date.
 * When `endOfDayIfDateOnly` is true and input is `YYYY-MM-DD`, sets time to `23:59:59.999Z`.
 */
export function parseIsoDateParam(rawValue, fieldName, { endOfDayIfDateOnly = false } = {}) {
  if (rawValue === undefined || rawValue === null || rawValue === '') {
    return null;
  }

  const trimmed = String(rawValue).trim();
  const parsed = new Date(trimmed);
  if (Number.isNaN(parsed.getTime())) {
    throw new AppError(400, 'VALIDATION_ERROR', `${fieldName} must be a valid ISO 8601 date.`, [
      {
        field: fieldName,
        message: fieldName === 'dateFrom' ? 'Invalid start date.' : 'Invalid end date.',
      },
    ]);
  }

  if (endOfDayIfDateOnly && DATE_ONLY_REGEX.test(trimmed)) {
    parsed.setUTCHours(23, 59, 59, 999);
  }

  return parsed;
}

export function buildDateRangeFilter(dateFrom, dateTo, { endOfDayIfDateOnly = false } = {}) {
  const fromDate = parseIsoDateParam(dateFrom, 'dateFrom');
  const toDate = parseIsoDateParam(dateTo, 'dateTo', { endOfDayIfDateOnly });

  if (fromDate && toDate && fromDate > toDate) {
    throw new AppError(400, 'VALIDATION_ERROR', 'dateFrom cannot be later than dateTo.', [
      { field: 'dateFrom', message: 'Start date must be before or equal to end date.' },
    ]);
  }

  if (!fromDate && !toDate) return undefined;
  const range = {};
  if (fromDate) range[Op.gte] = fromDate;
  if (toDate) range[Op.lte] = toDate;
  return range;
}

/**
 * Resolves a dashboard analytics date window from either explicit dateFrom/dateTo or a preset.
 */
export function resolveDateRangeWindow({
  preset = '30d',
  dateFrom,
  dateTo,
  now = new Date(),
} = {}) {
  const hasExplicitRange = Boolean(dateFrom || dateTo);

  if (hasExplicitRange) {
    const fromDate = parseIsoDateParam(dateFrom, 'dateFrom');
    const toDate = parseIsoDateParam(dateTo, 'dateTo', { endOfDayIfDateOnly: true }) || new Date(now);

    if (fromDate && fromDate > toDate) {
      throw new AppError(400, 'VALIDATION_ERROR', 'dateFrom cannot be later than dateTo.', [
        { field: 'dateFrom', message: 'Start date must be before or equal to end date.' },
      ]);
    }

    const spanDays = fromDate ? Math.ceil((toDate.getTime() - fromDate.getTime()) / DAY_MS) : null;
    const granularity = !fromDate || spanDays > 90 ? 'month' : 'day';

    return {
      preset: 'custom',
      startDate: fromDate,
      endDate: toDate,
      dateFrom: fromDate ? fromDate.toISOString() : null,
      dateTo: toDate.toISOString(),
      granularity,
      timezone: 'UTC',
    };
  }

  const endDate = new Date(now);

  if (preset === 'all') {
    return {
      preset: 'all',
      startDate: null,
      endDate: null,
      dateFrom: null,
      dateTo: null,
      granularity: 'month',
      timezone: 'UTC',
    };
  }

  let startDate;
  if (preset === 'this_month') {
    startDate = new Date(Date.UTC(endDate.getUTCFullYear(), endDate.getUTCMonth(), 1, 0, 0, 0, 0));
  } else {
    const daysMap = { '7d': 7, '30d': 30, '90d': 90 };
    const totalDays = daysMap[preset] || 30;
    startDate = new Date(
      Date.UTC(endDate.getUTCFullYear(), endDate.getUTCMonth(), endDate.getUTCDate(), 0, 0, 0, 0) -
        (totalDays - 1) * DAY_MS
    );
  }

  return {
    preset: ['7d', '30d', '90d', 'this_month'].includes(preset) ? preset : '30d',
    startDate,
    endDate,
    dateFrom: startDate.toISOString(),
    dateTo: endDate.toISOString(),
    granularity: 'day',
    timezone: 'UTC',
  };
}
