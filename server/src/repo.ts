import { and, eq, gt, isNull, lte, ne, or, sql } from 'drizzle-orm';
import { all, asIso, first, now, type Db, type QueryDb } from './db.ts';
import { auditLogs, materials, platformSettings, reports, sessions, turns, users } from './db-schema.ts';
import type { Difficulty, Report, Scene, Session, SessionMode, Turn } from './domain.ts';
import { errors } from './errors.ts';
import { timedOutStatus, type SessionTransition } from './interview/state.ts';

export type Row = Record<string, unknown>;

export const toUser = (r: Row) => ({
  id: r.id as string,
  email: r.email as string,
  nickname: r.nickname as string,
  role: r.role as typeof users.$inferSelect.role,
  targetPosition: (r.target_position as string | null) ?? null,
  bannedAt: r.banned_at ? asIso(r.banned_at) : null,
  banReason: (r.ban_reason as string | null) ?? null,
  createdAt: asIso(r.created_at),
});

function toSession({ processingUntil: _lease, createdAt, endedAt, deadlineAt, pausedAt, ...session }: typeof sessions.$inferSelect): Session {
  return {
    ...session,
    createdAt: asIso(createdAt),
    endedAt: endedAt ? asIso(endedAt) : null,
    deadlineAt: asIso(deadlineAt),
    pausedAt: pausedAt ? asIso(pausedAt) : null,
  };
}

export const toReport = (r: Row): Report => ({
  sessionId: r.session_id as string,
  totalScore: r.total_score as number,
  summary: r.summary as string,
  dimensions: r.dimensions as Report['dimensions'],
  items: r.items as Report['items'],
  suggestions: r.suggestions as Report['suggestions'],
  createdAt: asIso(r.created_at),
  coachComment: (r.coach_comment as string | null) ?? null,
  coachCommentedAt: r.coach_commented_at ? asIso(r.coach_commented_at) : null,
});

const materialColumns = sql`SELECT id, type, file_name, length(extracted_text) AS char_count, skills, created_at`;
const toMaterialSummary = (row: Row) => ({
  id: row.id as string,
  type: row.type as typeof materials.$inferSelect.type,
  fileName: row.file_name as string,
  charCount: row.char_count as number,
  skills: row.skills as string[],
  createdAt: asIso(row.created_at),
});

const nextVersion = sql`${sessions.version} + 1`;
const leaseAvailable = or(isNull(sessions.processingUntil), lte(sessions.processingUntil, sql`now()`));
const beforeDeadline = or(ne(sessions.status, 'in_progress'), gt(sessions.deadlineAt, sql`now()`));
const matchingVersion = (id: string, version: number) => and(eq(sessions.id, id), eq(sessions.version, version));
const ownsLease = (id: string, version: number) => and(matchingVersion(id, version), gt(sessions.processingUntil, sql`now()`));
const sessionBusy = () => errors.conflict('SESSION_BUSY', '面试状态已变化或正在处理，请稍后重试');

