import { readdir, readFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import postgres from 'postgres';

const currentDir = fileURLToPath(new URL('.', import.meta.url));
const migrationsDir = resolve(currentDir, '../../../drizzle');

/**
 * Lightweight idempotent SQL migration runner (no drizzle-kit runtime dep required).
 * Safe to execute as a Cloud Run Job or locally via:
 *   DATABASE_URL=postgres://... node dist/platform/db/migrate.js
 */
async function runMigrations(): Promise<void> {
  const databaseUrl = process.env.DATABASE_URL;
  if (!databaseUrl) {
    throw new Error('DATABASE_URL environment variable is required to run migrations');
  }

  const sql = postgres(databaseUrl, { max: 1, connect_timeout: 15 });
  try {
    await sql`
      CREATE TABLE IF NOT EXISTS "_kalrion_migrations" (
        "filename" text PRIMARY KEY,
        "applied_at" timestamptz NOT NULL DEFAULT now()
      )
    `;

    const appliedRows = await sql<{ filename: string }[]>`
      SELECT filename FROM "_kalrion_migrations" ORDER BY filename ASC
    `;
    const applied = new Set(appliedRows.map((r) => r.filename));

    const files = (await readdir(migrationsDir)).filter((f) => f.endsWith('.sql')).sort();
    let appliedCount = 0;

    for (const file of files) {
      if (applied.has(file)) {
        console.log(`[migrate] skip (already applied): ${file}`);
        continue;
      }

      const content = await readFile(join(migrationsDir, file), 'utf8');
      console.log(`[migrate] applying: ${file}`);
      await sql.begin(async (tx) => {
        await tx.unsafe(content);
        await tx.unsafe('INSERT INTO "_kalrion_migrations" (filename) VALUES ($1)', [file]);
      });
      appliedCount += 1;
      console.log(`[migrate] applied: ${file}`);
    }

    console.log(
      `[migrate] done (${appliedCount} new migration(s) applied, ${files.length} total).`
    );
  } finally {
    await sql.end({ timeout: 5 });
  }
}

runMigrations().catch((err) => {
  console.error('[migrate] failed:', err instanceof Error ? err.message : err);
  process.exit(1);
});
