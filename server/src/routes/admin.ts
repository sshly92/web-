import type { FastifyInstance } from 'fastify';
import { sql, type SQL } from 'drizzle-orm';
import { all, asIso, first, now, today } from '../db.ts';
import type { Role } from '../domain.ts';
import { errors } from '../errors.ts';
import { toUser } from '../repo.ts';
import { adminUserPatchBody, adminUsersQuery, aiQuotaBody, idParams, reviewBody } from '../schemas.ts';
import { BANK_SELECT, toBank } from './banks.ts';

export async function adminRoutes(app: FastifyInstance) {
  const db = app.db;
  app.addHook('preHandler', app.authenticate);
  app.addHook('preHandler', app.requireRole('admin'));

  const count = async (query: SQL) => (await first<{ n: number }>(db, query))!.n;

  app.get('/overview', async (request) => {
    const day = today();
    const utcDate = new Date().toISOString().slice(0, 10);
    const [roles, pending, sessions, completed, sessionsToday, camps, aiCallsToday, aiDailyQuota, aiUsageTrend] = await Promise.all([
      all<{ role: Role; n: number }>(db, sql`SELECT role, COUNT(*)::int AS n FROM users GROUP BY role`),
      all(db, sql`${BANK_SELECT} WHERE b.review_status = 'pending' ORDER BY b.updated_at`),
      count(sql`SELECT COUNT(*)::int AS n FROM interview_sessions`),
      count(sql`SELECT COUNT(*)::int AS n FROM interview_sessions WHERE status = 'completed'`),
      count(sql`SELECT COUNT(*)::int AS n FROM interview_sessions WHERE (created_at AT TIME ZONE 'UTC')::date = ${utcDate}`),
      count(sql`SELECT COUNT(*)::int AS n FROM camps`),
      count(sql`SELECT COALESCE(SUM(calls), 0)::int AS n FROM ai_usage WHERE day = ${day}`),
      app.repo.aiDailyQuota(),
      all<{ day: string; calls: number; active_users: number }>(
        db,
        sql`SELECT to_char(d.day, 'YYYY-MM-DD') AS day,
            COALESCE(SUM(a.calls), 0)::int AS calls,
            COUNT(a.user_id) FILTER (WHERE a.calls > 0)::int AS active_users
          FROM generate_series((${day}::date - 13), ${day}::date, interval '1 day') AS d(day)
          LEFT JOIN ai_usage a ON a.day = d.day::date
          GROUP BY d.day
          ORDER BY d.day`,
      ),
    ]);
    const byRole = Object.fromEntries(roles.map((r) => [r.role, r.n])) as Partial<Record<Role, number>>;
    return {
      users: { total: roles.reduce((a, r) => a + r.n, 0), student: byRole.student ?? 0, coach: byRole.coach ?? 0, admin: byRole.admin ?? 0 },
      sessions: { total: sessions, completed, today: sessionsToday },
      camps,
      aiCallsToday,
      aiDailyQuota,
      aiProvider: app.ai.name,
      aiUsageTrend: aiUsageTrend.map((r) => ({ day: r.day, calls: r.calls, activeUsers: r.active_users })),
      pendingBanks: pending.map((b) => toBank(b, request.currentUser)),
    };
  });

  app.patch<{ Body: { aiDailyQuota: number } }>(
    '/ai-quota',
    {
      schema: { body: aiQuotaBody },
      preValidation: async (request) => {
        // 空值、布尔值和字符串不能由 Ajv 转换为额度数字。
        if (typeof request.body?.aiDailyQuota !== 'number') {
          throw errors.badRequest('INVALID_AI_QUOTA', '请提交数字格式的每日额度');
        }
      },
    },
    async (request) => {
      const { aiDailyQuota } = request.body;
      await app.repo.updateAiDailyQuota(request.currentUser.id, aiDailyQuota);
      return { aiDailyQuota };
    },
  );

  app.get<{ Querystring: { q?: string; role?: Role; page: number; pageSize: number } }>(
    '/users',
    { schema: { querystring: adminUsersQuery } },
    async (request) => {
      const { q, role, page, pageSize } = request.query;
      const like = q ? `%${q.trim().replace(/[%_]/g, '')}%` : null;
      const where = sql`WHERE ${like ? sql`(u.email ILIKE ${like} OR u.nickname ILIKE ${like})` : sql`true`}
        ${role ? sql`AND u.role = ${role}` : sql``}`;
      const [rows, total] = await Promise.all([
        all(db, sql`SELECT u.*, (SELECT COUNT(*)::int FROM interview_sessions s WHERE s.user_id = u.id) AS session_count,
          COALESCE((SELECT calls FROM ai_usage a WHERE a.user_id = u.id AND a.day = ${today()}), 0) AS ai_calls_today
          FROM users u ${where} ORDER BY u.created_at DESC, u.id DESC LIMIT ${pageSize} OFFSET ${(page - 1) * pageSize}`),
        count(sql`SELECT COUNT(*)::int AS n FROM users u ${where}`),
      ]);
      return {
        items: rows.map((r) => ({ ...toUser(r), sessionCount: r.session_count as number, aiCallsToday: r.ai_calls_today as number })),
        page,
        pageSize,
        total,
      };
    },
  );

  app.patch<{ Params: { id: string }; Body: { role?: Role; banned?: boolean; banReason?: string | null } }>(
    '/users/:id',
    { schema: { params: idParams, body: adminUserPatchBody } },
    async (request) => {
      return app.repo.updateUserAdmin(request.currentUser.id, request.params.id, request.body);
    },
  );

  app.patch<{ Params: { id: string }; Body: { decision: 'approved' | 'rejected' } }>(
    '/banks/:id/review',
    { schema: { params: idParams, body: reviewBody } },
    async (request) => {
      return db.transaction(async (tx) => {
        const bank = await first(tx, sql`SELECT id, name, review_status FROM banks WHERE id = ${request.params.id} FOR UPDATE`);
        if (!bank) throw errors.notFound('题库');
        if (bank.review_status !== 'pending') throw errors.conflict('NOT_PENDING', '这个题库不在待审核状态');
        await tx.execute(sql`UPDATE banks SET review_status = ${request.body.decision}, updated_at = ${now()} WHERE id = ${bank.id}`);
        await tx.execute(sql`INSERT INTO audit_logs (actor_id, action, target_type, target_id, detail, created_at)
          VALUES (${request.currentUser.id}, ${`bank.${request.body.decision}`}, 'bank', ${bank.id}, ${bank.name}, ${now()})`);
        return { id: bank.id, reviewStatus: request.body.decision };
      });
    },
  );

  app.get('/audit-logs', async () => {
    const rows = await all(db, sql`SELECT l.*, u.nickname AS actor_nickname FROM audit_logs l LEFT JOIN users u ON u.id = l.actor_id
      ORDER BY l.id DESC LIMIT 50`);
    return {
      items: rows.map((r) => ({
        id: r.id as number,
        actor: (r.actor_nickname as string | null) ?? '已删除用户',
        action: r.action as string,
        targetType: r.target_type as string,
        targetId: r.target_id as string,
        detail: r.detail as string,
        createdAt: asIso(r.created_at),
      })),
    };
  });
}
