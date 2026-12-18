import { AppError } from './http.js';

export const MAX_MONEY_MINOR = 9999999999; // 99,999,999.99 (DECIMAL(10, 2))

const DECIMAL_INPUT_REGEX = /^\d+(?:\.\d{1,2})?$/;

/**
 * Formats an integer minor-unit amount (non-negative) into a fixed 2-decimal string.
 */
export function formatMinorUnits(minor) {
  const num = Number(minor);
  if (!Number.isSafeInteger(num) || num < 0) {
    throw new AppError(500, 'INTERNAL_SERVER_ERROR', 'Invalid minor currency amount.');
  }
  const whole = Math.floor(num / 100);
  const frac = String(num % 100).padStart(2, '0');
  return `${whole}.${frac}`;
}

/**
 * Formats a signed integer minor-unit amount (supports negative net balances cleanly).
 */
export function formatSignedMinorUnits(minor) {
  const num = Number(minor);
  if (!Number.isSafeInteger(num)) {
    throw new AppError(500, 'INTERNAL_SERVER_ERROR', 'Invalid minor currency amount.');
  }
  if (num < 0) {
    return `-${formatMinorUnits(Math.abs(num))}`;
  }
  return formatMinorUnits(num);
}

/**
 * Strictly parses a non-negative monetary input (up to 2 decimal places) into integer minor units.
 */
export function parseDecimalToMinorUnits(
  value,
  fieldName,
  { minMinor = 0, maxMinor = MAX_MONEY_MINOR } = {}
) {
  if (typeof value !== 'number' && typeof value !== 'string') {
    throw new AppError(400, 'VALIDATION_ERROR', `${fieldName} must be a valid decimal number.`, [
      { field: fieldName, message: 'Invalid numeric value.' },
    ]);
  }

  if (typeof value === 'number' && !Number.isFinite(value)) {
    throw new AppError(400, 'VALIDATION_ERROR', `${fieldName} must be a finite number.`, [
      { field: fieldName, message: 'Value must be finite.' },
    ]);
  }

  const str = String(value).trim();
  if (!DECIMAL_INPUT_REGEX.test(str)) {
    throw new AppError(
      400,
      'VALIDATION_ERROR',
      `${fieldName} must be a non-negative number with at most 2 decimal places.`,
      [{ field: fieldName, message: 'Use up to 2 decimal places.' }]
    );
  }

  const [wholeStr, fracStr = ''] = str.split('.');
  const minor = Number(wholeStr) * 100 + Number(fracStr.padEnd(2, '0'));

  if (!Number.isSafeInteger(minor) || minor < minMinor || minor > maxMinor) {
    throw new AppError(
      400,
      'VALIDATION_ERROR',
      `${fieldName} must be between ${formatMinorUnits(minMinor)} and ${formatMinorUnits(maxMinor)}.`,
      [{ field: fieldName, message: 'Value out of allowed range.' }]
    );
  }

  return minor;
}

/**
 * Safely coerces DB DECIMAL column strings/numbers into integer minor units (returns 0 on null/invalid).
 */
export function decimalToMinorUnits(value) {
  if (value === null || value === undefined || value === '') return 0;
  const num = Number(value);
  if (!Number.isFinite(num) || num < 0) return 0;
  return Math.round(num * 100);
}
