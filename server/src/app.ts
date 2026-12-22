import cookie from '@fastify/cookie';
import jwt from '@fastify/jwt';
import rateLimit from '@fastify/rate-limit';
import Fastify, { type FastifyError, type FastifyRequest } from 'fastify';
import type { AiProvider } from './ai/provider.ts';
import type { Db } from './db.ts';
import { DEFAULT_AI_DAILY_QUOTA, DEFAULT_SESSION_TIMEOUT_MINUTES, MAX_AI_DAILY_QUOTA, type CurrentUser, type Role } from './domain.ts';
import { AppError, errors } from './errors.ts';
import { createRepo, type Repo } from './repo.ts';
import { adminRoutes } from './routes/admin.ts';
import { AUTH_COOKIE, authRoutes } from './routes/auth.ts';
import { bankRoutes } from './routes/banks.ts';
import { campRoutes } from './routes/camps.ts';
import { materialRoutes } from './routes/materials.ts';
import { noteRoutes } from './routes/notes.ts';
import { revisionRoutes } from './routes/revisions.ts';
import { sessionRoutes } from './routes/sessions.ts';
import { statsRoutes } from './routes/stats.ts';

declare module 'fastify' {
  interface FastifyInstance {
    db: Db;
    repo: Repo;
    ai: AiProvider;
    settings: { adminEmails: string[]; sessionTimeoutMinutes: number; advanceRateLimit: number };
    authenticate: (request: FastifyRequest) => Promise<void>;
    requireRole: (...roles: Role[]) => (request: FastifyRequest) => Promise<void>;
  }
  interface FastifyRequest {
    currentUser: CurrentUser;
  }
}

declare module '@fastify/jwt' {
  interface FastifyJWT {
    payload: { sub: string };
    user: { sub: string };
  }
}

export interface AppOptions {
  db: Db;
  ai: AiProvider;
  jwtSecret: string;
  secureCookies?: boolean;
  logger?: boolean;
  aiDailyQuota?: number;
  sessionTimeoutMinutes?: number;
  adminEmails?: string[];
  /** 登录、注册每分钟允许的次数（按 IP） */
  authRateLimit?: number;
  advanceRateLimit?: number;
  trustedProxyHops?: number;
}

