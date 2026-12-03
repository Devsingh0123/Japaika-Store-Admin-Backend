import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { sequelize } from './models/index.js';
import { getDatabaseConfig } from './config/database.js';
import { getJwtSecrets, getCookieDomain } from './services/token.service.js';
import app, { getCorsOrigin, getTrustProxy } from './app.js';

const ALLOWED_NODE_ENVS = new Set(['development', 'production', 'test']);

export function getServerConfig(raw = process.env) {
  const nodeEnv = (raw.NODE_ENV || 'development').trim();
  if (!ALLOWED_NODE_ENVS.has(nodeEnv)) {
    throw new Error('NODE_ENV must be one of: development, production, test.');
  }

  const portRaw = String(raw.PORT ?? '').trim();
  const port = /^\d+$/.test(portRaw) ? Number(portRaw) : NaN;
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error('PORT must be explicitly configured in .env as a valid port (1-65535).');
  }

  return { nodeEnv, port };
}

let server;

async function startServer() {
  try {
    const { nodeEnv, port } = getServerConfig();
    const { host: dbHost, port: dbPort, name: dbName } = getDatabaseConfig();
    getJwtSecrets();
    getCookieDomain();
    getCorsOrigin();
    getTrustProxy();

    await sequelize.authenticate();
    console.info(`MySQL connected (${dbHost}:${dbPort}/${dbName})`);

    server = app.listen(port, () => {
      console.info(`admin-backend listening on port ${port} (${nodeEnv})`);
    });
  } catch (err) {
    console.error('Failed to start admin-backend:', err);
    process.exit(1);
  }
}

async function shutdown(signal) {
  console.info(`Received ${signal}. Shutting down admin-backend...`);
  try {
    if (server) {
      await new Promise((resolve) => server.close(resolve));
    }
    await sequelize.close();
    process.exit(0);
  } catch (err) {
    console.error('Error during shutdown:', err);
    process.exit(1);
  }
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));

if (process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url) { 
  startServer();
}
