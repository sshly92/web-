import type { Db } from './db.ts';
import type { Report, Session, Turn } from './domain.ts';

type Row = Record<string, unknown>;

export const toUser = (r: Row) => ({
  id: r.id as string,
  email: r.email as string,
  nickname: r.nickname as string,
  role: r.role as 'student' | 'coach' | 'admin',
  createdAt: r.created_at as string,
});

export const toSession = (r: Row): Session => ({
  id: r.id as string,
  userId: r.user_id as string,
  scene: r.scene as Session['scene'],
  position: r.position as string,
  difficulty: r.difficulty as Session['difficulty'],
  questionCount: r.question_count as number,
  material: (r.material as string | null) ?? null,
  status: r.status as Session['status'],
  currentQuestion: r.current_question as number,
  followupsOnCurrent: r.followups_on_current as number,
  createdAt: r.created_at as string,
  endedAt: (r.ended_at as string | null) ?? null,
});

export const toTurn = (r: Row): Turn => ({
  seq: r.seq as number,
  role: r.role as Turn['role'],
  kind: r.kind as Turn['kind'],
  questionIndex: r.question_index as number,
  content: r.content as string,
  createdAt: r.created_at as string,
});

export const toReport = (r: Row): Report => ({
  sessionId: r.session_id as string,
  totalScore: r.total_score as number,
  summary: r.summary as string,
  dimensions: JSON.parse(r.dimensions as string),
  items: JSON.parse(r.items as string),
  suggestions: JSON.parse(r.suggestions as string),
  createdAt: r.created_at as string,
});

export function createRepo(db: Db) {
  return {
    findUserByEmail: (email: string) => db.prepare('SELECT * FROM users WHERE email = ?').get(email) as Row | undefined,
    findUserById: (id: string) => db.prepare('SELECT * FROM users WHERE id = ?').get(id) as Row | undefined,
    insertUser: (u: { id: string; email: string; nickname: string; passwordHash: string; createdAt: string }) =>
      db
        .prepare('INSERT INTO users (id, email, nickname, password_hash, created_at) VALUES (?, ?, ?, ?, ?)')
        .run(u.id, u.email, u.nickname, u.passwordHash, u.createdAt),

    getSession: (id: string) => {
      const r = db.prepare('SELECT * FROM sessions WHERE id = ?').get(id) as Row | undefined;
      return r && toSession(r);
    },
    insertSession: (s: Session) =>
      db
        .prepare(
          `INSERT INTO sessions (id, user_id, scene, position, difficulty, question_count, material, status, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(s.id, s.userId, s.scene, s.position, s.difficulty, s.questionCount, s.material, s.status, s.createdAt),
    updateSessionProgress: (id: string, p: { currentQuestion: number; followupsOnCurrent: number }) =>
      db
        .prepare('UPDATE sessions SET current_question = ?, followups_on_current = ? WHERE id = ?')
        .run(p.currentQuestion, p.followupsOnCurrent, id),
    setSessionStatus: (id: string, status: Session['status'], endedAt: string | null = null) =>
      db.prepare('UPDATE sessions SET status = ?, ended_at = COALESCE(?, ended_at) WHERE id = ?').run(status, endedAt, id),
    listSessions: (userId: string, status: string | undefined, limit: number, offset: number) => {
      const where = status ? 'WHERE s.user_id = ? AND s.status = ?' : 'WHERE s.user_id = ?';
      const args = status ? [userId, status] : [userId];
      const rows = db
        .prepare(
          `SELECT s.*, r.total_score FROM sessions s LEFT JOIN reports r ON r.session_id = s.id
           ${where} ORDER BY s.created_at DESC LIMIT ? OFFSET ?`,
        )
        .all(...args, limit, offset) as Row[];
      const { total } = db.prepare(`SELECT COUNT(*) AS total FROM sessions s ${where}`).get(...args) as { total: number };
      return { rows, total };
    },

    listTurns: (sessionId: string) =>
      (db.prepare('SELECT * FROM turns WHERE session_id = ? ORDER BY seq').all(sessionId) as Row[]).map(toTurn),
    insertTurn: (sessionId: string, t: Turn) =>
      db
        .prepare(
          'INSERT INTO turns (session_id, seq, role, kind, question_index, content, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
        )
        .run(sessionId, t.seq, t.role, t.kind, t.questionIndex, t.content, t.createdAt),

    getReport: (sessionId: string) => {
      const r = db.prepare('SELECT * FROM reports WHERE session_id = ?').get(sessionId) as Row | undefined;
      return r && toReport(r);
    },
    insertReport: (r: Report) =>
      db
        .prepare(
          `INSERT INTO reports (session_id, total_score, summary, dimensions, items, suggestions, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          r.sessionId,
          r.totalScore,
          r.summary,
          JSON.stringify(r.dimensions),
          JSON.stringify(r.items),
          JSON.stringify(r.suggestions),
          r.createdAt,
        ),
    completedReports: (userId: string) =>
      (
        db
          .prepare(
            `SELECT r.*, s.position, s.scene FROM reports r JOIN sessions s ON s.id = r.session_id
             WHERE s.user_id = ? ORDER BY r.created_at`,
          )
          .all(userId) as Row[]
      ).map((r) => ({ ...toReport(r), position: r.position as string, scene: r.scene as string })),

    transaction<T>(fn: () => T): T {
      db.exec('BEGIN');
      try {
        const result = fn();
        db.exec('COMMIT');
        return result;
      } catch (err) {
        db.exec('ROLLBACK');
        throw err;
      }
    },
  };
}

export type Repo = ReturnType<typeof createRepo>;
