import { drizzle, type PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import postgres, { type Sql } from 'postgres';
import * as schema from './schema.js';

export type KalrionDb = PostgresJsDatabase<typeof schema>;

export interface DatabaseHandle {
  db: KalrionDb;
  sql: Sql;
  ping: () => Promise<{ status: 'ok' | 'error'; latencyMs: number; message?: string }>;
  close: () => Promise<void>;
}

/**
 * Creates a pooled PostgreSQL client compatible with Neon, Supabase, Cloud SQL, and local Postgres.
 */
export function createDatabase(databaseUrl: string): DatabaseHandle {
  const sql = postgres(databaseUrl, {
    max: 10,
    idle_timeout: 20,
    connect_timeout: 10
  });
  const db = drizzle(sql, { schema });

  return {
    db,
    sql,
    async ping() {
      const start = performance.now();
      try {
        await sql`SELECT 1`;
        return { status: 'ok', latencyMs: Math.round(performance.now() - start) };
      } catch (err) {
        return {
          status: 'error',
          latencyMs: Math.round(performance.now() - start),
          message: err instanceof Error ? err.message : 'Database ping failed'
        };
      }
    },
    async close() {
      await sql.end({ timeout: 5 });
    }
  };
}
