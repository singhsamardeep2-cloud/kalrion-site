import { buildApp } from './app.js';
import { PostgresAuthRepository } from './modules/auth/postgres-repository.js';
import { PostgresLeadsRepository } from './modules/leads/postgres-repository.js';
import { loadConfig } from './platform/config.js';
import { createDatabase, type DatabaseHandle } from './platform/db/client.js';
import type { ReadinessCheck } from './platform/readiness.js';

async function main(): Promise<void> {
  const config = loadConfig();

  let dbHandle: DatabaseHandle | undefined;
  const readinessChecks: Record<string, ReadinessCheck> = {};

  if (config.DATABASE_URL) {
    dbHandle = createDatabase(config.DATABASE_URL);
    readinessChecks.database = () => dbHandle!.ping();
  }

  const app = await buildApp({
    config,
    readinessChecks,
    authRepository: dbHandle ? new PostgresAuthRepository(dbHandle.db) : undefined,
    leadsRepository: dbHandle ? new PostgresLeadsRepository(dbHandle.db) : undefined
  });

  if (!dbHandle) {
    app.log.warn(
      'DATABASE_URL not set — running with in-memory repositories (allowed only in development/test)'
    );
  }

  let shuttingDown = false;
  const shutdown = async (signal: string) => {
    if (shuttingDown) return;
    shuttingDown = true;
    app.log.info({ signal }, 'Graceful shutdown initiated');
    try {
      await app.close();
      if (dbHandle) {
        await dbHandle.close();
      }
      app.log.info('Server and database connections closed cleanly');
      process.exit(0);
    } catch (err) {
      app.log.error({ err }, 'Error during graceful shutdown');
      process.exit(1);
    }
  };

  process.on('SIGTERM', () => void shutdown('SIGTERM'));
  process.on('SIGINT', () => void shutdown('SIGINT'));

  try {
    await app.listen({ host: config.HOST, port: config.PORT });
    app.log.info({ host: config.HOST, port: config.PORT }, 'Kalrion API listening');
  } catch (err) {
    app.log.fatal({ err }, 'Failed to start Kalrion API');
    process.exit(1);
  }
}

void main();
