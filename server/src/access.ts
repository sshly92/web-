import type { FastifyInstance, FastifyRequest } from 'fastify';
import { nextDailyReset, today } from './db.ts';
import type { Session } from './domain.ts';
import { errors } from './errors.ts';

export type SessionAccess = 'owner' | 'coach' | 'admin';

/**
 * 面试记录的访问规则：
 * - 本人可以读写；
 * - 训练营任务产生的记录，营内教练可以查看并点评；
 * - 管理员可以查看。
 * 其余情况返回 403；记录不存在返回 404。
 */
export async function loadSessionFor(app: FastifyInstance, request: FastifyRequest, id: string, allow: SessionAccess[] = ['owner']) {
  const session = await app.repo.getSession(id);
  if (!session) throw errors.notFound('面试场次');
  const access = await accessOf(app, request, session);
  if (!access || !allow.includes(access)) throw errors.forbidden('只能访问自己的面试记录');
  return { session: await refreshSessionTimeout(app, session), access };
}

export async function refreshSessionTimeout(app: FastifyInstance, session: Session) {
  if (session.status !== 'in_progress' || Date.parse(session.deadlineAt) > Date.now()) return session;
  const [expired] = await app.repo.expireSessions(session.userId, session.id);
  return expired ?? (await app.repo.getSession(session.id)) ?? session;
}

async function accessOf(app: FastifyInstance, request: FastifyRequest, session: Session): Promise<SessionAccess | null> {
  const user = request.currentUser;
  if (session.userId === user.id) return 'owner';
  if (session.assignmentId && (await app.repo.coachOfSession(session.id)) === user.id) return 'coach';
  if (user.role === 'admin') return 'admin';
  return null;
}

/** 占用一次 AI 调用额度，超出时抛出 429 */
export async function consumeAiQuota(app: FastifyInstance, userId: string) {
  const at = new Date();
  if (await app.repo.consumeAiCall(userId, today(at))) return;
  if ((await app.repo.aiDailyQuota()) === 0) throw errors.aiPaused();
  const retryAfter = Math.ceil((nextDailyReset(at).getTime() - at.getTime()) / 1000);
  throw errors.quotaExceeded(retryAfter);
}