export async function buildApp(opts: AppOptions) {
  const aiDailyQuota = opts.aiDailyQuota ?? DEFAULT_AI_DAILY_QUOTA;
  if (!Number.isInteger(aiDailyQuota) || aiDailyQuota < 0 || aiDailyQuota > MAX_AI_DAILY_QUOTA) {
    throw new Error(`AI_DAILY_QUOTA must be an integer between 0 and ${MAX_AI_DAILY_QUOTA}`);
  }
  const sessionTimeoutMinutes = opts.sessionTimeoutMinutes ?? DEFAULT_SESSION_TIMEOUT_MINUTES;
  if (!Number.isInteger(sessionTimeoutMinutes) || sessionTimeoutMinutes < 1 || sessionTimeoutMinutes > 1440) {
    throw new Error('SESSION_TIMEOUT_MINUTES must be an integer between 1 and 1440');
  }
  const advanceRateLimit = opts.advanceRateLimit ?? 20;
  if (!Number.isInteger(advanceRateLimit) || advanceRateLimit < 1) throw new Error('Invalid ADVANCE_RATE_LIMIT');
  const trustedProxyHops = opts.trustedProxyHops ?? 0;
  if (!Number.isInteger(trustedProxyHops) || trustedProxyHops < 0) throw new Error('Invalid TRUSTED_PROXY_HOPS');
  const app = Fastify({
    logger: opts.logger ?? false,
    genReqId: () => `req-${crypto.randomUUID().slice(0, 8)}`,
    bodyLimit: 64 * 1024,
    trustProxy: trustedProxyHops ? (_address, hop) => hop < trustedProxyHops : false,
  });

  app.decorate('db', opts.db);
  app.decorate('repo', createRepo(opts.db, aiDailyQuota));
  app.decorate('ai', opts.ai);
  app.decorate('settings', { adminEmails: opts.adminEmails ?? [], sessionTimeoutMinutes, advanceRateLimit });
  app.decorateRequest('currentUser', null as unknown as CurrentUser);

  app.decorate('authenticate', async (request: FastifyRequest) => {
    try {
      await request.jwtVerify();
    } catch {
      throw errors.unauthorized();
    }
    const row = await app.repo.findUserById(request.user.sub);
    if (!row) throw errors.unauthorized();
    if (row.banned_at) {
      const reason = (row.ban_reason as string | null)?.trim();
      throw new AppError(403, 'ACCOUNT_BANNED', reason ? `账号已被封禁：${reason}` : '账号已被管理员封禁');
    }
    request.currentUser = { id: row.id as string, email: row.email as string, nickname: row.nickname as string, role: row.role as Role };
  });

  app.decorate('requireRole', (...roles: Role[]) => async (request: FastifyRequest) => {
    if (!roles.includes(request.currentUser.role)) throw errors.forbidden('当前账号没有这项操作的权限');
  });

  await app.register(cookie);
  await app.register(jwt, { secret: opts.jwtSecret, cookie: { cookieName: AUTH_COOKIE, signed: false } });
  await app.register(rateLimit, {
    global: false,
    errorResponseBuilder: (_request, ctx) => {
      const seconds = Math.ceil(ctx.ttl / 1000);
      const error = new AppError(429, 'TOO_MANY_REQUESTS', `操作太频繁，请 ${seconds} 秒后再试`);
      error.retryAfter = seconds;
      return error;
    },
  });

  app.setErrorHandler((err: FastifyError | AppError, request, reply) => {
    const requestId = request.id;
    if (err instanceof AppError) {
      if (err.retryAfter) reply.header('Retry-After', err.retryAfter);
      return reply.status(err.statusCode).send({ error: { code: err.code, message: err.message, details: err.details, requestId } });
    }
    if ('validation' in err && err.validation) {
      const details = err.validation.map((v) => ({ field: v.instancePath || v.params?.missingProperty || '', message: v.message }));
      return reply.status(400).send({ error: { code: 'VALIDATION_FAILED', message: '请求参数不合法', details, requestId } });
    }
    const status = err.statusCode ?? 500;
    if (status < 500) return reply.status(status).send({ error: { code: err.code ?? 'BAD_REQUEST', message: err.message, details: [], requestId } });
    request.log.error({ type: err.name, code: err.code }, 'Request failed');
    return reply.status(500).send({ error: { code: 'INTERNAL_ERROR', message: '服务器内部错误', details: [], requestId } });
  });

  app.setNotFoundHandler((request, reply) =>
    reply.status(404).send({ error: { code: 'ROUTE_NOT_FOUND', message: '接口不存在', details: [], requestId: request.id } }),
  );

  app.get('/api/health', async (request) => {
    try {
      await app.db.$client.query('SELECT 1');
    } catch {
      request.log.warn('PostgreSQL readiness check failed');
      throw new AppError(503, 'DATABASE_UNAVAILABLE', '数据库暂时不可用');
    }
    return { status: 'ok', ai: app.ai.name };
  });
  await app.register(authRoutes, { prefix: '/api', secureCookies: opts.secureCookies ?? false, rateLimit: opts.authRateLimit ?? 10 });
  await app.register(sessionRoutes, { prefix: '/api/sessions' });
  await app.register(statsRoutes, { prefix: '/api/me' });
  await app.register(bankRoutes, { prefix: '/api' });
  await app.register(campRoutes, { prefix: '/api/camps' });
  await app.register(materialRoutes, { prefix: '/api/materials' });
  await app.register(noteRoutes, { prefix: '/api/review-notes' });
  await app.register(revisionRoutes, { prefix: '/api/revisions' });
  await app.register(adminRoutes, { prefix: '/api/admin' });

  return app;
}
