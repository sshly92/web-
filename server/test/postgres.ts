import { after } from 'node:test';
import pg from 'pg';
import { migrateDb, openDb, type Db } from '../src/db.ts';

const fixtures: { name: string; db: Db }[] = [];
let controller: pg.Pool | undefined;

/** Each test app owns an empty database with the same migrations as production. */
export async function testDatabase() {
  const testUrl = process.env.TEST_DATABASE_URL;
  if (!testUrl) throw new Error('Set TEST_DATABASE_URL to a PostgreSQL database for tests (role requires CREATEDB)');
  controller ??= new pg.Pool({ connectionString: testUrl, max: 2 });
  const name = `mockmate_test_${crypto.randomUUID().replaceAll('-', '')}`;
  const url = new URL(testUrl);
  url.pathname = `/${name}`;
  const db = openDb(url.toString());
  await controller.query(`CREATE DATABASE "${name}"`);
  fixtures.push({ name, db });
  await migrateDb(db);
  return { db, url: url.toString() };
}

after(async () => {
  if (!controller) return;
  try {
    for (const { name, db } of fixtures) {
      await db.$client.end();
      await controller.query(`DROP DATABASE "${name}"`);
    }
  } finally {
    await controller.end();
  }
});
