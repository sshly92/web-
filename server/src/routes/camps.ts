import { randomInt } from 'node:crypto';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { sql } from 'drizzle-orm';
import { all, asIso, first, isUniqueViolation, now } from '../db.ts';
import type { Difficulty, Scene } from '../domain.ts';
import { errors } from '../errors.ts';
import type { Row } from '../repo.ts';
import { assignmentBody, campBody, idParams, joinCampBody, memberParams } from '../schemas.ts';
import { bankRepo, canAssignBank } from './banks.ts';

const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const assignmentParams = {
  type: 'object',
  required: ['id', 'assignmentId'],
  properties: { id: { type: 'string', maxLength: 64 }, assignmentId: { type: 'string', maxLength: 64 } },
} as const;

const newInviteCode = () => Array.from({ length: 6 }, () => CODE_ALPHABET[randomInt(CODE_ALPHABET.length)]).join('');

interface AssignmentInput {
  title: string;
  scene: Scene;
  position: string;
  difficulty: Difficulty;
  questionCount: number;
  bankId?: string | null;
  dueAt?: string | null;
}

const toAssignment = (r: Row) => ({
  id: r.id as string,
  campId: r.camp_id as string,
  title: r.title as string,
  scene: r.scene as Scene,
  position: r.position as string,
  difficulty: r.difficulty as Difficulty,
  questionCount: r.question_count as number,
  bankId: (r.bank_id as string | null) ?? null,
  bankName: (r.bank_name as string | null) ?? null,
  dueAt: r.due_at ? asIso(r.due_at) : null,
  createdAt: asIso(r.created_at),
});

