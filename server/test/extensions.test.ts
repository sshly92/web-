import assert from 'node:assert/strict';
import { beforeEach, describe, it } from 'node:test';
import { MockAiProvider } from '../src/ai/mock.ts';
import { buildApp, type AppOptions } from '../src/app.ts';
import { testDatabase } from './postgres.ts';

type App = Awaited<ReturnType<typeof buildApp>>;
type Auth = { cookie: string; id: string };

const ADMIN = 'admin@example.com';

async function setup(opts: Partial<AppOptions> = {}) {
  const db = opts.db ?? (await testDatabase()).db;
  return buildApp({ ai: new MockAiProvider(), jwtSecret: 'test-secret', adminEmails: [ADMIN], ...opts, db });
}

async function register(app: App, email: string, nickname = email.split('@')[0]): Promise<Auth> {
  const res = await app.inject({ method: 'POST', url: '/api/auth/register', payload: { email, password: 'password123', nickname } });
  assert.equal(res.statusCode, 201, res.body);
  return { cookie: `mm_token=${res.cookies.find((c) => c.name === 'mm_token')!.value}`, id: res.json().id };
}

function call(app: App, auth: Auth | null, method: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE', url: string, payload?: object) {
  return app.inject({ method, url, headers: auth ? { cookie: auth.cookie } : {}, ...(payload ? { payload } : {}) });
}

describe('public bank batch import & admin ban / usage trend', () => {
  let app: App;
  let admin: Auth;
  let coach: Auth;
  let student: Auth;

  beforeEach(async () => {
    app = await setup();
    admin = await register(app, ADMIN, '管理员');
    coach = await register(app, 'coach@example.com', '教练');
    student = await register(app, 'stu@example.com', '学员');
    await call(app, admin, 'PATCH', `/api/admin/users/${coach.id}`, { role: 'coach' });
  });

  it('batch-imports questions atomically and lets students browse approved public banks without keyPoints', async () => {
    const bank = (await call(app, coach, 'POST', '/api/banks', { name: '前端高频题库', scene: 'tech', visibility: 'public' })).json();
    assert.equal(bank.reviewStatus, 'pending');

    // Batch import 3 questions
    const batch = await call(app, coach, 'POST', `/api/banks/${bank.id}/questions/batch`, {
      items: [
        { content: '请解释浏览器事件循环的宏任务与微任务。', difficulty: 'junior', keyPoints: ['微任务优先', '渲染时机'] },
        { content: 'Angular Signals 的依赖追踪是如何工作的？', difficulty: 'middle', keyPoints: ['响应式图', '惰性求值'] },
        { content: '如何定位和治理大型单页应用的内存泄漏？', difficulty: 'senior', keyPoints: ['堆快照', '事件监听清理'] },
      ],
    });
    assert.equal(batch.statusCode, 201, batch.body);
    assert.equal(batch.json().added, 3);

    // Student cannot batch-import (403)
    const stuBatch = await call(app, student, 'POST', `/api/banks/${bank.id}/questions/batch`, {
      items: [{ content: '越权添加的题目内容' }],
    });
    assert.equal(stuBatch.statusCode, 403);

    // Approve bank so students can browse it
    assert.equal((await call(app, admin, 'PATCH', `/api/admin/banks/${bank.id}/review`, { decision: 'approved' })).statusCode, 200);

    // Student sees bank in public list and can inspect questions without keyPoints
    const publicList = (await call(app, student, 'GET', '/api/banks?scope=public&scene=tech')).json();
    assert.equal(publicList.items.length, 1);
    assert.equal(publicList.items[0].questionCount, 3);

    const detail = (await call(app, student, 'GET', `/api/banks/${bank.id}`)).json();
    assert.equal(detail.questions.length, 3);
    assert.deepEqual(detail.questions[0].keyPoints, []);

    // Capacity overflow (48 more > 50 total) is rejected atomically with 409
    const overflow = await call(app, coach, 'POST', `/api/banks/${bank.id}/questions/batch`, {
      items: Array.from({ length: 48 }, (_, i) => ({ content: `补充题目编号 ${i + 1}：请展开说明原理` })),
    });
    assert.equal(overflow.statusCode, 409);
    assert.equal(overflow.json().error.code, 'BANK_FULL');
  });

  it('bans and unbans users with immediate revocation, audit logging, and 14-day AI usage trend', async () => {
    // Self-ban is rejected
    const selfBan = await call(app, admin, 'PATCH', `/api/admin/users/${admin.id}`, { banned: true, banReason: '误操作' });
    assert.equal(selfBan.statusCode, 409);
    assert.equal(selfBan.json().error.code, 'CANNOT_BAN_SELF');

    // Student makes 1 AI call so today's trend has non-zero usage
    const sess = (await call(app, student, 'POST', '/api/sessions', { scene: 'tech', position: '测试', difficulty: 'junior', questionCount: 3 })).json();
    await call(app, student, 'POST', `/api/sessions/${sess.id}/advance`, {});

    // Admin bans student
    const banned = await call(app, admin, 'PATCH', `/api/admin/users/${student.id}`, { banned: true, banReason: '违规刷接口' });
    assert.equal(banned.statusCode, 200, banned.body);
    assert.ok(banned.json().bannedAt);
    assert.equal(banned.json().banReason, '违规刷接口');

    // Existing JWT is revoked immediately (403 ACCOUNT_BANNED)
    const meBanned = await call(app, student, 'GET', '/api/me');
    assert.equal(meBanned.statusCode, 403);
    assert.equal(meBanned.json().error.code, 'ACCOUNT_BANNED');

    // Login is also blocked
    const loginBanned = await call(app, null, 'POST', '/api/auth/login', { email: 'stu@example.com', password: 'password123' });
    assert.equal(loginBanned.statusCode, 403);
    assert.equal(loginBanned.json().error.code, 'ACCOUNT_BANNED');

    // Overview returns 14-day AI usage trend with today's call reflected
    const overview = (await call(app, admin, 'GET', '/api/admin/overview')).json();
    assert.equal(overview.aiUsageTrend.length, 14);
    assert.equal(overview.aiUsageTrend[13].calls, 1);
    assert.equal(overview.aiUsageTrend[13].activeUsers, 1);

    // Unban restores access and logs audit entry
    const unbanned = await call(app, admin, 'PATCH', `/api/admin/users/${student.id}`, { banned: false });
    assert.equal(unbanned.statusCode, 200);
    assert.equal(unbanned.json().bannedAt, null);
    assert.equal((await call(app, student, 'GET', '/api/me')).statusCode, 200);

    const logs = (await call(app, admin, 'GET', '/api/admin/audit-logs')).json().items;
    assert.ok(logs.some((l: { action: string }) => l.action === 'user.ban'));
    assert.ok(logs.some((l: { action: string }) => l.action === 'user.unban'));
  });
});
