import { fileURLToPath } from 'node:url';
import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import type { SQL } from 'drizzle-orm';
import pg from 'pg';
import * as schema from './db-schema.ts';
import { seedOfficialBanks } from './official/seed.ts';

const migrationsFolder = fileURLToPath(new URL('../drizzle/', import.meta.url));

export function openDb(connectionString: string) {
  const pool = new pg.Pool({ connectionString, options: '-c search_path=public', max: 10, connectionTimeoutMillis: 5_000 });
  return drizzle(pool, { schema });
}

export type Db = ReturnType<typeof openDb>;
export type QueryDb = Pick<Db, 'execute'>;

export async function migrateDb(db: Db) {
  const client = await db.$client.connect();
  const lockName = 'mockmate:migrate';
  try {
    await client.query('SELECT pg_advisory_lock(hashtextextended($1, 0))', [lockName]);
    const connection = drizzle(client);
    await migrate(connection, {
      migrationsFolder,
      migrationsSchema: 'drizzle',
    });
    await seedOfficialBanks(connection);
  } finally {
    // A dedicated session owns this lock and runs the entire migration.
    try {
      await client.query('SELECT pg_advisory_unlock(hashtextextended($1, 0))', [lockName]);
      client.release();
    } catch {
      client.release(true);
    }
  }
}

export async function all<T extends Record<string, unknown>>(db: QueryDb, query: SQL) {
  return (await db.execute(query)).rows as T[];
}

export async function first<T extends Record<string, unknown>>(db: QueryDb, query: SQL): Promise<T | undefined> {
  return (await all<T>(db, query))[0];
}

export function isUniqueViolation(error: unknown, constraint: string) {
  let cause = error;
  while (cause instanceof Error) {
    if ('code' in cause && cause.code === '23505' && 'constraint' in cause && cause.constraint === constraint) return true;
    cause = cause.cause;
  }
  return false;
}

export const now = () => new Date().toISOString();
export const asIso = (value: unknown) => new Date(value as string | Date).toISOString();

/** 本地日期（YYYY-MM-DD），用于按天统计 AI 用量 */
export const today = (at = new Date()) => at.toLocaleDateString('sv-SE');

export function nextDailyReset(at: Date) {
  const midnight = new Date(at);
  midnight.setHours(24, 0, 0, 0);
  return midnight;
}
