import { eq, sql } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { all, asIso, first, now, type Db } from '../db.ts';
import { reviewNotes } from '../db-schema.ts';
import type { Difficulty, Report, ReviewNoteStatus, Scene } from '../domain.ts';
import { errors } from '../errors.ts';
import { idParams, reviewNoteCreateBody, reviewNotePatchBody, reviewNotesListQuery } from '../schemas.ts';

type HydratedRow = {
  id: string;
  user_id: string;
  session_id: string;
  question_turn_id: number;
  question_index: number;
  note: string;
  status: ReviewNoteStatus;
  created_at: string;
  updated_at: string;
  scene: Scene;
  position: string;
  difficulty: Difficulty;
  session_created_at: string;
  question_content: string;
  report_items: Report['items'];
};

type TurnSnippet = {
  session_id: string;
  question_index: number;
  kind: string;
  content: string;
};

const baseSelect = sql`SELECT
  n.id, n.user_id, n.session_id, n.question_turn_id, n.question_index, n.note, n.status, n.created_at, n.updated_at,
  s.scene, s.position, s.difficulty, s.created_at AS session_created_at,
  t.content AS question_content,
  r.items AS report_items
  FROM review_notes n
  JOIN interview_sessions s ON s.id = n.session_id
  JOIN turns t ON t.id = n.question_turn_id
  JOIN reports r ON r.session_id = n.session_id`;

type ReplaySummary = {
  source_note_id: string;
  replay_count: number;
  latest_session_id: string | null;
  latest_score: number | null;
};

async function hydrateNotes(db: Db, rows: HydratedRow[]) {
  if (!rows.length) return [];
  const sessionIds = [...new Set(rows.map((r) => r.session_id))];
  const noteIds = rows.map((r) => r.id);
  const sessionList = sql.join(sessionIds.map((id) => sql`${id}`), sql`, `);
  const noteList = sql.join(noteIds.map((id) => sql`${id}`), sql`, `);
  const [turnRows, replayRows] = await Promise.all([
    all<TurnSnippet>(
      db,
      sql`SELECT session_id, question_index, kind, content FROM turns
        WHERE session_id IN (${sessionList}) AND kind IN ('answer', 'followup')
        ORDER BY seq`,
    ),
    all<ReplaySummary>(
      db,
      sql`SELECT
        s.source_note_id,
        COUNT(*)::int AS replay_count,
        (ARRAY_AGG(s.id ORDER BY r.created_at DESC, s.id DESC))[1] AS latest_session_id,
        (ARRAY_AGG(r.total_score ORDER BY r.created_at DESC, s.id DESC))[1] AS latest_score
        FROM interview_sessions s
        JOIN reports r ON r.session_id = s.id
        WHERE s.source_note_id IN (${noteList}) AND s.status = 'completed'
        GROUP BY s.source_note_id`,
    ),
  ]);

  const replaysByNote = new Map(replayRows.map((r) => [r.source_note_id, r]));

  const answersByKey = new Map<string, string[]>();
  const followupsByKey = new Map<string, string[]>();
  for (const t of turnRows) {
    const key = `${t.session_id}:${t.question_index}`;
    const target = t.kind === 'answer' ? answersByKey : followupsByKey;
    const list = target.get(key) ?? [];
    list.push(t.content);
    target.set(key, list);
  }

  return rows.map((row) => {
    const key = `${row.session_id}:${row.question_index}`;
    const item = row.report_items.find((x) => x.questionIndex === row.question_index);
    return {
      id: row.id,
      sessionId: row.session_id,
      questionTurnId: row.question_turn_id,
      questionIndex: row.question_index,
      note: row.note,
      status: row.status,
      createdAt: asIso(row.created_at),
      updatedAt: asIso(row.updated_at),
      scene: row.scene,
      position: row.position,
      difficulty: row.difficulty,
      sessionCreatedAt: asIso(row.session_created_at),
      question: row.question_content,
      answers: answersByKey.get(key) ?? [],
      followups: followupsByKey.get(key)?.length ?? 0,
      followUpQuestions: followupsByKey.get(key) ?? [],
      score: item?.score ?? null,
      comment: item?.comment ?? '',
      highlights: item?.highlights ?? [],
      replayCount: replaysByNote.get(row.id)?.replay_count ?? 0,
      latestReplaySessionId: replaysByNote.get(row.id)?.latest_session_id ?? null,
      latestReplayScore: replaysByNote.get(row.id)?.latest_score ?? null,
    };
  });
}

async function findHydratedById(db: Db, id: string) {
  const row = await first<HydratedRow>(db, sql`${baseSelect} WHERE n.id = ${id}`);
  if (!row) return null;
  const [hydrated] = await hydrateNotes(db, [row]);
  return { ownerId: row.user_id, note: hydrated };
}

