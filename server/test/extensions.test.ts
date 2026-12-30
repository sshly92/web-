import assert from 'node:assert/strict';
import { beforeEach, describe, it } from 'node:test';
import { MockAiProvider } from '../src/ai/mock.ts';
import { buildApp, type AppOptions } from '../src/app.ts';
import { studyFor } from '../src/official/study-index.ts';
import type { toBank } from '../src/routes/banks.ts';
import { testDatabase } from './postgres.ts';

type App = Awaited<ReturnType<typeof buildApp>>;
type Auth = { cookie: string; id: string };
type Bank = ReturnType<typeof toBank>;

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

  it('lists ten official banks by scene with 400 unique questions and hides the rubrics from students', async () => {
    const url = '/api/banks?scope=public';
    assert.equal((await call(app, null, 'GET', url)).statusCode, 401);
    const banks: Bank[] = (await call(app, student, 'GET', url)).json().items;
    assert.equal(banks.length, 10);
    assert.equal(new Set(banks.map(b => b.id)).size, 10);
    for (const [scene, count] of Object.entries({ tech: 6, hr: 2, defense: 2 })) {
      const filtered: Bank[] = (await call(app, student, 'GET', `${url}&scene=${scene}`)).json().items;
      assert.equal(filtered.length, count);
      assert.deepEqual(filtered, banks.filter(b => b.scene === scene));
    }
    const prompts = new Set<string>();
    const allPoints = new Set<string>();
    for (const bank of banks) {
      assert.equal(bank.isOfficial, true);
      assert.equal(bank.isMine, false);
      assert.equal(bank.ownerNickname, 'MockMate');
      assert.equal(bank.visibility, 'public');
      assert.equal(bank.reviewStatus, 'approved');
      assert.equal(bank.questionCount, 40);
      const path = `/api/banks/${bank.id}`;
      const questions = (await call(app, student, 'GET', path)).json().questions;
      const reviewed = (await call(app, admin, 'GET', path)).json().questions;
      assert.equal(questions.length, 40);
      assert.equal(reviewed.length, 40);
      const levels: Record<string, number> = { junior: 0, middle: 0, senior: 0 };
      for (const [index, question] of questions.entries()) {
        levels[question.difficulty]++;
        assert.ok(question.content.endsWith('？') && question.content.length <= 300);
        prompts.add(question.content.trim());
        assert.deepEqual(question.keyPoints, []);
        assert.equal(reviewed[index].id, question.id);
        const points: string[] = reviewed[index].keyPoints;
        assert.equal(points.length, 3);
        assert.equal(new Set(points.map(p => p.trim())).size, 3);
        assert.ok(points.every(p => p.trim().length > 0 && p.length <= 60));
        for (const point of points) allPoints.add(point.trim());
      }
      assert.deepEqual(levels, { junior: 12, middle: 16, senior: 12 });
    }
    assert.equal(prompts.size, 400);
    assert.equal(allPoints.size, 1200);
  });

  it('serves all 400 distinct study guides on demand and never includes them in question lists', async () => {
    const path = (id: string) => `/api/questions/${id}/study`;
    const sample = path('official-01-frontend-1-01');
    assert.equal((await call(app, null, 'GET', sample)).statusCode, 401);
    assert.equal((await call(app, student, 'GET', path('missing'))).statusCode, 404);
    const custom = (await call(app, coach, 'POST', '/api/banks', { name: '自建题库', scene: 'tech' })).json();
    const added = await call(app, coach, 'POST', `/api/banks/${custom.id}/questions`, {
      content: '如何校验表单输入？', keyPoints: ['教练私有要点'],
    });
    assert.equal(added.statusCode, 201);
    for (const actor of [coach, admin, student]) {
      const res = await call(app, actor, 'GET', path(added.json().id));
      assert.equal(res.statusCode, 404);
      assert.doesNotMatch(res.body, /教练私有要点/);
    }
    const banks: Bank[] = (await call(app, student, 'GET', '/api/banks?scope=public')).json().items;
    const answers = new Set<string>();
    const explanations = new Set<string>();
    for (const bank of banks) {
      const { questions } = (await call(app, student, 'GET', `/api/banks/${bank.id}`)).json();
      for (const q of questions) {
        assert.deepEqual(Object.keys(q).sort(), ['content', 'createdAt', 'difficulty', 'id', 'keyPoints']);
        const res = await call(app, student, 'GET', path(q.id));
        assert.equal(res.statusCode, 200, q.id);
        assert.match(String(res.headers['cache-control']), /no-store/);
        const guide = res.json();
        assert.deepEqual(guide, studyFor(bank.id, q.id.slice(bank.id.length + 1)));
        assert.ok(guide.answer.trim().length >= 45 && guide.explanation.trim().length >= 25, q.id);
        assert.notEqual(guide.answer, guide.explanation);
        assert.notEqual(guide.answer, q.content);
        assert.ok(guide.source.title.trim().length > 4);
        const url = new URL(guide.source.url);
        assert.equal(url.protocol, 'https:');
        assert.ok(url.pathname.length > 1, q.id);
        answers.add(guide.answer.trim());
        explanations.add(guide.explanation.trim());
      }
    }
    assert.equal(answers.size, 400);
    assert.equal(explanations.size, 400);
  });

  it('takes each official bank through three matching questions, follow-ups and a five-dimension report', async () => {
    const banks: Bank[] = (await call(app, student, 'GET', '/api/banks?scope=public')).json().items;
    assert.equal(banks.length, 10);
    // Two interviews per learner stay within the normal per-minute advance limit.
    let learner = student;
    for (const [i, bank] of banks.entries()) {
      if (i > 0 && i % 2 === 0) learner = await register(app, `learner${i}@example.com`);
      const difficulty = ['junior', 'middle', 'senior'][i % 3];
      const questions: { content: string; difficulty: string }[] =
        (await call(app, learner, 'GET', `/api/banks/${bank.id}`)).json().questions;
      const available = questions.filter(q => q.difficulty === difficulty);
      const created = await call(app, learner, 'POST', '/api/sessions', {
        scene: bank.scene, position: bank.suggestedPosition ?? '软件工程师', questionCount: 3, difficulty, bankId: bank.id,
      });
      assert.equal(created.statusCode, 201, bank.name);
      assert.doesNotMatch(created.body, /"(?:study|explanation|keyPoints|source)":/);
      const path = '/api/sessions/' + created.json().id;
      const followups = difficulty === 'senior' ? 6 : 3;
      for (let turn = 0; turn < 3 + followups + 1; turn++) {
        const payload = turn ? { answer: '首先明确需求，通过对照实验进一步验证结果。' } : {};
        const stream = await call(app, learner, 'POST', path + '/advance', payload);
        assert.match(stream.body, /event: delta/);
        assert.match(stream.body, /event: done/);
        assert.doesNotMatch(stream.body, /"(?:study|explanation|keyPoints|source)":/);
      }
      const { turns, status } = (await call(app, learner, 'GET', path)).json();
      assert.equal(status, 'evaluating');
      const asked = new Set<string>();
      for (const turn of turns) {
        if (turn.kind !== 'question') continue;
        const source = available.find(q => turn.content.includes(q.content));
        assert.ok(source, bank.name);
        asked.add(source.content);
      }
      assert.equal(asked.size, 3);
      assert.equal(turns.filter((t: { kind: string }) => t.kind === 'followup').length, followups);
      const report = await call(app, learner, 'POST', path + '/report');
      assert.equal(report.statusCode, 201);
      assert.equal(report.json().dimensions.length, 5);
      assert.equal(report.json().items.length, 3);
    }
  });

  it('protects official banks and questions from edits by coaches and administrators', async () => {
    const { items } = (await call(app, coach, 'GET', '/api/banks?scope=available')).json();
    const path = `/api/banks/${items[0].id}`;
    const original = (await call(app, admin, 'GET', path)).json();
    assert.equal(original.isOfficial, true);
    const questionPath = `/api/questions/${original.questions[0].id}`;
    const item = { content: '这道题不能写入官方题库' };
    for (const actor of [coach, admin]) {
      assert.equal((await call(app, actor, 'PATCH', path, { name: '更改名称' })).statusCode, 403);
      assert.equal((await call(app, actor, 'POST', `${path}/questions`, item)).statusCode, 403);
      assert.equal((await call(app, actor, 'POST', `${path}/questions/batch`, { items: [item] })).statusCode, 403);
      assert.equal((await call(app, actor, 'PATCH', questionPath, item)).statusCode, 403);
      assert.equal((await call(app, actor, 'DELETE', questionPath)).statusCode, 403);
      assert.equal((await call(app, actor, 'DELETE', path)).statusCode, 403);
    }
    assert.deepEqual((await call(app, admin, 'GET', path)).json(), original);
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
    const publicList: Bank[] = (await call(app, student, 'GET', '/api/banks?scope=public&scene=tech')).json().items;
    const coachBanks = publicList.filter(b => !b.isOfficial);
    assert.equal(coachBanks.length, 1);
    assert.equal(coachBanks[0].id, bank.id);
    assert.equal(coachBanks[0].questionCount, 3);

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
