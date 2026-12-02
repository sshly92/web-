import type { FastifyInstance, FastifyReply } from 'fastify';
import { isUniqueViolation, now } from '../db.ts';
import { AppError, errors } from '../errors.ts';
import { hashPassword, verifyPassword } from '../password.ts';
import { toUser } from '../repo.ts';
import { loginBody, registerBody, userSchema } from '../schemas.ts';

export const AUTH_COOKIE = 'mm_token';
const SEVEN_DAYS = 7 * 24 * 3600;

export async function authRoutes(app: FastifyInstance, opts: { secureCookies: boolean }) {
  const setSession = async (reply: FastifyReply, user: { id: string; role: string }) => {
    const token = await reply.jwtSign({ sub: user.id, role: user.role }, { expiresIn: SEVEN_DAYS });
    reply.setCookie(AUTH_COOKIE, token, {
      httpOnly: true,
      sameSite: 'lax',
      secure: opts.secureCookies,
      path: '/',
      maxAge: SEVEN_DAYS,
    });
  };

  app.post<{ Body: { email: string; password: string; nickname: string } }>(
    '/auth/register',
    { schema: { body: registerBody, response: { 201: userSchema } } },
    async (request, reply) => {
      const email = request.body.email.trim().toLowerCase();
      const user = { id: crypto.randomUUID(), email, nickname: request.body.nickname.trim(), createdAt: now() };
      try {
        app.repo.insertUser({ ...user, passwordHash: await hashPassword(request.body.password) });
      } catch (err) {
        if (isUniqueViolation(err)) throw errors.conflict('EMAIL_TAKEN', '该邮箱已注册，请直接登录');
        throw err;
      }
      await setSession(reply, { id: user.id, role: 'student' });
      return reply.status(201).send({ ...user, role: 'student' });
    },
  );

  app.post<{ Body: { email: string; password: string } }>(
    '/auth/login',
    { schema: { body: loginBody, response: { 200: userSchema } } },
    async (request, reply) => {
      const row = app.repo.findUserByEmail(request.body.email.trim().toLowerCase());
      const ok = row && (await verifyPassword(request.body.password, row.password_hash as string));
      if (!row || !ok) throw new AppError(401, 'INVALID_CREDENTIALS', '邮箱或密码不正确');
      const user = toUser(row);
      await setSession(reply, user);
      return user;
    },
  );

  app.post('/auth/logout', async (_request, reply) => {
    reply.clearCookie(AUTH_COOKIE, { path: '/' });
    return reply.status(204).send();
  });

  app.get('/me', { preHandler: app.authenticate, schema: { response: { 200: userSchema } } }, async (request) => {
    const row = app.repo.findUserById(request.user.sub);
    if (!row) throw errors.unauthorized();
    return toUser(row);
  });
}
