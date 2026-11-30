import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { getDatabaseConfig } from '../../config/database.js';
import { getCorsOrigin, getTrustProxy } from '../../app.js';
import { getServerConfig } from '../../server.js';

describe('Environment configuration validation', () => {
  it('validates database configuration without hardcoded fallbacks', () => {
    assert.throws(() => getDatabaseConfig({}), /Invalid database configuration in \.env/);

    assert.deepEqual(
      getDatabaseConfig({
        NODE_ENV: 'development',
        DB_HOST: '127.0.0.1',
        DB_PORT: '3306',
        DB_NAME: 'japaika_ecommerce',
        DB_USER: 'root',
        DB_PASSWORD: '',
      }),
      {
        host: '127.0.0.1',
        port: 3306,
        name: 'japaika_ecommerce',
        user: 'root',
        password: '',
      }
    );

    assert.throws(
      () =>
        getDatabaseConfig({
          NODE_ENV: 'production',
          DB_HOST: 'db.internal',
          DB_PORT: '3306',
          DB_NAME: 'japaika_ecommerce',
          DB_USER: 'app_user',
          DB_PASSWORD: '',
        }),
      /DB_PASSWORD is required in production/
    );

    assert.throws(
      () =>
        getDatabaseConfig({
          DB_HOST: '127.0.0.1',
          DB_PORT: 'not_a_port',
          DB_NAME: 'japaika_ecommerce',
          DB_USER: 'root',
        }),
      /DB_PORT must be a valid port/
    );
  });

  it('validates ADMIN_FRONTEND_URL CORS origin and optional TRUST_PROXY', () => {
    assert.throws(() => getCorsOrigin({}), /ADMIN_FRONTEND_URL must be explicitly configured/);
    assert.throws(
      () => getCorsOrigin({ ADMIN_FRONTEND_URL: 'ftp://admin.japaika.com' }),
      /valid http:\/\/ or https:\/\/ origin/
    );
    assert.throws(
      () => getCorsOrigin({ ADMIN_FRONTEND_URL: 'https://admin.japaika.com/dashboard' }),
      /without path, query, or hash/
    );
    assert.equal(
      getCorsOrigin({ ADMIN_FRONTEND_URL: 'http://localhost:3001/' }),
      'http://localhost:3001'
    );

    assert.equal(getTrustProxy({ NODE_ENV: 'development' }), 0);
    assert.equal(getTrustProxy({ NODE_ENV: 'production' }), 1);
    assert.equal(getTrustProxy({ NODE_ENV: 'development', TRUST_PROXY: '2' }), 2);
    assert.throws(
      () => getTrustProxy({ TRUST_PROXY: '-1' }),
      /TRUST_PROXY must be a non-negative integer/
    );
  });

  it('validates PORT and NODE_ENV in server startup config', () => {
    assert.throws(() => getServerConfig({}), /PORT must be explicitly configured/);
    assert.throws(() => getServerConfig({ PORT: '70000' }), /PORT must be explicitly configured/);
    assert.throws(
      () => getServerConfig({ PORT: '5001', NODE_ENV: 'staging' }),
      /NODE_ENV must be one of/
    );
    assert.deepEqual(getServerConfig({ PORT: '5001', NODE_ENV: 'production' }), {
      nodeEnv: 'production',
      port: 5001,
    });
  });
});