export function createRepo(db: Db, defaultAiDailyQuota: number) {
  const effectiveQuota = sql`COALESCE((SELECT ai_daily_quota FROM platform_settings WHERE id = 1), ${defaultAiDailyQuota}::integer)`;
  const aiDailyQuota = async (source: QueryDb = db) =>
    (await first<{ quota: number }>(source, sql`SELECT ${effectiveQuota} AS quota`))!.quota;

  return {
    findUserByEmail: (email: string) => first(db, sql`SELECT * FROM users WHERE email = ${email}`),
    findUserById: (id: string) => first(db, sql`SELECT * FROM users WHERE id = ${id}`),
    insertUser: (user: typeof users.$inferInsert) => db.insert(users).values(user),
    updateProfile: (id: string, profile: { nickname?: string; targetPosition?: string | null }) =>
      Object.values(profile).some((value) => value !== undefined) ? db.update(users).set(profile).where(eq(users.id, id)) : undefined,
    updatePassword: (id: string, passwordHash: string) => db.update(users).set({ passwordHash }).where(eq(users.id, id)),
    updateUserAdmin: (
      actorId: string,
      id: string,
      patch: { role?: typeof users.$inferSelect.role; banned?: boolean; banReason?: string | null },
    ) =>
      db.transaction(async (tx) => {
        const target = await first(tx, sql`SELECT * FROM users WHERE id = ${id} FOR UPDATE`);
        if (!target) throw errors.notFound('用户');
        if (actorId === id && patch.role !== undefined) throw errors.conflict('CANNOT_CHANGE_SELF', '不能修改自己的角色');
        if (actorId === id && patch.banned === true) throw errors.conflict('CANNOT_BAN_SELF', '不能封禁自己的账号');

        const timestamp = now();
        const nextRole = patch.role ?? (target.role as typeof users.$inferSelect.role);
        let nextBannedAt = target.banned_at ? asIso(target.banned_at) : null;
        let nextBanReason = (target.ban_reason as string | null) ?? null;

        if (patch.banned === true) {
          nextBannedAt = nextBannedAt ?? timestamp;
          nextBanReason = patch.banReason?.trim() || null;
        } else if (patch.banned === false) {
          nextBannedAt = null;
          nextBanReason = null;
        }

        await tx
          .update(users)
          .set({ role: nextRole, bannedAt: nextBannedAt, banReason: nextBanReason })
          .where(eq(users.id, id));

        if (patch.role !== undefined && patch.role !== target.role) {
          await tx.insert(auditLogs).values({
            actorId,
            action: 'user.role',
            targetType: 'user',
            targetId: id,
            detail: `${target.role} -> ${patch.role}`,
            createdAt: timestamp,
          });
        }
        if (patch.banned === true) {
          await tx.insert(auditLogs).values({
            actorId,
            action: 'user.ban',
            targetType: 'user',
            targetId: id,
            detail: nextBanReason ? `${target.email}（${nextBanReason}）` : `${target.email}`,
            createdAt: timestamp,
          });
        } else if (patch.banned === false && target.banned_at) {
          await tx.insert(auditLogs).values({
            actorId,
            action: 'user.unban',
            targetType: 'user',
            targetId: id,
            detail: `${target.email}`,
            createdAt: timestamp,
          });
        }

        return toUser({ ...target, role: nextRole, banned_at: nextBannedAt, ban_reason: nextBanReason });
      }),

    insertMaterial: (material: typeof materials.$inferInsert) => db.insert(materials).values(material),
    listMaterials: async (userId: string, page: number, pageSize: number) => {
      const [rows, total] = await Promise.all([
        all(db, sql`${materialColumns} FROM materials WHERE user_id = ${userId}
          ORDER BY created_at DESC, id DESC LIMIT ${pageSize} OFFSET ${(page - 1) * pageSize}`),
        first<{ total: number }>(db, sql`SELECT COUNT(*)::int AS total FROM materials WHERE user_id = ${userId}`),
      ]);
      return { items: rows.map(toMaterialSummary), total: total!.total, page, pageSize };
    },
    findMaterial: async (userId: string, id: string) => {
      const row = await first(db, sql`${materialColumns}, extracted_text FROM materials WHERE user_id = ${userId} AND id = ${id}`);
      return row && { ...toMaterialSummary(row), extractedText: row.extracted_text as string };
    },
    deleteMaterial: async (userId: string, id: string) =>
      (await db.delete(materials).where(and(eq(materials.userId, userId), eq(materials.id, id))).returning({ id: materials.id })).length > 0,

    getSession: async (id: string) => {
      const [session] = await db.select().from(sessions).where(eq(sessions.id, id));
      return session && toSession(session);
    },
    insertSession: (session: Session) => db.insert(sessions).values(session),

    expireSessions: async (userId: string, id?: string) => {
      const expired = await db.update(sessions).set({
        status: sql`CASE WHEN EXISTS (SELECT 1 FROM turns WHERE session_id = ${sessions.id} AND kind = 'answer')
          THEN ${timedOutStatus(true)}::session_status ELSE ${timedOutStatus(false)}::session_status END`,
        endedAt: sql`${sessions.deadlineAt}`,
        timedOut: true,
        version: nextVersion,
        processingUntil: null,
      }).where(and(eq(sessions.userId, userId), id ? eq(sessions.id, id) : undefined,
        eq(sessions.status, 'in_progress'), lte(sessions.deadlineAt, sql`now()`), leaseAvailable)).returning();
      return expired.map(toSession);
    },

    /** Claim AI work across API instances without holding a connection open during inference. */
    claimSession: async (id: string, version: number) => {
      const [claim] = await db.update(sessions)
        .set({ version: nextVersion, processingUntil: sql`now() + interval '5 minutes'` })
        .where(and(matchingVersion(id, version), leaseAvailable, beforeDeadline))
        .returning({ version: sessions.version });
      if (!claim) throw sessionBusy();
      return claim.version;
    },
    releaseSession: (id: string, version: number) => db.update(sessions)
      .set({ version: nextVersion, processingUntil: null })
      .where(matchingVersion(id, version)),
    setSessionStatus: async (id: string, version: number, change: SessionTransition) => {
      const [updated] = await db.update(sessions)
        .set({ ...change, version: nextVersion, processingUntil: null })
        .where(and(matchingVersion(id, version), leaseAvailable, beforeDeadline))
        .returning();
      if (!updated) throw sessionBusy();
      return toSession(updated);
    },
    saveAnswer: (id: string, version: number, turn: Turn) => db.transaction(async (tx) => {
      const [locked] = await tx.select({ id: sessions.id }).from(sessions).where(ownsLease(id, version)).for('update');
      if (!locked) throw sessionBusy();
      await tx.insert(turns).values({ sessionId: id, ...turn });
    }),
    completeTurn: (id: string, version: number, turn: Turn, progress: { currentQuestion: number; followupsOnCurrent: number }) =>
      db.transaction(async (tx) => {
        const closing = turn.kind === 'closing' ? { status: 'evaluating' as const, endedAt: turn.createdAt } : {};
        const [updated] = await tx.update(sessions).set({ ...progress, ...closing, version: nextVersion, processingUntil: null })
          .where(ownsLease(id, version)).returning();
        if (!updated) throw sessionBusy();
        await tx.insert(turns).values({ sessionId: id, ...turn });
        return toSession(updated);
      }),
    listSessions: async (
      userId: string,
      filter: { status?: string; scene?: Scene; mode?: SessionMode },
      limit: number,
      offset: number,
    ) => {
      const conditions = [sql`s.user_id = ${userId}`];
      if (filter.status) conditions.push(sql`s.status = ${filter.status}`);
      if (filter.scene) conditions.push(sql`s.scene = ${filter.scene}`);
      if (filter.mode) conditions.push(sql`s.mode = ${filter.mode}`);
      const where = sql.join(conditions, sql` AND `);
      const [rows, total] = await Promise.all([
        all(db, sql`SELECT s.*, r.total_score, a.title AS assignment_title FROM interview_sessions s
          LEFT JOIN reports r ON r.session_id = s.id LEFT JOIN assignments a ON a.id = s.assignment_id
          WHERE ${where} ORDER BY s.created_at DESC, s.id DESC LIMIT ${limit} OFFSET ${offset}`),
        first<{ total: number }>(db, sql`SELECT COUNT(*)::int AS total FROM interview_sessions s WHERE ${where}`),
      ]);
      return { rows, total: total!.total };
    },
    coachOfSession: async (sessionId: string) =>
      (await first<{ coach_id: string }>(db, sql`SELECT c.coach_id FROM interview_sessions s JOIN assignments a ON a.id = s.assignment_id
        JOIN camps c ON c.id = a.camp_id WHERE s.id = ${sessionId}`))?.coach_id ?? null,

    listTurns: async (sessionId: string): Promise<Turn[]> => (await db.select().from(turns).where(eq(turns.sessionId, sessionId))
      .orderBy(turns.seq)).map(({ seq, role, kind, questionIndex, content, createdAt }) =>
        ({ seq, role, kind, questionIndex, content, createdAt: asIso(createdAt) })),

    getReport: async (id: string) => {
      const row = await first(db, sql`SELECT * FROM reports WHERE session_id = ${id}`);
      return row && toReport(row);
    },
    completeReport: (id: string, version: number, report: Report) => db.transaction(async (tx) => {
      const [updated] = await tx.update(sessions).set({
        status: 'completed', endedAt: sql`COALESCE(${sessions.endedAt}, ${report.createdAt}::timestamptz)`,
        version: nextVersion, processingUntil: null,
      })
        .where(ownsLease(id, version)).returning({ id: sessions.id });
      if (!updated) throw sessionBusy();
      await tx.insert(reports).values(report);
      await tx.execute(
        sql`UPDATE revision_requests SET status = 'submitted', submitted_at = ${report.createdAt}::timestamptz
          WHERE revision_session_id = ${id} AND status = 'awaiting_revision'`,
      );
    }),
    setCoachComment: (id: string, coachComment: string | null, coachCommentedAt: string) =>
      db.update(reports).set({ coachComment, coachCommentedAt }).where(eq(reports.sessionId, id)),
    completedReports: async (
      userId: string,
      filter: { scene?: Scene; difficulty?: Difficulty; position?: string } = {},
    ) => {
      const conditions = [sql`s.user_id = ${userId}`, sql`s.mode = 'full'`];
      if (filter.scene) conditions.push(sql`s.scene = ${filter.scene}`);
      if (filter.difficulty) conditions.push(sql`s.difficulty = ${filter.difficulty}`);
      if (filter.position?.trim()) conditions.push(sql`s.position ILIKE ${`%${filter.position.trim()}%`}`);
      const where = sql.join(conditions, sql` AND `);
      return (
        await all(
          db,
          sql`SELECT r.*, s.position, s.scene, s.difficulty
            FROM reports r JOIN interview_sessions s ON s.id = r.session_id
            WHERE ${where}
            ORDER BY r.created_at, r.session_id`,
        )
      ).map((row) => ({
        ...toReport(row),
        position: row.position as string,
        scene: row.scene as Scene,
        difficulty: row.difficulty as Difficulty,
      }));
    },

    aiDailyQuota,
    updateAiDailyQuota: (actorId: string, quota: number) => db.transaction(async (tx) => {
      await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended('mockmate:ai-quota', 0))`);
      const previous = await aiDailyQuota(tx);
      if (previous === quota) return;
      await tx.insert(platformSettings).values({ id: 1, aiDailyQuota: quota })
        .onConflictDoUpdate({ target: platformSettings.id, set: { aiDailyQuota: quota } });
      await tx.insert(auditLogs).values({
        actorId, action: 'ai.quota.update', targetType: 'platform', targetId: 'ai_daily_quota',
        detail: `${previous} → ${quota}`, createdAt: now(),
      });
    }),
    consumeAiCall: async (userId: string, day: string) => {
      const result = await db.execute(sql`WITH daily_quota AS (SELECT ${effectiveQuota} AS quota)
        INSERT INTO ai_usage (user_id, day, calls)
        SELECT ${userId}::text, ${day}::date, 1 FROM daily_quota WHERE quota > 0
        ON CONFLICT (user_id, day) DO UPDATE SET calls = ai_usage.calls + 1
        WHERE ai_usage.calls < (SELECT quota FROM daily_quota)`);
      return result.rowCount === 1;
    },
    aiCallsOn: async (userId: string, day: string) =>
      (await first<{ calls: number }>(db, sql`SELECT calls FROM ai_usage WHERE user_id = ${userId} AND day = ${day}`))?.calls ?? 0,

  };
}

export type Repo = ReturnType<typeof createRepo>;