export async function campRoutes(app: FastifyInstance) {
  const db = app.db;
  const banks = bankRepo(db);
  app.addHook('preHandler', app.authenticate);
  const coachOnly = app.requireRole('coach', 'admin');

  const campSelect = sql`SELECT c.*, u.nickname AS coach_nickname,
    (SELECT COUNT(*)::int FROM camp_members m WHERE m.camp_id = c.id) AS member_count,
    (SELECT COUNT(*)::int FROM assignments a WHERE a.camp_id = c.id) AS assignment_count
    FROM camps c JOIN users u ON u.id = c.coach_id`;
  const getCamp = (id: string) => first(db, sql`${campSelect} WHERE c.id = ${id}`);

  const isMember = (campId: string, userId: string) =>
    first(db, sql`SELECT 1 FROM camp_members WHERE camp_id = ${campId} AND user_id = ${userId}`);

  const toCamp = (r: Row, request: FastifyRequest) => {
    const isCoach = r.coach_id === request.currentUser.id;
    return {
      id: r.id as string,
      name: r.name as string,
      description: r.description as string,
      coachNickname: r.coach_nickname as string,
      memberCount: r.member_count as number,
      assignmentCount: r.assignment_count as number,
      isCoach,
      inviteCode: isCoach || request.currentUser.role === 'admin' ? (r.invite_code as string) : null,
      createdAt: asIso(r.created_at),
    };
  };

  /** role: 'coach' 只允许本营教练（或管理员）；'member' 额外允许营员 */
  const loadCamp = async (request: FastifyRequest, id: string, role: 'coach' | 'member') => {
    const camp = await getCamp(id);
    if (!camp) throw errors.notFound('训练营');
    const user = request.currentUser;
    const isCoach = camp.coach_id === user.id || user.role === 'admin';
    if (role === 'coach' && !isCoach) throw errors.forbidden('只有本营教练可以执行这项操作');
    if (role === 'member' && !isCoach && !(await isMember(id, user.id))) throw errors.forbidden('你还没有加入这个训练营');
    return camp;
  };

  app.get('/', async (request) => {
    const uid = request.currentUser.id;
    const rows = await all(db, sql`${campSelect}
      WHERE c.coach_id = ${uid} OR EXISTS (SELECT 1 FROM camp_members m WHERE m.camp_id = c.id AND m.user_id = ${uid})
      ORDER BY c.created_at DESC, c.id DESC`);
    const items = rows.map((row) => toCamp(row, request));
    return { items };
  });

  app.post<{ Body: { name: string; description?: string } }>(
    '/',
    { preHandler: coachOnly, schema: { body: campBody } },
    async (request, reply) => {
      const id = crypto.randomUUID();
      for (let attempt = 0; ; attempt++) {
        try {
          await db.execute(sql`INSERT INTO camps (id, coach_id, name, description, invite_code, created_at)
            VALUES (${id}, ${request.currentUser.id}, ${request.body.name.trim()}, ${request.body.description?.trim() ?? ''}, ${newInviteCode()}, ${now()})`);
          break;
        } catch (err) {
          if (!isUniqueViolation(err, 'camps_invite_code_unique') || attempt >= 4) throw err;
        }
      }
      return reply.status(201).send(toCamp((await getCamp(id))!, request));
    },
  );

  app.post<{ Body: { inviteCode: string } }>('/join', { schema: { body: joinCampBody } }, async (request) => {
    const code = request.body.inviteCode.trim().toUpperCase();
    const camp = await first(db, sql`SELECT id, coach_id FROM camps WHERE invite_code = ${code}`);
    if (!camp) throw errors.notFound('邀请码对应的训练营');
    if (camp.coach_id === request.currentUser.id) throw errors.conflict('ALREADY_COACH', '你是这个训练营的教练');
    try {
      await db.execute(sql`INSERT INTO camp_members (camp_id, user_id, joined_at)
        VALUES (${camp.id}, ${request.currentUser.id}, ${now()})`);
    } catch (err) {
      if (isUniqueViolation(err, 'camp_members_camp_id_user_id_pk')) throw errors.conflict('ALREADY_MEMBER', '你已经在这个训练营里了');
      throw err;
    }
    return toCamp((await getCamp(camp.id as string))!, request);
  });

  app.get<{ Params: { id: string } }>('/:id', { schema: { params: idParams } }, async (request) => {
    const camp = await loadCamp(request, request.params.id, 'member');
    const uid = request.currentUser.id;
    const assignments = (await all(db, sql`SELECT a.*, b.name AS bank_name,
             (SELECT COUNT(*)::int FROM interview_sessions s WHERE s.assignment_id = a.id AND s.user_id = ${uid} AND s.status = 'completed') AS my_completed,
             (SELECT MAX(r.total_score) FROM interview_sessions s JOIN reports r ON r.session_id = s.id
                WHERE s.assignment_id = a.id AND s.user_id = ${uid}) AS my_best,
             (SELECT COUNT(DISTINCT s.user_id)::int FROM interview_sessions s WHERE s.assignment_id = a.id AND s.status = 'completed') AS finished_members
           FROM assignments a LEFT JOIN banks b ON b.id = a.bank_id
           WHERE a.camp_id = ${camp.id} ORDER BY a.created_at DESC, a.id DESC`)).map((r) => ({
      ...toAssignment(r),
      myCompleted: r.my_completed as number,
      myBest: (r.my_best as number | null) ?? null,
      finishedMembers: r.finished_members as number,
    }));
    return { ...toCamp(camp, request), assignments };
  });

  app.patch<{ Params: { id: string }; Body: { name: string; description?: string } }>(
    '/:id',
    { preHandler: coachOnly, schema: { params: idParams, body: campBody } },
    async (request) => {
      const camp = await loadCamp(request, request.params.id, 'coach');
      await db.execute(sql`UPDATE camps SET name = ${request.body.name.trim()},
        description = ${request.body.description?.trim() ?? camp.description} WHERE id = ${camp.id}`);
      return toCamp((await getCamp(camp.id as string))!, request);
    },
  );

  app.post<{ Params: { id: string } }>('/:id/invite-code', { preHandler: coachOnly, schema: { params: idParams } }, async (request) => {
    const camp = await loadCamp(request, request.params.id, 'coach');
    await db.execute(sql`UPDATE camps SET invite_code = ${newInviteCode()} WHERE id = ${camp.id}`);
    return toCamp((await getCamp(camp.id as string))!, request);
  });

  app.delete<{ Params: { id: string } }>('/:id', { preHandler: coachOnly, schema: { params: idParams } }, async (request, reply) => {
    const camp = await loadCamp(request, request.params.id, 'coach');
    await db.execute(sql`DELETE FROM camps WHERE id = ${camp.id}`);
    return reply.status(204).send();
  });

  app.get<{ Params: { id: string } }>('/:id/members', { schema: { params: idParams } }, async (request) => {
    const camp = await loadCamp(request, request.params.id, 'coach');
    const rows = await all(db, sql`SELECT u.id, u.nickname, u.email, m.joined_at,
           COUNT(r.session_id)::int AS completed, ROUND(AVG(r.total_score))::int AS average_score, MAX(r.total_score) AS best_score,
           MAX(s.created_at) AS last_practice_at
         FROM camp_members m JOIN users u ON u.id = m.user_id
         LEFT JOIN assignments a ON a.camp_id = m.camp_id
         LEFT JOIN interview_sessions s ON s.assignment_id = a.id AND s.user_id = u.id
         LEFT JOIN reports r ON r.session_id = s.id
         WHERE m.camp_id = ${camp.id} GROUP BY u.id, m.joined_at ORDER BY m.joined_at, u.id`);
    return {
      items: rows.map((r) => ({
        userId: r.id as string,
        nickname: r.nickname as string,
        email: r.email as string,
        joinedAt: asIso(r.joined_at),
        completed: r.completed as number,
        averageScore: (r.average_score as number | null) ?? null,
        bestScore: (r.best_score as number | null) ?? null,
        lastPracticeAt: r.last_practice_at ? asIso(r.last_practice_at) : null,
      })),
    };
  });

  app.delete<{ Params: { id: string; userId: string } }>('/:id/members/:userId', { schema: { params: memberParams } }, async (request, reply) => {
    const { id, userId } = request.params;
    const leavingSelf = userId === request.currentUser.id;
    if (leavingSelf) {
      if (!(await getCamp(id))) throw errors.notFound('训练营');
    } else await loadCamp(request, id, 'coach');
    const res = await db.execute(sql`DELETE FROM camp_members WHERE camp_id = ${id} AND user_id = ${userId}`);
    if (!res.rowCount) throw errors.notFound('成员');
    return reply.status(204).send();
  });

  app.get<{ Params: { id: string } }>('/:id/leaderboard', { schema: { params: idParams } }, async (request) => {
    const camp = await loadCamp(request, request.params.id, 'member');
    const rows = await all(db, sql`SELECT u.id, u.nickname, MAX(r.total_score) AS best_score, COUNT(r.session_id)::int AS completed
         FROM camp_members m JOIN users u ON u.id = m.user_id
         JOIN assignments a ON a.camp_id = m.camp_id
         JOIN interview_sessions s ON s.assignment_id = a.id AND s.user_id = u.id
         JOIN reports r ON r.session_id = s.id
         WHERE m.camp_id = ${camp.id} GROUP BY u.id ORDER BY best_score DESC, completed DESC, u.id LIMIT 50`);
    return {
      items: rows.map((r, i) => ({
        rank: i + 1,
        nickname: r.nickname as string,
        bestScore: r.best_score as number,
        completed: r.completed as number,
        isMe: r.id === request.currentUser.id,
      })),
    };
  });

  app.post<{ Params: { id: string }; Body: AssignmentInput }>(
    '/:id/assignments',
    { preHandler: coachOnly, schema: { params: idParams, body: assignmentBody } },
    async (request, reply) => {
      const camp = await loadCamp(request, request.params.id, 'coach');
      const b = request.body;
      if (b.bankId) {
        const bank = await banks.get(b.bankId);
        if (!bank) throw errors.notFound('题库');
        if (!canAssignBank(bank, camp.coach_id as string)) throw errors.forbidden('只能使用本营教练的题库或已审核的公开题库');
        if (bank.scene !== b.scene) throw errors.badRequest('BANK_SCENE_MISMATCH', '请选择与任务场景一致的题库');
      }
      const id = crypto.randomUUID();
      await db.execute(sql`INSERT INTO assignments (id, camp_id, title, scene, position, difficulty, question_count, bank_id, due_at, created_at)
        VALUES (${id}, ${camp.id}, ${b.title.trim()}, ${b.scene}, ${b.position.trim()}, ${b.difficulty}, ${b.questionCount}, ${b.bankId ?? null}, ${b.dueAt ?? null}, ${now()})`);
      const row = await first(db, sql`SELECT a.*, b.name AS bank_name FROM assignments a LEFT JOIN banks b ON b.id = a.bank_id WHERE a.id = ${id}`);
      return reply.status(201).send(toAssignment(row!));
    },
  );

  app.delete<{ Params: { id: string; assignmentId: string } }>(
    '/:id/assignments/:assignmentId',
    { preHandler: coachOnly, schema: { params: assignmentParams } },
    async (request, reply) => {
      const camp = await loadCamp(request, request.params.id, 'coach');
      const res = await db.execute(sql`DELETE FROM assignments WHERE id = ${request.params.assignmentId} AND camp_id = ${camp.id}`);
      if (!res.rowCount) throw errors.notFound('任务');
      return reply.status(204).send();
    },
  );

  /** 教练查看本营学员在各任务下的面试记录 */
  app.get<{ Params: { id: string } }>('/:id/sessions', { schema: { params: idParams } }, async (request) => {
    const camp = await loadCamp(request, request.params.id, 'coach');
    const rows = await all(db, sql`SELECT s.id, s.status, s.created_at, s.ended_at, u.nickname, a.id AS assignment_id, a.title,
           r.total_score, r.coach_comment IS NOT NULL AS commented
         FROM interview_sessions s JOIN assignments a ON a.id = s.assignment_id JOIN users u ON u.id = s.user_id
         LEFT JOIN reports r ON r.session_id = s.id
         WHERE a.camp_id = ${camp.id} AND s.status IN ('completed', 'evaluating', 'in_progress', 'paused')
         ORDER BY s.created_at DESC, s.id DESC LIMIT 200`);
    return {
      items: rows.map((r) => ({
        sessionId: r.id as string,
        status: r.status as string,
        nickname: r.nickname as string,
        assignmentId: r.assignment_id as string,
        assignmentTitle: r.title as string,
        totalScore: (r.total_score as number | null) ?? null,
        commented: !!r.commented,
        createdAt: asIso(r.created_at),
      })),
    };
  });
}

export function findAssignment(app: FastifyInstance, id: string) {
  return first(app.db, sql`SELECT a.*, c.coach_id FROM assignments a JOIN camps c ON c.id = a.camp_id WHERE a.id = ${id}`);
}
