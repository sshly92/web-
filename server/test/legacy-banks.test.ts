import assert from 'node:assert/strict';
import { mkdtemp, rm, rmdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { it } from 'node:test';
import { importLegacySqlite } from '../scripts/import-sqlite.ts';
import { migrateDb } from '../src/db.ts';
import { testDatabase } from './postgres.ts';

it('allows legacy data alongside official banks but never attaches imported questions to them', async () => {
  const { db } = await testDatabase();
  const directory = await mkdtemp(join(tmpdir(), 'mockmate-import-'));
  const file = join(directory, 'legacy.db');
  try {
    const legacy = new DatabaseSync(file);
    try {
      legacy.exec(`
        CREATE TABLE users(id, email, nickname, password_hash, created_at);
        CREATE TABLE sessions(id);
        CREATE TABLE turns(id);
        CREATE TABLE reports(id);
        CREATE TABLE banks(id, owner_id, name, scene, created_at, updated_at);
        CREATE TABLE questions(id, bank_id, content, key_points, difficulty, created_at);
        INSERT INTO users VALUES ('u', 'legacy@example.com', '测试', 'unused', '2020-01-01');
        INSERT INTO banks VALUES ('b', 'u', '旧库', 'tech', '2020-01-01', '2020-01-01');
        INSERT INTO questions VALUES ('q', 'official-01-frontend', '请介绍项目。', '[]', 'junior', '2020-01-01');
      `);
      await assert.rejects(importLegacySqlite(file, db), /same import/);
      legacy.exec("UPDATE questions SET bank_id = 'b'");
    } finally {
      legacy.close();
    }
    const counts = await importLegacySqlite(file, db);
    assert.equal(counts.banks, 1);
    assert.equal(counts.questions, 1);
    await migrateDb(db);
    const result = await db.$client.query('SELECT count(*)::int AS total FROM questions');
    assert.equal(result.rows[0].total, 401);
    await assert.rejects(importLegacySqlite(file, db), /already contains data/);
  } finally {
    await rm(file, { force: true });
    await rmdir(directory);
  }
});
