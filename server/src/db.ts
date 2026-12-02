import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const SCHEMA = `
CREATE TABLE IF NOT EXISTS users (
  id            TEXT PRIMARY KEY,
  email         TEXT NOT NULL UNIQUE,
  nickname      TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  role          TEXT NOT NULL DEFAULT 'student' CHECK (role IN ('student', 'coach', 'admin')),
  created_at    TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS sessions (
  id                 TEXT PRIMARY KEY,
  user_id            TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  scene              TEXT NOT NULL CHECK (scene IN ('tech', 'hr', 'defense')),
  position           TEXT NOT NULL,
  difficulty         TEXT NOT NULL CHECK (difficulty IN ('junior', 'middle', 'senior')),
  question_count     INTEGER NOT NULL,
  material           TEXT,
  status             TEXT NOT NULL CHECK (status IN ('in_progress', 'evaluating', 'completed', 'cancelled')),
  current_question   INTEGER NOT NULL DEFAULT 0,
  followups_on_current INTEGER NOT NULL DEFAULT 0,
  created_at         TEXT NOT NULL,
  ended_at           TEXT
);
CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id, created_at DESC);
CREATE UNIQUE INDEX IF NOT EXISTS uq_sessions_one_active ON sessions(user_id) WHERE status = 'in_progress';

CREATE TABLE IF NOT EXISTS turns (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  session_id     TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
  seq            INTEGER NOT NULL,
  role           TEXT NOT NULL CHECK (role IN ('interviewer', 'candidate')),
  kind           TEXT NOT NULL CHECK (kind IN ('question', 'followup', 'closing', 'answer')),
  question_index INTEGER NOT NULL,
  content        TEXT NOT NULL,
  created_at     TEXT NOT NULL,
  UNIQUE (session_id, seq)
);

CREATE TABLE IF NOT EXISTS reports (
  session_id  TEXT PRIMARY KEY REFERENCES sessions(id) ON DELETE CASCADE,
  total_score INTEGER NOT NULL,
  summary     TEXT NOT NULL,
  dimensions  TEXT NOT NULL,
  items       TEXT NOT NULL,
  suggestions TEXT NOT NULL,
  created_at  TEXT NOT NULL
);
`;

export type Db = DatabaseSync;

export function openDb(file: string): Db {
  if (file !== ':memory:') mkdirSync(dirname(file), { recursive: true });
  const db = new DatabaseSync(file);
  db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;');
  db.exec(SCHEMA);
  return db;
}

export function isUniqueViolation(err: unknown): boolean {
  return err instanceof Error && err.message.includes('UNIQUE constraint failed');
}

export const now = () => new Date().toISOString();
