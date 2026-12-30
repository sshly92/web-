import { DatabaseSync } from 'node:sqlite';
import { pathToFileURL } from 'node:url';
import { sql } from 'drizzle-orm';
import { config } from '../src/config.ts';
import { first, openDb, type Db } from '../src/db.ts';
import { DEFAULT_SESSION_TIMEOUT_MINUTES } from '../src/domain.ts';
import { sessionDeadline } from '../src/interview/state.ts';

const tables = [
  { source: 'users' },
  { source: 'materials', json: ['skills'] },
  { source: 'banks' },
  { source: 'questions', json: ['key_points'] },
  { source: 'camps' },
  { source: 'camp_members' },
  { source: 'assignments' },
  { source: 'sessions', target: 'interview_sessions', json: ['question_plan'] },
  { source: 'turns', identity: true },
  { source: 'reports', json: ['dimensions', 'items', 'suggestions'] },
  { source: 'ai_usage' },
  { source: 'audit_logs', identity: true },
  { source: 'platform_settings' },
] as const;

/** Copy a consistent legacy snapshot without changing the SQLite file. */
export async function importLegacySqlite(sourcePath: string, db: Db) {
  const legacy = new DatabaseSync(sourcePath, { readOnly: true });
  try {
    legacy.exec('PRAGMA query_only = ON; PRAGMA busy_timeout = 3000; BEGIN');
    const sourceTables = new Set(legacy.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all().map((row) => row.name));
    if (!['users', 'sessions', 'turns', 'reports'].every((table) => sourceTables.has(table))) {
      throw new Error('The source is not a MockMate SQLite database');
    }
    const targetTables = tables.map((mapping) => 'target' in mapping ? mapping.target : mapping.source);
    return await db.transaction(async (tx) => {
      await tx.execute(sql`LOCK TABLE ${sql.join(targetTables.map((table) => sql.identifier(table)), sql`, `)}
        IN SHARE ROW EXCLUSIVE MODE`);
      for (const table of targetTables) {
        // A freshly migrated database already contains the built-in question banks.
        const userData = table === 'banks' ? sql`WHERE owner_id IS NOT NULL`
          : table === 'questions' ? sql`WHERE bank_id IN (SELECT id FROM banks WHERE owner_id IS NOT NULL)` : sql``;
        if (await first(tx, sql`SELECT 1 FROM ${sql.identifier(table)} ${userData} LIMIT 1`)) {
          throw new Error(`PostgreSQL table ${table} already contains data. Use an empty, migrated database to import.`);
        }
      }

      const counts: Record<string, number> = {};
      const importedBanks = new Set<string>();
      for (const mapping of tables) {
        const target = 'target' in mapping ? mapping.target : mapping.source;
        counts[target] = 0;
        if (!sourceTables.has(mapping.source)) continue;
        // Source table identifiers come from the fixed mapping above.
        const statement = legacy.prepare(`SELECT * FROM "${mapping.source}"`);
        const columnNames = statement.columns().map(({ name }) => name);
        if (mapping.source === 'sessions') columnNames.push('deadline_at');
        const columns = sql.join(columnNames.map((name) => sql.identifier(name)), sql`, `);
        const destination = sql.identifier(target);
        let batch: Record<string, unknown>[] = [];
        const flush = async () => {
          if (batch.length === 0) return;
          await tx.execute(sql`INSERT INTO ${destination} (${columns}) SELECT ${columns}
            FROM jsonb_populate_recordset(NULL::${destination}, ${JSON.stringify(batch)}::jsonb)`);
          counts[target] += batch.length;
          batch = [];
        };
        for (const row of statement.iterate()) {
          if (mapping.source === 'banks') {
            if (!row.owner_id) throw new Error('Legacy banks must have an owner');
            importedBanks.add(String(row.id));
          }
          if (mapping.source === 'questions' && !importedBanks.has(String(row.bank_id))) {
            throw new Error('Legacy questions must belong to a bank in the same import');
          }
          if (mapping.source === 'sessions') row.deadline_at = sessionDeadline(row.created_at as string, DEFAULT_SESSION_TIMEOUT_MINUTES);
          if ('json' in mapping) {
            for (const column of mapping.json) {
              if (typeof row[column] === 'string') row[column] = JSON.parse(row[column] as string);
            }
          }
          batch.push(row);
          if (batch.length === 250) await flush();
        }
        await flush();

        if ('identity' in mapping) {
          const floor = (await first<{ max: number }>(tx, sql`SELECT COALESCE(MAX(id), 0) AS max FROM ${destination}`))!.max;
          const sequence = sourceTables.has('sqlite_sequence')
            ? Number(legacy.prepare('SELECT seq FROM sqlite_sequence WHERE name = ?').get(mapping.source)?.seq ?? 0)
            : 0;
          const nextId = Math.max(floor, sequence) + 1;
          if (!Number.isSafeInteger(nextId) || nextId < 1 || nextId > 2_147_483_647) {
            throw new Error(`Invalid identity sequence for ${target}`);
          }
          await tx.execute(sql`ALTER TABLE ${destination} ALTER COLUMN id RESTART WITH ${sql.raw(String(nextId))}`);
        }
      }
      return counts;
    });
  } finally {
    legacy.close();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (!config.databaseUrl) throw new Error('Set DATABASE_URL in server/.env');
  const db = openDb(config.databaseUrl);
  try {
    const counts = await importLegacySqlite(process.argv[2] ?? 'data/mockmate.db', db);
    console.log('SQLite data imported into PostgreSQL.');
    console.table(counts);
  } finally {
    await db.$client.end();
  }
}