export async function noteRoutes(app: FastifyInstance) {
  app.addHook('onRequest', async (request, reply) => {
    reply.header('Cache-Control', 'no-store');
    await app.authenticate(request);
  });

  app.get<{ Querystring: { scene?: Scene; status?: ReviewNoteStatus; sessionId?: string; page: number; pageSize: number } }>(
    '/',
    { schema: { querystring: reviewNotesListQuery } },
    async (request) => {
      const userId = request.currentUser.id;
      const { scene, status, sessionId, page, pageSize } = request.query;
      const conditions = [sql`n.user_id = ${userId}`];
      if (scene) conditions.push(sql`s.scene = ${scene}`);
      if (status) conditions.push(sql`n.status = ${status}`);
      if (sessionId) conditions.push(sql`n.session_id = ${sessionId}`);
      const where = sql.join(conditions, sql` AND `);

      const [rows, totalRow, countsRow] = await Promise.all([
        all<HydratedRow>(
          app.db,
          sql`${baseSelect} WHERE ${where}
            ORDER BY n.updated_at DESC, n.id DESC
            LIMIT ${pageSize} OFFSET ${(page - 1) * pageSize}`,
        ),
        first<{ total: number }>(
          app.db,
          sql`SELECT COUNT(*)::int AS total FROM review_notes n JOIN interview_sessions s ON s.id = n.session_id WHERE ${where}`,
        ),
        first<{ total: number; pending: number; mastered: number }>(
          app.db,
          sql`SELECT
            COUNT(*)::int AS total,
            COUNT(*) FILTER (WHERE status = 'pending')::int AS pending,
            COUNT(*) FILTER (WHERE status = 'mastered')::int AS mastered
            FROM review_notes WHERE user_id = ${userId}`,
        ),
      ]);

      return {
        items: await hydrateNotes(app.db, rows),
        total: totalRow!.total,
        page,
        pageSize,
        counts: countsRow ?? { total: 0, pending: 0, mastered: 0 },
      };
    },
  );

  app.post<{ Body: { sessionId: string; questionIndex: number; note?: string; status?: ReviewNoteStatus } }>(
    '/',
    { schema: { body: reviewNoteCreateBody } },
    async (request, reply) => {
      const userId = request.currentUser.id;
      const { sessionId, questionIndex } = request.body;

      const session = await app.repo.getSession(sessionId);
      if (!session) throw errors.notFound('面试场次');
      if (session.userId !== userId) throw errors.forbidden('只能收藏自己面试报告中的题目');
      if (session.status !== 'completed') throw errors.conflict('SESSION_NOT_COMPLETED', '面试完成后才能收藏题目到复盘本');

      const report = await app.repo.getReport(sessionId);
      if (!report || !report.items.some((item) => item.questionIndex === questionIndex)) {
        throw errors.notFound('报告中的对应题目');
      }

      const mainTurn = await first<{ id: number }>(
        app.db,
        sql`SELECT id FROM turns WHERE session_id = ${sessionId} AND kind = 'question' AND question_index = ${questionIndex} ORDER BY seq LIMIT 1`,
      );
      if (!mainTurn) throw errors.notFound('题目记录');

      const timestamp = now();
      const newId = crypto.randomUUID();
      const hasNote = request.body.note !== undefined;
      const hasStatus = request.body.status !== undefined;
      const noteValue = request.body.note?.trim() ?? '';
      const statusValue: ReviewNoteStatus = request.body.status ?? 'pending';

      const saved = await first<{ id: string; inserted: boolean }>(
        app.db,
        sql`INSERT INTO review_notes (id, user_id, session_id, question_turn_id, question_index, note, status, created_at, updated_at)
          VALUES (${newId}, ${userId}, ${sessionId}, ${mainTurn.id}, ${questionIndex}, ${noteValue}, ${statusValue}::review_note_status, ${timestamp}::timestamptz, ${timestamp}::timestamptz)
          ON CONFLICT (user_id, question_turn_id) DO UPDATE SET
            note = CASE WHEN ${hasNote} THEN EXCLUDED.note ELSE review_notes.note END,
            status = CASE WHEN ${hasStatus} THEN EXCLUDED.status ELSE review_notes.status END,
            updated_at = EXCLUDED.updated_at
          RETURNING id, (xmax = 0) AS inserted`,
      );

      const found = await findHydratedById(app.db, saved!.id);
      if (saved!.inserted) return reply.status(201).header('Location', `/api/review-notes/${saved!.id}`).send(found!.note);
      return reply.status(200).send(found!.note);
    },
  );

  app.get<{ Params: { id: string } }>('/:id', { schema: { params: idParams } }, async (request) => {
    const found = await findHydratedById(app.db, request.params.id);
    if (!found) throw errors.notFound('复盘笔记');
    if (found.ownerId !== request.currentUser.id) throw errors.forbidden('只能查看自己的复盘笔记');
    return found.note;
  });

  app.patch<{ Params: { id: string }; Body: { note?: string; status?: ReviewNoteStatus } }>(
    '/:id',
    { schema: { params: idParams, body: reviewNotePatchBody } },
    async (request) => {
      const existing = await first<{ id: string; user_id: string }>(
        app.db,
        sql`SELECT id, user_id FROM review_notes WHERE id = ${request.params.id}`,
      );
      if (!existing) throw errors.notFound('复盘笔记');
      if (existing.user_id !== request.currentUser.id) throw errors.forbidden('只能修改自己的复盘笔记');

      const patch: Partial<typeof reviewNotes.$inferInsert> = { updatedAt: now() };
      if (request.body.note !== undefined) patch.note = request.body.note.trim();
      if (request.body.status !== undefined) patch.status = request.body.status;

      await app.db.update(reviewNotes).set(patch).where(eq(reviewNotes.id, existing.id));
      const found = await findHydratedById(app.db, existing.id);
      return found!.note;
    },
  );

  app.delete<{ Params: { id: string } }>('/:id', { schema: { params: idParams } }, async (request, reply) => {
    const existing = await first<{ id: string; user_id: string }>(
      app.db,
      sql`SELECT id, user_id FROM review_notes WHERE id = ${request.params.id}`,
    );
    if (!existing) throw errors.notFound('复盘笔记');
    if (existing.user_id !== request.currentUser.id) throw errors.forbidden('只能删除自己的复盘笔记');

    await app.db.delete(reviewNotes).where(eq(reviewNotes.id, existing.id));
    return reply.status(204).send();
  });
}
