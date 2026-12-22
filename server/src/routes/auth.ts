import type { FastifyInstance, FastifyReply } from 'fastify';
import { isUniqueViolation, now } from '../db.ts';
import type { Role } from '../domain.ts';
import { AppError, errors } from '../errors.ts';
import { hashPassword, verifyPassword } from '../password.ts';
import { toUser } from '../repo.ts';
import { changePasswordBody, loginBody, registerBody, updateProfileBody, userSchema } from '../schemas.ts';

export const AUTH_COOKIE = 'mm_token';
const SEVEN_DAYS = 7 * 24 * 3600;

export async function authRoutes(app: FastifyInstance, opts: { secureCookies: boolean; rateLimit: number }) {
  const limited = { rateLimit: { max: opts.rateLimit, timeWindow: '1 minute' } };

  const setSession = async (reply: FastifyReply, userId: string) => {
    const token = await reply.jwtSign({ sub: userId }, { expiresIn: SEVEN_DAYS });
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
    { config: limited, schema: { body: registerBody, response: { 201: userSchema } } },
    async (request, reply) => {
      const email = request.body.email.trim().toLowerCase();
      const role: Role = app.settings.adminEmails.includes(email) ? 'admin' : 'student';
      const user = { id: crypto.randomUUID(), email, nickname: request.body.nickname.trim(), role, createdAt: now() };
      try {
        await app.repo.insertUser({ ...user, passwordHash: await hashPassword(request.body.password) });
      } catch (err) {
        if (isUniqueViolation(err, 'users_email_unique')) throw errors.conflict('EMAIL_TAKEN', '该邮箱已注册，请直接登录');
        throw err;
      }
      await setSession(reply, user.id);
      return reply.status(201).send({ ...user, targetPosition: null });
    },
  );

  app.post<{ Body: { email: string; password: string } }>(
    '/auth/login',
    { config: limited, schema: { body: loginBody, response: { 200: userSchema } } },
    async (request, reply) => {
      const row = await app.repo.findUserByEmail(request.body.email.trim().toLowerCase());
      const ok = row && (await verifyPassword(request.body.password, row.password_hash as string));
      if (!row || !ok) throw new AppError(401, 'INVALID_CREDENTIALS', '邮箱或密码不正确');
      if (row.banned_at) {
        const reason = (row.ban_reason as string | null)?.trim();
        throw new AppError(403, 'ACCOUNT_BANNED', reason ? `账号已被封禁：${reason}` : '账号已被管理员封禁');
      }
      await setSession(reply, row.id as string);
      return toUser(row);
    },
  );

  app.post('/auth/logout', async (_request, reply) => {
    reply.clearCookie(AUTH_COOKIE, { path: '/' });
    return reply.status(204).send();
  });

  app.get('/me', { preHandler: app.authenticate, schema: { response: { 200: userSchema } } }, async (request) =>
    toUser((await app.repo.findUserById(request.currentUser.id))!),
  );

  app.patch<{ Body: { nickname?: string; targetPosition?: string | null } }>(
    '/me',
    { preHandler: app.authenticate, schema: { body: updateProfileBody, response: { 200: userSchema } } },
    async (request) => {
      const { nickname, targetPosition } = request.body;
      await app.repo.updateProfile(request.currentUser.id, {
        nickname: nickname?.trim(),
        targetPosition: targetPosition === undefined ? undefined : targetPosition?.trim() || null,
      });
      return toUser((await app.repo.findUserById(request.currentUser.id))!);
    },
  );

  app.put<{ Body: { currentPassword: string; newPassword: string } }>(
    '/me/password',
    { preHandler: app.authenticate, config: limited, schema: { body: changePasswordBody } },
    async (request, reply) => {
      const row = (await app.repo.findUserById(request.currentUser.id))!;
      if (!(await verifyPassword(request.body.currentPassword, row.password_hash as string)))
        throw errors.badRequest('WRONG_PASSWORD', '当前密码不正确');
      await app.repo.updatePassword(row.id as string, await hashPassword(request.body.newPassword));
      return reply.status(204).send();
    },
  );
}
