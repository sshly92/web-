import cookie from '@fastify/cookie';
import jwt from '@fastify/jwt';
import Fastify, { type FastifyError, type FastifyRequest } from 'fastify';
import type { AiProvider } from './ai/provider.ts';
import type { Db } from './db.ts';
import { AppError, errors } from './errors.ts';
import { createRepo, type Repo } from './repo.ts';
import { AUTH_COOKIE, authRoutes } from './routes/auth.ts';
import { sessionRoutes } from './routes/sessions.ts';
import { statsRoutes } from './routes/stats.ts';

declare module 'fastify' {
  interface FastifyInstance {
    repo: Repo;
    ai: AiProvider;
    authenticate: (request: FastifyRequest) => Promise<void>;
  }
}

declare module '@fastify/jwt' {
  interface FastifyJWT {
    payload: { sub: string; role: string };
    user: { sub: string; role: string };
  }
}

export interface AppOptions {
  db: Db;
  ai: AiProvider;
  jwtSecret: string;
  secureCookies?: boolean;
  logger?: boolean;
}

export async function buildApp(opts: AppOptions) {
  const app = Fastify({
    logger: opts.logger ?? false,
    genReqId: () => `req-${crypto.randomUUID().slice(0, 8)}`,
    bodyLimit: 64 * 1024,
  });

  app.decorate('repo', createRepo(opts.db));
  app.decorate('ai', opts.ai);
  app.decorate('authenticate', async (request: FastifyRequest) => {
    try {
      await request.jwtVerify();
    } catch {
      throw errors.unauthorized();
    }
  });

  await app.register(cookie);
  await app.register(jwt, { secret: opts.jwtSecret, cookie: { cookieName: AUTH_COOKIE, signed: false } });

  app.setErrorHandler((err: FastifyError | AppError, request, reply) => {
    const requestId = request.id;
    if (err instanceof AppError)
      return reply.status(err.statusCode).send({ error: { code: err.code, message: err.message, details: err.details, requestId } });
    if ('validation' in err && err.validation) {
      const details = err.validation.map((v) => ({ field: v.instancePath || v.params?.missingProperty || '', message: v.message }));
      return reply.status(400).send({ error: { code: 'VALIDATION_FAILED', message: '请求参数不合法', details, requestId } });
    }
    const status = err.statusCode ?? 500;
    if (status < 500) return reply.status(status).send({ error: { code: err.code ?? 'BAD_REQUEST', message: err.message, details: [], requestId } });
    request.log.error(err);
    return reply.status(500).send({ error: { code: 'INTERNAL_ERROR', message: '服务器内部错误', details: [], requestId } });
  });

  app.setNotFoundHandler((request, reply) =>
    reply.status(404).send({ error: { code: 'ROUTE_NOT_FOUND', message: '接口不存在', details: [], requestId: request.id } }),
  );

  app.get('/api/health', async () => ({ status: 'ok', ai: app.ai.name }));
  await app.register(authRoutes, { prefix: '/api', secureCookies: opts.secureCookies ?? false });
  await app.register(sessionRoutes, { prefix: '/api/sessions' });
  await app.register(statsRoutes, { prefix: '/api/me' });

  return app;
}
