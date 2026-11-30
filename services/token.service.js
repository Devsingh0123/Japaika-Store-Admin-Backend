import crypto from 'node:crypto';
import jwt from 'jsonwebtoken';
import { AppError } from '../utils/http.js';

export const ACCESS_COOKIE_NAME = 'japaika_admin_access';
export const REFRESH_COOKIE_NAME = 'japaika_admin_refresh';
export const JWT_ISSUER = 'japaika-admin-backend';
export const JWT_AUDIENCE = 'japaika-admin';

export const ACCESS_TOKEN_EXPIRES_IN = '15m';
export const REFRESH_TOKEN_EXPIRES_IN = '7d';
export const ACCESS_MAX_AGE_MS = 15 * 60 * 1000;
export const REFRESH_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;

export function getJwtSecrets(raw = process.env) {
  const accessSecret = (raw.ADMIN_JWT_ACCESS_SECRET || '').trim();
  const refreshSecret = (raw.ADMIN_JWT_REFRESH_SECRET || '').trim();

  if (accessSecret.length < 32 || refreshSecret.length < 32) {
    throw new Error(
      'ADMIN_JWT_ACCESS_SECRET and ADMIN_JWT_REFRESH_SECRET must be explicitly configured in .env with at least 32 characters.'
    );
  }

  if (accessSecret === refreshSecret) {
    throw new Error('ADMIN_JWT_REFRESH_SECRET must differ from ADMIN_JWT_ACCESS_SECRET.');
  }

  return { accessSecret, refreshSecret };
}

export function getCookieDomain(raw = process.env) {
  const domain = (raw.COOKIE_DOMAIN || '').trim();
  if (!domain) {
    return undefined;
  }

  if (/\s|:\/\//.test(domain)) {
    throw new Error('COOKIE_DOMAIN must be a hostname or domain without protocol or whitespace.');
  }

  return domain;
}

export function getRefreshMaxAgeMs() {
  return REFRESH_MAX_AGE_MS;
}

export function hashToken(rawToken) {
  return crypto.createHash('sha256').update(String(rawToken)).digest('hex');
}

export function signAccessToken(admin) {
  const { accessSecret } = getJwtSecrets();
  return jwt.sign(
    {
      sub: admin.id,
      email: admin.email,
      role: admin.role,
      subType: 'admin',
      tokenType: 'access',
    },
    accessSecret,
    {
      algorithm: 'HS256',
      issuer: JWT_ISSUER,
      audience: JWT_AUDIENCE,
      expiresIn: ACCESS_TOKEN_EXPIRES_IN,
    }
  );
}

export function signRefreshToken({ adminId, tokenId, familyId }) {
  const { refreshSecret } = getJwtSecrets();
  return jwt.sign(
    {
      sub: adminId,
      jti: tokenId,
      familyId,
      subType: 'admin',
      tokenType: 'refresh',
    },
    refreshSecret,
    {
      algorithm: 'HS256',
      issuer: JWT_ISSUER,
      audience: JWT_AUDIENCE,
      expiresIn: REFRESH_TOKEN_EXPIRES_IN,
    }
  );
}

function verifyJwt(token, { secret, tokenType, errorCode, errorMessage }) {
  try {
    const payload = jwt.verify(token, secret, {
      algorithms: ['HS256'],
      issuer: JWT_ISSUER,
      audience: JWT_AUDIENCE,
    });

    if (
      typeof payload !== 'object' ||
      payload.subType !== 'admin' ||
      payload.tokenType !== tokenType ||
      !payload.sub
    ) {
      throw new AppError(401, errorCode, errorMessage);
    }

    if (tokenType === 'refresh' && (!payload.jti || !payload.familyId)) {
      throw new AppError(401, errorCode, errorMessage);
    }

    return payload;
  } catch (err) {
    if (err instanceof AppError) throw err;
    throw new AppError(401, errorCode, errorMessage);
  }
}

export function verifyAccessToken(token) {
  const { accessSecret } = getJwtSecrets();
  return verifyJwt(token, {
    secret: accessSecret,
    tokenType: 'access',
    errorCode: 'UNAUTHORIZED',
    errorMessage: 'Authentication token is invalid or expired.',
  });
}

export function verifyRefreshToken(token) {
  const { refreshSecret } = getJwtSecrets();
  return verifyJwt(token, {
    secret: refreshSecret,
    tokenType: 'refresh',
    errorCode: 'INVALID_REFRESH_TOKEN',
    errorMessage: 'Refresh token is invalid or expired.',
  });
}

export function cookieBaseOptions(raw = process.env) {
  const domain = getCookieDomain(raw);
  return {
    httpOnly: true,
    secure: raw.NODE_ENV === 'production',
    sameSite: 'lax',
    ...(domain ? { domain } : {}),
  };
}

export function setAuthCookies(res, { accessToken, refreshToken }) {
  const base = cookieBaseOptions();
  res.cookie(ACCESS_COOKIE_NAME, accessToken, {
    ...base,
    path: '/',
    maxAge: ACCESS_MAX_AGE_MS,
  });
  res.cookie(REFRESH_COOKIE_NAME, refreshToken, {
    ...base,
    path: '/api/v1/auth',
    maxAge: REFRESH_MAX_AGE_MS,
  });
}

export function clearAuthCookies(res) {
  const base = cookieBaseOptions();
  res.clearCookie(ACCESS_COOKIE_NAME, { ...base, path: '/' });
  res.clearCookie(REFRESH_COOKIE_NAME, { ...base, path: '/api/v1/auth' });
}
