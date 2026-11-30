import dotenv from 'dotenv';
import { Sequelize } from 'sequelize';

dotenv.config({ quiet: true });

export function getDatabaseConfig(raw = process.env) {
  const isProd = raw.NODE_ENV === 'production';
  const host = (raw.DB_HOST || '').trim();
  const name = (raw.DB_NAME || '').trim();
  const user = (raw.DB_USER || '').trim();
  const password = raw.DB_PASSWORD ?? '';
  const portRaw = String(raw.DB_PORT ?? '').trim();
  const port = /^\d+$/.test(portRaw) ? Number(portRaw) : NaN;

  const errors = [];
  if (!host) errors.push('DB_HOST is required');
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    errors.push('DB_PORT must be a valid port (1-65535)');
  }
  if (!name) errors.push('DB_NAME is required');
  if (!user) errors.push('DB_USER is required');
  if (isProd && !String(password).trim()) {
    errors.push('DB_PASSWORD is required in production');
  }

  if (errors.length > 0) {
    throw new Error(`Invalid database configuration in .env: ${errors.join('; ')}.`);
  }

  return { host, port, name, user, password };
}

const dbConfig = getDatabaseConfig();

const sequelize = new Sequelize(dbConfig.name, dbConfig.user, dbConfig.password, {
  host: dbConfig.host,
  port: dbConfig.port,
  dialect: 'mysql',
  timezone: '+00:00',
  logging: false,
  pool: {
    max: 10,
    min: 0,
    acquire: 30000,
    idle: 10000,
  },
  define: {
    underscored: true,
    charset: 'utf8mb4',
    collate: 'utf8mb4_unicode_ci',
  },
});

export default sequelize;
