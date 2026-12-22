import { eq, sql } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { loadSessionFor } from '../access.ts';
import { all, asIso, first, now } from '../db.ts';
import { revisionRequests } from '../db-schema.ts';
import type { Difficulty, RevisionStatus, Scene } from '../domain.ts';
import { errors } from '../errors.ts';
import { idParams, revisionCreateBody, revisionListQuery } from '../schemas.ts';

type RevisionRow = {
  id: string;
  camp_id: string;
  camp_name: string;
  assignment_id: string | null;
  assignment_title: string | null;
  source_session_id: string;
  student_id: string;
  student_nickname: string;
  coach_id: string;
  coach_nickname: string;
  instruction: string;
  status: RevisionStatus;
  revision_session_id: string | null;
  revision_session_status: string | null;
  source_score: number | null;
  revision_score: number | null;
  scene: Scene;
  position: string;
  difficulty: Difficulty;
  created_at: string;
  submitted_at: string | null;
  reviewed_at: string | null;
};

const baseSelect = sql`SELECT
  rr.id, rr.camp_id, c.name AS camp_name,
  rr.assignment_id, a.title AS assignment_title,
  rr.source_session_id, rr.student_id, stu.nickname AS student_nickname,
  rr.coach_id, ch.nickname AS coach_nickname,
  rr.instruction, rr.status, rr.revision_session_id,
  rs.status AS revision_session_status,
  sr.total_score AS source_score,
  revr.total_score AS revision_score,
  ss.scene, ss.position, ss.difficulty,
  rr.created_at, rr.submitted_at, rr.reviewed_at
  FROM revision_requests rr
  JOIN camps c ON c.id = rr.camp_id
  JOIN users stu ON stu.id = rr.student_id
  JOIN users ch ON ch.id = rr.coach_id
  JOIN interview_sessions ss ON ss.id = rr.source_session_id
  LEFT JOIN assignments a ON a.id = rr.assignment_id
  LEFT JOIN reports sr ON sr.session_id = rr.source_session_id
  LEFT JOIN interview_sessions rs ON rs.id = rr.revision_session_id
  LEFT JOIN reports revr ON revr.session_id = rr.revision_session_id`;

const toRevision = (r: RevisionRow) => ({
  id: r.id,
  campId: r.camp_id,
  campName: r.camp_name,
  assignmentId: r.assignment_id,
  assignmentTitle: r.assignment_title,
  sourceSessionId: r.source_session_id,
  studentId: r.student_id,
  studentNickname: r.student_nickname,
  coachId: r.coach_id,
  coachNickname: r.coach_nickname,
  instruction: r.instruction,
  status: r.status,
  revisionSessionId: r.revision_session_id,
  revisionSessionStatus: r.revision_session_status,
  sourceScore: r.source_score,
  revisionScore: r.revision_score,
  scene: r.scene,
  position: r.position,
  difficulty: r.difficulty,
  createdAt: asIso(r.created_at),
  submittedAt: r.submitted_at ? asIso(r.submitted_at) : null,
  reviewedAt: r.reviewed_at ? asIso(r.reviewed_at) : null,
});

