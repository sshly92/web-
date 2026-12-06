import { config } from '../src/config.ts';
import { migrateDb, openDb } from '../src/db.ts';

if (!config.databaseUrl) throw new Error('Set DATABASE_URL in server/.env');
const db = openDb(config.databaseUrl);
try {
  await migrateDb(db);
  console.log('PostgreSQL schema is up to date.');
} finally {
  await db.$client.end();
}