export async function revisionRoutes(app: FastifyInstance) {
  app.addHook('onRequest', async (request, reply) => {
    reply.header('Cache-Control', 'no-store');
    await app.authenticate(request);
  });

  /** 教练对本营已完成任务报告发起复练要求（同一原报告重复提交在待复练时幂等更新要求） */
  app.post<{ Body: { sourceSessionId: string; instruction: string } }>(
    '/',
    { schema: { body: revisionCreateBody } },
    async (request, reply) => {
      const user = request.currentUser;
      const instruction = request.body.instruction.trim();
      if (instruction.length < 4) throw errors.badRequest('INVALID_INSTRUCTION', '复练说明至少 4 个字');

      const session = await app.repo.getSession(request.body.sourceSessionId);
      if (!session) throw errors.notFound('面试场次');
      if (session.mode !== 'full' || !session.assignmentId) {
        throw errors.conflict('NOT_ASSIGNMENT_SESSION', '只能对训练营任务生成的完整面试报告发起复练');
      }
      const assignment = await first<{ id: string; camp_id: string; coach_id: string }>(
        app.db,
        sql`SELECT a.id, a.camp_id, c.coach_id FROM assignments a JOIN camps c ON c.id = a.camp_id WHERE a.id = ${session.assignmentId}`,
      );
      if (!assignment) throw errors.notFound('训练任务');
      if (user.role !== 'admin' && assignment.coach_id !== user.id) {
        throw errors.forbidden('只有本训练营教练或管理员可以发起复练任务');
      }
      if (session.status !== 'completed') {
        throw errors.conflict('SESSION_NOT_COMPLETED', '学员完成并生成报告后才能发起复练');
      }

      const newId = crypto.randomUUID();
      const timestamp = now();
      const saved = await first<{ id: string; inserted: boolean }>(
        app.db,
        sql`INSERT INTO revision_requests (
            id, camp_id, assignment_id, source_session_id, student_id, coach_id,
            instruction, status, revision_session_id, created_at, submitted_at, reviewed_at
          ) VALUES (
            ${newId}, ${assignment.camp_id}, ${assignment.id}, ${session.id}, ${session.userId}, ${user.id},
            ${instruction}, 'awaiting_revision'::revision_status, NULL, ${timestamp}::timestamptz, NULL, NULL
          )
          ON CONFLICT (source_session_id) DO UPDATE SET instruction = EXCLUDED.instruction
          WHERE revision_requests.status = 'awaiting_revision'
          RETURNING id, (xmax = 0) AS inserted`,
      );
      if (!saved) {
        throw errors.conflict('REVISION_ALREADY_SUBMITTED', '学员已提交这次复练，不能修改原复练要求');
      }

      const row = await first<RevisionRow>(app.db, sql`${baseSelect} WHERE rr.id = ${saved.id}`);
      if (saved.inserted) return reply.status(201).header('Location', `/api/revisions/${saved.id}`).send(toRevision(row!));
      return reply.status(200).send(toRevision(row!));
    },
  );

  /** 查询复练列表：传 campId 时供本营教练/管理员查看；不传时查看当前学员的复练任务 */
  app.get<{ Querystring: { campId?: string; status?: RevisionStatus; page: number; pageSize: number } }>(
    '/',
    { schema: { querystring: revisionListQuery } },
    async (request) => {
      const user = request.currentUser;
      const { campId, status, page, pageSize } = request.query;
      const conditions = [];

      if (campId) {
        const camp = await first<{ id: string; coach_id: string }>(app.db, sql`SELECT id, coach_id FROM camps WHERE id = ${campId}`);
        if (!camp) throw errors.notFound('训练营');
        if (user.role !== 'admin' && camp.coach_id !== user.id) {
          throw errors.forbidden('只有本训练营教练或管理员可以查看营内复练列表');
        }
        conditions.push(sql`rr.camp_id = ${campId}`);
      } else {
        conditions.push(sql`rr.student_id = ${user.id}`);
      }
      if (status) conditions.push(sql`rr.status = ${status}`);

      const where = sql.join(conditions, sql` AND `);
      const [rows, totalRow] = await Promise.all([
        all<RevisionRow>(
          app.db,
          sql`${baseSelect} WHERE ${where} ORDER BY rr.created_at DESC, rr.id DESC LIMIT ${pageSize} OFFSET ${(page - 1) * pageSize}`,
        ),
        first<{ total: number }>(app.db, sql`SELECT COUNT(*)::int AS total FROM revision_requests rr WHERE ${where}`),
      ]);
      return { items: rows.map(toRevision), page, pageSize, total: totalRow!.total };
    },
  );

  /** 查询某场面试关联的复练记录（作为原场次或复练场次），供报告页展示对照 */
  app.get<{ Params: { id: string } }>('/by-session/:id', { schema: { params: idParams } }, async (request) => {
    await loadSessionFor(app, request, request.params.id, ['owner', 'coach', 'admin']);
    const row = await first<RevisionRow>(
      app.db,
      sql`${baseSelect} WHERE rr.source_session_id = ${request.params.id} OR rr.revision_session_id = ${request.params.id} ORDER BY rr.created_at DESC LIMIT 1`,
    );
    return { revision: row ? toRevision(row) : null };
  });

  /** 教练标记已提交的复练为已复核（幂等） */
  app.patch<{ Params: { id: string } }>('/:id/review', { schema: { params: idParams } }, async (request) => {
    const user = request.currentUser;
    const existing = await first<{ id: string; status: RevisionStatus; camp_coach_id: string }>(
      app.db,
      sql`SELECT rr.id, rr.status, c.coach_id AS camp_coach_id
        FROM revision_requests rr JOIN camps c ON c.id = rr.camp_id
        WHERE rr.id = ${request.params.id}`,
    );
    if (!existing) throw errors.notFound('复练任务');
    if (user.role !== 'admin' && existing.camp_coach_id !== user.id) {
      throw errors.forbidden('只有本训练营教练或管理员可以复核复练任务');
    }
    if (existing.status === 'awaiting_revision') {
      throw errors.conflict('REVISION_NOT_SUBMITTED', '学员还没有完成并提交复练报告');
    }
    if (existing.status === 'submitted') {
      await app.db
        .update(revisionRequests)
        .set({ status: 'reviewed', reviewedAt: now() })
        .where(eq(revisionRequests.id, existing.id));
    }
    const updated = await first<RevisionRow>(app.db, sql`${baseSelect} WHERE rr.id = ${existing.id}`);
    return toRevision(updated!);
  });
}
