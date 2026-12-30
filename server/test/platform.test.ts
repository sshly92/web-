import assert from 'node:assert/strict';
import { beforeEach, describe, it } from 'node:test';
import { sql } from 'drizzle-orm';
import { MockAiProvider } from '../src/ai/mock.ts';
import type { AiProvider } from '../src/ai/provider.ts';
import { buildApp, type AppOptions } from '../src/app.ts';
import { migrateDb, openDb } from '../src/db.ts';
import { MAX_UPLOAD_BYTES } from '../src/materials/parse.ts';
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

/** 一路回答到面试结束并生成报告 */
async function completeInterview(app: App, auth: Auth, sessionId: string) {
  const answer = '首先我会确认问题范围，比如通过监控看到接口 P99 从 100ms 升到 3000ms，然后逐层排查，最终定位并修复。';
  await call(app, auth, 'POST', `/api/sessions/${sessionId}/advance`, {});
  for (let i = 0; i < 20; i++) {
    const res = await call(app, auth, 'POST', `/api/sessions/${sessionId}/advance`, { answer });
    if (res.payload.includes('"kind":"closing"')) break;
  }
  const report = await call(app, auth, 'POST', `/api/sessions/${sessionId}/report`);
  assert.equal(report.statusCode, 201, report.body);
  return report.json();
}

describe('roles and admin', () => {
  let app: App;
  let admin: Auth;
  let student: Auth;
  beforeEach(async () => {
    app = await setup();
    admin = await register(app, ADMIN);
    student = await register(app, 'stu@example.com');
  });

  it('bootstraps admins by email and lets them promote coaches', async () => {
    assert.equal((await call(app, admin, 'GET', '/api/me')).json().role, 'admin');
    assert.equal((await call(app, student, 'GET', '/api/admin/overview')).statusCode, 403);

    const promote = await call(app, admin, 'PATCH', `/api/admin/users/${student.id}`, { role: 'coach' });
    assert.equal(promote.json().role, 'coach');
    // 角色在下一次请求立即生效，无需重新登录
    assert.equal((await call(app, student, 'POST', '/api/banks', { name: '前端题库', scene: 'tech' })).statusCode, 201);

    assert.equal((await call(app, admin, 'PATCH', `/api/admin/users/${admin.id}`, { role: 'student' })).statusCode, 409);
    const logs = await call(app, admin, 'GET', '/api/admin/audit-logs');
    assert.equal(logs.json().items[0].action, 'user.role');

    const users = await call(app, admin, 'GET', '/api/admin/users?q=stu');
    assert.equal(users.json().total, 1);
  });

  it('updates profile and password', async () => {
    const patched = await call(app, student, 'PATCH', '/api/me', { nickname: '新名字', targetPosition: '前端开发' });
    assert.equal(patched.json().nickname, '新名字');
    assert.equal(patched.json().targetPosition, '前端开发');
    const wrong = await call(app, student, 'PUT', '/api/me/password', { currentPassword: 'nope', newPassword: 'newpassword1' });
    assert.equal(wrong.statusCode, 400);
    assert.equal((await call(app, student, 'PUT', '/api/me/password', { currentPassword: 'password123', newPassword: 'newpassword1' })).statusCode, 204);
    const login = await call(app, null, 'POST', '/api/auth/login', { email: 'stu@example.com', password: 'newpassword1' });
    assert.equal(login.statusCode, 200);
  });
});

describe('question banks', () => {
  let app: App;
  let admin: Auth;
  let coach: Auth;
  let student: Auth;
  let bankId: string;
  const questions = ['请解释事件循环中宏任务和微任务的区别。', '说说 Angular Signals 和 RxJS 各自适合什么场景。', '浏览器从输入 URL 到页面渲染经历了哪些步骤？'];

  beforeEach(async () => {
    app = await setup();
    admin = await register(app, ADMIN);
    coach = await register(app, 'coach@example.com');
    student = await register(app, 'stu@example.com');
    await call(app, admin, 'PATCH', `/api/admin/users/${coach.id}`, { role: 'coach' });
    bankId = (await call(app, coach, 'POST', '/api/banks', { name: '前端基础', scene: 'tech' })).json().id;
    for (const content of questions)
      await call(app, coach, 'POST', `/api/banks/${bankId}/questions`, { content, keyPoints: ['要点'], difficulty: 'junior' });
  });

  it('keeps private banks private and requires review before going public', async () => {
    assert.equal((await call(app, student, 'POST', '/api/banks', { name: 'x', scene: 'tech' })).statusCode, 403);
    assert.equal((await call(app, student, 'GET', `/api/banks/${bankId}`)).statusCode, 403);

    const pub = await call(app, coach, 'PATCH', `/api/banks/${bankId}`, { visibility: 'public' });
    assert.equal(pub.json().reviewStatus, 'pending');
    const visible = (await call(app, student, 'GET', '/api/banks?scope=public')).json().items;
    assert.equal(visible.some((b: { id: string }) => b.id === bankId), false);
    assert.ok(visible.every((b: { isOfficial: boolean }) => b.isOfficial));

    const pending = (await call(app, admin, 'GET', '/api/admin/overview')).json().pendingBanks;
    assert.equal(pending[0].id, bankId);
    assert.equal((await call(app, admin, 'PATCH', `/api/admin/banks/${bankId}/review`, { decision: 'approved' })).statusCode, 200);
    assert.equal((await call(app, admin, 'PATCH', `/api/admin/banks/${bankId}/review`, { decision: 'approved' })).statusCode, 409);

    const detail = await call(app, student, 'GET', `/api/banks/${bankId}`);
    assert.equal(detail.statusCode, 200);
    assert.equal(detail.json().questions.length, 3);
    assert.deepEqual(detail.json().questions[0].keyPoints, [], 'key points are hidden from non-owners');

    // 教练再改题目，题库回到待审核
    const qid = detail.json().questions[0].id;
    await call(app, coach, 'PATCH', `/api/questions/${qid}`, { content: '修改后的题目内容' });
    assert.equal((await call(app, coach, 'GET', `/api/banks/${bankId}`)).json().reviewStatus, 'pending');
    assert.equal((await call(app, student, 'PATCH', `/api/questions/${qid}`, { content: '学生不能改' })).statusCode, 403);
  });

  it('keeps official banks stable and preserves private coach data across repeated migrations', async () => {
    const publicUrl = '/api/banks?scope=public';
    const privateUrl = `/api/banks/${bankId}`;
    const official = (await call(app, student, 'GET', publicUrl)).json().items;
    assert.equal(official.length, 10);
    const own = (await call(app, coach, 'GET', privateUrl)).json();
    assert.equal(own.isOfficial, false);
    assert.equal(own.questions.length, questions.length);
    const sampleUrl = `/api/banks/${official[0].id}`;
    const original = (await call(app, admin, 'GET', sampleUrl)).json();
    const questionId = original.questions[0].id;
    const studyUrl = `/api/questions/${questionId}/study`;
    const guide = (await call(app, student, 'GET', studyUrl)).json();
    assert.ok(guide.answer);
    await app.db.execute(sql`UPDATE questions SET study = NULL WHERE id = ${questionId}`);
    assert.equal((await call(app, student, 'GET', studyUrl)).statusCode, 404);
    await migrateDb(app.db);
    assert.deepEqual((await call(app, student, 'GET', studyUrl)).json(), guide);
    await migrateDb(app.db);
    assert.deepEqual((await call(app, student, 'GET', studyUrl)).json(), guide);
    assert.deepEqual((await call(app, student, 'GET', publicUrl)).json().items, official);
    assert.deepEqual((await call(app, admin, 'GET', sampleUrl)).json(), original);
    assert.deepEqual((await call(app, coach, 'GET', privateUrl)).json(), own);
    const mine = (await call(app, coach, 'GET', '/api/banks?scope=mine')).json().items;
    assert.deepEqual(mine.map((bank: { id: string }) => bank.id), [bankId]);
    assert.equal((await call(app, student, 'GET', privateUrl)).statusCode, 403);
  });

  it('rejects mismatched scenes and asks questions of the selected difficulty from the official bank', async () => {
    const banks = (await call(app, student, 'GET', '/api/banks?scope=available&scene=tech')).json().items;
    const bank = banks.find((b: { isOfficial: boolean }) => b.isOfficial);
    assert.ok(bank);
    const detail = (await call(app, student, 'GET', `/api/banks/${bank.id}`)).json();
    const config = { bankId: bank.id, scene: bank.scene, position: bank.suggestedPosition, difficulty: 'senior', questionCount: 8 };
    const mismatch = await call(app, student, 'POST', '/api/sessions', { ...config, scene: 'hr' });
    assert.equal(mismatch.statusCode, 400);
    assert.equal(mismatch.json().error.code, 'BANK_SCENE_MISMATCH');

    const response = await call(app, student, 'POST', '/api/sessions', config);
    assert.equal(response.statusCode, 201, response.body);
    const session = response.json();
    assert.equal(session.bankId, bank.id);
    assert.equal(session.plannedQuestions, config.questionCount);
    assert.equal(session.questionPlan, undefined);
    const plan = (await app.repo.getSession(session.id))!.questionPlan;
    assert.equal(new Set(plan).size, config.questionCount);
    for (const prompt of plan) {
      assert.ok(detail.questions.some((q: { difficulty: string; content: string }) =>
        q.difficulty === config.difficulty && q.content === prompt), prompt);
    }
    const path = `/api/sessions/${session.id}`;
    const first = await call(app, student, 'POST', `${path}/advance`, {});
    assert.equal(first.statusCode, 200);
    assert.match(first.payload, /event: done/);
    const asked = (await call(app, student, 'GET', path)).json().turns[0].content;
    assert.ok(asked.includes(plan[0]), asked);
  });

  it('draws main questions from the bank', async () => {
    const s = await call(app, coach, 'POST', '/api/sessions', { scene: 'tech', position: '前端', difficulty: 'junior', questionCount: 3, bankId });
    assert.equal(s.statusCode, 201);
    assert.equal(s.json().plannedQuestions, 3);
    assert.equal((await call(app, coach, 'POST', `/api/sessions/${s.json().id}/advance`, {})).statusCode, 200);
    const detail = await call(app, coach, 'GET', `/api/sessions/${s.json().id}`);
    const asked = detail.json().turns[0].content as string;
    assert.ok(questions.some((q) => asked.includes(q)), asked);
  });
});

describe('training camps', () => {
  let app: App;
  let admin: Auth;
  let coach: Auth;
  let student: Auth;
  let outsider: Auth;
  let campId: string;
  let inviteCode: string;

  beforeEach(async () => {
    app = await setup();
    admin = await register(app, ADMIN);
    coach = await register(app, 'coach@example.com');
    student = await register(app, 'stu@example.com');
    outsider = await register(app, 'out@example.com');
    await call(app, admin, 'PATCH', `/api/admin/users/${coach.id}`, { role: 'coach' });
    const camp = await call(app, coach, 'POST', '/api/camps', { name: '秋招冲刺营' });
    assert.equal(camp.statusCode, 201);
    campId = camp.json().id;
    inviteCode = camp.json().inviteCode;
  });

  it('uses official banks for camp assignments and rechecks withdrawn banks before drawing', async () => {
    await call(app, student, 'POST', '/api/camps/join', { inviteCode });
    const assign = (bankId: string, scene = 'tech') => call(app, coach, 'POST', `/api/camps/${campId}/assignments`, {
      title: '指定题库练习', scene, bankId, position: '前端开发', difficulty: 'junior', questionCount: 3,
    });
    const start = (assignmentId: string) => call(app, student, 'POST', '/api/sessions', { assignmentId });
    const bank = (await call(app, admin, 'POST', '/api/banks', { name: '共享库', scene: 'tech', visibility: 'public' })).json();
    const shared = await assign(bank.id);
    assert.equal(shared.statusCode, 201);
    await call(app, admin, 'PATCH', `/api/banks/${bank.id}`, { visibility: 'private' });
    assert.equal((await start(shared.json().id)).statusCode, 403);
    const own = (await call(app, coach, 'POST', '/api/banks', { name: '本营私有库', scene: 'tech' })).json();
    const internal = await assign(own.id);
    assert.equal(internal.statusCode, 201);
    const attempt = await start(internal.json().id);
    assert.equal(attempt.statusCode, 201);
    await call(app, student, 'PATCH', `/api/sessions/${attempt.json().id}`, { action: 'cancel' });
    await call(app, coach, 'PATCH', `/api/banks/${own.id}`, { scene: 'hr' });
    assert.equal((await start(internal.json().id)).json().error.code, 'BANK_SCENE_MISMATCH');

    const official = 'official-01-frontend';
    assert.equal((await assign(official, 'hr')).json().error.code, 'BANK_SCENE_MISMATCH');
    const assignment = await assign(official);
    assert.equal(assignment.statusCode, 201);
    const session = await start(assignment.json().id);
    assert.equal(session.statusCode, 201);
    assert.equal(session.json().bankId, official);
    assert.equal(session.json().plannedQuestions, 3);
  });

  it('joins with invite code, practices an assignment, and lets the coach review it', async () => {
    assert.match(inviteCode, /^[A-Z2-9]{6}$/);
    assert.equal((await call(app, student, 'POST', '/api/camps/join', { inviteCode: 'ZZZZZZ' })).statusCode, 404);
    const joined = await call(app, student, 'POST', '/api/camps/join', { inviteCode: inviteCode.toLowerCase() });
    assert.equal(joined.statusCode, 200);
    assert.equal(joined.json().inviteCode, null, 'students do not see the invite code');
    assert.equal((await call(app, student, 'POST', '/api/camps/join', { inviteCode })).statusCode, 409);
    assert.equal((await call(app, coach, 'POST', '/api/camps/join', { inviteCode })).statusCode, 409);

    assert.equal((await call(app, outsider, 'GET', `/api/camps/${campId}`)).statusCode, 403);
    assert.equal((await call(app, student, 'GET', `/api/camps/${campId}/members`)).statusCode, 403);

    const assignment = await call(app, coach, 'POST', `/api/camps/${campId}/assignments`, {
      title: '第一周：项目经历',
      scene: 'tech',
      position: '后端开发',
      difficulty: 'junior',
      questionCount: 3,
    });
    assert.equal(assignment.statusCode, 201);
    const assignmentId = assignment.json().id;

    assert.equal((await call(app, outsider, 'POST', '/api/sessions', { assignmentId })).statusCode, 403);
    const session = await call(app, student, 'POST', '/api/sessions', { assignmentId });
    assert.equal(session.statusCode, 201);
    assert.equal(session.json().position, '后端开发');
    const sessionId = session.json().id;
    const report = await completeInterview(app, student, sessionId);

    const coachView = await call(app, coach, 'GET', `/api/sessions/${sessionId}`);
    assert.equal(coachView.statusCode, 200);
    assert.equal(coachView.json().access, 'coach');
    assert.equal((await call(app, outsider, 'GET', `/api/sessions/${sessionId}/report`)).statusCode, 403);
    // 教练只能看，不能替学员答题
    assert.equal((await call(app, coach, 'POST', `/api/sessions/${sessionId}/advance`, { answer: 'x' })).statusCode, 403);
    assert.equal((await call(app, student, 'PATCH', `/api/sessions/${sessionId}/report`, { coachComment: '自评' })).statusCode, 403);

    const commented = await call(app, coach, 'PATCH', `/api/sessions/${sessionId}/report`, { coachComment: '结构清楚，下次补充数据。' });
    assert.equal(commented.json().coachComment, '结构清楚，下次补充数据。');
    assert.equal((await call(app, student, 'GET', `/api/sessions/${sessionId}/report`)).json().coachComment, '结构清楚，下次补充数据。');

    const members = (await call(app, coach, 'GET', `/api/camps/${campId}/members`)).json().items;
    assert.equal(members[0].completed, 1);
    assert.equal(members[0].bestScore, report.totalScore);
    const board = (await call(app, student, 'GET', `/api/camps/${campId}/leaderboard`)).json().items;
    assert.deepEqual([board[0].rank, board[0].isMe], [1, true]);
    const detail = (await call(app, student, 'GET', `/api/camps/${campId}`)).json();
    assert.equal(detail.assignments[0].myBest, report.totalScore);
    assert.equal((await call(app, coach, 'GET', `/api/camps/${campId}/sessions`)).json().items[0].commented, true);

    assert.equal((await call(app, student, 'DELETE', `/api/camps/${campId}/members/${student.id}`)).statusCode, 204);
    assert.equal((await call(app, student, 'GET', `/api/camps/${campId}`)).statusCode, 403);
  });
});

describe('limits', () => {
  it('limits streaming per account before consuming more AI quota and validates the answer length', async (t) => {
    const app = await setup({ advanceRateLimit: 2 });
    t.after(() => app.close());
    const a = await register(app, 'stream-limit@example.com');
    const b = await register(app, 'second-stream@example.com');
    const config = { scene: 'tech', position: '前端', difficulty: 'junior', questionCount: 3 };
    const start = async (user: Auth) => (await call(app, user, 'POST', '/api/sessions', config)).json().id;
    const first = `/api/sessions/${await start(a)}/advance`;
    const second = `/api/sessions/${await start(b)}/advance`;
    assert.equal((await call(app, a, 'POST', first, {})).statusCode, 200);
    assert.equal((await call(app, a, 'POST', first, { answer: '字'.repeat(4001) })).statusCode, 400);
    assert.equal((await call(app, a, 'POST', first, { answer: '字'.repeat(4000) })).statusCode, 200);
    const limited = await call(app, a, 'POST', first, { answer: '下一轮' });
    assert.equal(limited.statusCode, 429, limited.body);
    assert.equal(limited.json().error.code, 'TOO_MANY_REQUESTS');
    assert.ok(Number(limited.headers['retry-after']) > 0);
    assert.equal((await call(app, a, 'GET', '/api/me/stats')).json().aiQuota.used, 2);
    assert.equal((await call(app, b, 'POST', second, {})).statusCode, 200);
  });

  it('persists audited quota changes and resumes a blocked interview with the same usage', async () => {
    const { db, url } = await testDatabase();
    const app = await setup({ db, aiDailyQuota: 1 });
    let sessionId: string;
    let student: Auth;
    let admin: Auth;
    const quotaUrl = '/api/admin/ai-quota';
    try {
      admin = await register(app, ADMIN);
      student = await register(app, 'quota-student@example.com');
      assert.equal((await call(app, admin, 'GET', '/api/admin/overview')).json().aiDailyQuota, 1);
      assert.equal((await call(app, student, 'PATCH', quotaUrl, { aiDailyQuota: 2 })).statusCode, 403);
      for (const aiDailyQuota of [-1, 2.5, 1_000_001, null, false, '0']) {
        assert.equal((await call(app, admin, 'PATCH', quotaUrl, { aiDailyQuota })).statusCode, 400);
      }

      const session = await call(app, student, 'POST', '/api/sessions', { scene: 'tech', position: '前端', difficulty: 'junior', questionCount: 3 });
      assert.equal(session.statusCode, 201, session.body);
      sessionId = session.json().id;
      const advance = `/api/sessions/${sessionId}/advance`;
      assert.equal((await call(app, student, 'POST', advance, {})).statusCode, 200);
      assert.equal((await call(app, student, 'POST', advance, { answer: '这个回答会在额度恢复后提交。' })).statusCode, 429);
      assert.equal((await call(app, student, 'GET', `/api/sessions/${sessionId}`)).json().turns.length, 1);

      const pause = await call(app, admin, 'PATCH', quotaUrl, { aiDailyQuota: 0 });
      assert.deepEqual(pause.json(), { aiDailyQuota: 0 });
      const paused = await call(app, student, 'POST', advance, { answer: '等待平台恢复' });
      assert.equal(paused.statusCode, 429);
      assert.equal(paused.json().error.code, 'AI_PAUSED');
      assert.equal(paused.headers['retry-after'], undefined);

      assert.deepEqual((await call(app, admin, 'PATCH', quotaUrl, { aiDailyQuota: 3 })).json(), { aiDailyQuota: 3 });
      assert.equal((await call(app, student, 'POST', advance, { answer: '事件循环会在栈清空后处理微任务。' })).statusCode, 200);
      const { resetsAt, ...usage } = (await call(app, student, 'GET', '/api/me/stats')).json().aiQuota;
      assert.deepEqual(usage, { limit: 3, used: 2, remaining: 1 });
      const reset = new Date(resetsAt);
      assert.ok(reset.getTime() > Date.now());
      assert.equal(reset.getHours(), 0);

      assert.equal((await call(app, admin, 'PATCH', quotaUrl, { aiDailyQuota: 1 })).statusCode, 200);
      assert.equal((await call(app, student, 'GET', '/api/me/stats')).json().aiQuota.remaining, 0);
      assert.equal((await call(app, admin, 'PATCH', quotaUrl, { aiDailyQuota: 1 })).statusCode, 200);
    } finally {
      await app.close();
    }

    const reopenedDb = openDb(url);
    const restarted = await setup({ db: reopenedDb, aiDailyQuota: 99 });
    try {
      const overview = (await call(restarted, admin, 'GET', '/api/admin/overview')).json();
      assert.equal(overview.aiDailyQuota, 1);
      assert.equal(overview.aiCallsToday, 2);
      const logs = (await call(restarted, admin, 'GET', '/api/admin/audit-logs')).json().items;
      assert.deepEqual(logs.map((log: { action: string; detail: string }) => [log.action, log.detail]), [
        ['ai.quota.update', '3 → 1'], ['ai.quota.update', '0 → 3'], ['ai.quota.update', '1 → 0'],
      ]);
      assert.equal((await call(restarted, student, 'GET', `/api/sessions/${sessionId}`)).json().turns.length, 3);
    } finally {
      await restarted.close();
      await reopenedDb.$client.end();
    }
  });

  it('returns 429 with Retry-After when the daily AI quota is used up', async () => {
    const app = await setup({ aiDailyQuota: 2 });
    const a = await register(app, 'q@example.com');
    const id = (await call(app, a, 'POST', '/api/sessions', { scene: 'hr', position: '运营', difficulty: 'junior', questionCount: 3 })).json().id;
    assert.equal((await call(app, a, 'POST', `/api/sessions/${id}/advance`, {})).statusCode, 200);
    assert.equal((await call(app, a, 'POST', `/api/sessions/${id}/advance`, { answer: '我的回答' })).statusCode, 200);
    const third = await call(app, a, 'POST', `/api/sessions/${id}/advance`, { answer: '再答一次' });
    assert.equal(third.statusCode, 429);
    assert.equal(third.json().error.code, 'AI_QUOTA_EXCEEDED');
    assert.ok(Number(third.headers['retry-after']) > 0);
  });

  it('rate-limits login attempts', async () => {
    const app = await setup({ authRateLimit: 3 });
    const codes: number[] = [];
    for (let i = 0; i < 4; i++)
      codes.push((await call(app, null, 'POST', '/api/auth/login', { email: 'x@example.com', password: 'wrong' })).statusCode);
    assert.deepEqual(codes, [401, 401, 401, 429]);
  });
});

describe('PostgreSQL session concurrency', () => {
  it('enforces one active session and rejects competing writes across two API instances', async () => {
    const { db, url } = await testDatabase();
    const peerDb = openDb(url);
    const started = Promise.withResolvers<void>();
    const continueStream = Promise.withResolvers<void>();
    const mock = new MockAiProvider();
    const ai: AiProvider = {
      name: 'controlled-mock',
      async *streamInterviewer(request) {
        started.resolve();
        await continueStream.promise;
        yield* mock.streamInterviewer(request);
      },
      evaluate: (session, turns) => mock.evaluate(session, turns),
    };
    const [app, peer] = await Promise.all([setup({ db, ai }), setup({ db: peerDb, ai })]);
    let inFlight: Promise<unknown> | undefined;
    try {
      const user = await register(app, 'race@example.com');
      const config = { scene: 'tech', position: '前端开发', difficulty: 'junior', questionCount: 3 };
      const created = await Promise.all([call(app, user, 'POST', '/api/sessions', config), call(peer, user, 'POST', '/api/sessions', config)]);
      assert.deepEqual(created.map((response) => response.statusCode).sort(), [201, 409]);
      assert.equal(created.find((response) => response.statusCode === 409)!.json().error.code, 'SESSION_ALREADY_IN_PROGRESS');
      const sessionId = created.find((response) => response.statusCode === 201)!.json().id;
      const sessionUrl = `/api/sessions/${sessionId}`;
      const before = (await app.repo.getSession(sessionId))!;
      const advance = call(app, user, 'POST', `${sessionUrl}/advance`, {});
      inFlight = advance;
      await Promise.race([
        started.promise,
        advance.then((response) => assert.fail(`Stream returned before acquiring the lease: ${response.body}`)),
      ]);

      const competing = await call(peer, user, 'POST', `${sessionUrl}/advance`, {});
      const cancel = await call(peer, user, 'PATCH', sessionUrl, { action: 'cancel' });
      const pause = await call(peer, user, 'PATCH', sessionUrl, { action: 'pause' });
      for (const response of [competing, cancel, pause]) {
        assert.equal(response.statusCode, 409, response.body);
        assert.equal(response.json().error.code, 'SESSION_BUSY');
      }

      continueStream.resolve();
      assert.match((await advance).payload, /event: done/);
      await assert.rejects(peer.repo.setSessionStatus(sessionId, before.version, {
        status: 'cancelled', deadlineAt: before.deadlineAt, pausedAt: null, endedAt: new Date().toISOString(),
      }), { code: 'SESSION_BUSY' });
      const after = (await peer.repo.getSession(sessionId))!;
      assert.equal(after.status, 'in_progress');
      assert.ok(after.version > before.version);
      assert.equal((await peer.repo.listTurns(sessionId)).length, 1);
      assert.equal((await call(peer, user, 'GET', '/api/me/stats')).json().aiQuota.used, 1);
    } finally {
      continueStream.resolve();
      await inFlight?.catch(() => undefined);
      await Promise.all([app.close(), peer.close()]);
      await peerDb.$client.end();
    }
  });
});

describe('interview pause, resume and timeout', () => {
  const config = { scene: 'tech', position: '前端开发', difficulty: 'junior', questionCount: 3 };

  async function create(app: App, user: Auth) {
    const response = await call(app, user, 'POST', '/api/sessions', config);
    assert.equal(response.statusCode, 201, response.body);
    return response.json();
  }

  it('freezes the clock on pause, rejects advances and resumes once the active slot is free', async (t) => {
    const app = await setup({ sessionTimeoutMinutes: 2 });
    t.after(() => app.close());
    const user = await register(app, 'pause@example.com');
    const other = await register(app, 'another@example.com');
    const initial = await create(app, user);
    const url = `/api/sessions/${initial.id}`;
    assert.equal(Date.parse(initial.deadlineAt) - Date.parse(initial.createdAt), 120_000);
    assert.equal((await call(app, other, 'PATCH', url, { action: 'pause' })).statusCode, 403);
    assert.equal((await call(app, user, 'PATCH', url, { action: 'resume' })).json().error.code, 'SESSION_NOT_PAUSED');
    assert.equal((await call(app, user, 'POST', `${url}/advance`, {})).statusCode, 200);
    const turns = (await call(app, user, 'GET', url)).json().turns;

    const paused = await call(app, user, 'PATCH', url, { action: 'pause' });
    assert.equal(paused.statusCode, 200, paused.body);
    assert.equal(paused.json().status, 'paused');
    assert.ok(paused.json().pausedAt);
    assert.equal(paused.json().endedAt, null);
    assert.equal(paused.json().deadlineAt, initial.deadlineAt);
    const blocked = await call(app, user, 'POST', `${url}/advance`, { answer: '这个回答不能在暂停时提交' });
    assert.equal(blocked.statusCode, 409, blocked.body);
    assert.equal(blocked.json().error.code, 'SESSION_PAUSED');
    assert.equal((await call(app, user, 'GET', '/api/me/stats')).json().aiQuota.used, 1);
    assert.deepEqual((await call(app, user, 'GET', '/api/sessions?status=paused')).json().items.map((item: { id: string }) => item.id), [initial.id]);

    await app.db.execute(sql`UPDATE interview_sessions SET paused_at = now() - interval '5 minutes',
      deadline_at = now() - interval '4 minutes' WHERE id = ${initial.id}`);
    assert.equal((await call(app, user, 'GET', url)).json().timedOut, false, 'paused time is not charged');
    const otherSession = await create(app, user);
    const conflict = await call(app, user, 'PATCH', url, { action: 'resume' });
    assert.equal(conflict.statusCode, 409, conflict.body);
    assert.equal(conflict.json().error.code, 'SESSION_ALREADY_IN_PROGRESS');
    assert.equal((await call(app, user, 'GET', url)).json().status, 'paused');
    assert.equal((await call(app, user, 'PATCH', `/api/sessions/${otherSession.id}`, { action: 'cancel' })).statusCode, 200);

    const beforeResume = Date.now();
    const resumed = await call(app, user, 'PATCH', url, { action: 'resume' });
    assert.equal(resumed.statusCode, 200, resumed.body);
    assert.equal(resumed.json().status, 'in_progress');
    assert.equal(resumed.json().pausedAt, null);
    const deadlineAt = Date.parse(resumed.json().deadlineAt);
    assert.ok(deadlineAt >= beforeResume + 60_000 && deadlineAt <= Date.now() + 60_000);
    assert.deepEqual((await call(app, user, 'GET', url)).json().turns, turns);
    assert.equal((await call(app, user, 'POST', `${url}/advance`, { answer: '先执行调用栈中的同步代码。' })).statusCode, 200);
    assert.equal((await call(app, user, 'PATCH', url, { action: 'pause' })).statusCode, 200);
    assert.equal((await call(app, user, 'PATCH', url, { action: 'finish' })).json().status, 'evaluating');
  });

  it('ends expired interviews with answers and preserves their answers for scoring', async (t) => {
    const app = await setup();
    t.after(() => app.close());
    const user = await register(app, 'expired-report@example.com');
    const session = await create(app, user);
    const url = `/api/sessions/${session.id}`;
    assert.equal((await call(app, user, 'POST', `${url}/advance`, {})).statusCode, 200);
    assert.equal((await call(app, user, 'POST', `${url}/advance`, { answer: 'Vue 和 Angular 的组件均有生命周期。' })).statusCode, 200);
    const turns = (await call(app, user, 'GET', url)).json().turns;
    const endedAt = new Date(Date.now() - 10_000).toISOString();
    await app.db.execute(sql`UPDATE interview_sessions SET deadline_at = ${endedAt} WHERE id = ${session.id}`);

    const rejected = await call(app, user, 'POST', `${url}/advance`, { answer: '超时后尝试补答' });
    assert.equal(rejected.statusCode, 409, rejected.body);
    assert.equal(rejected.json().error.code, 'SESSION_TIMED_OUT');
    const expired = (await call(app, user, 'GET', url)).json();
    assert.equal(expired.status, 'evaluating');
    assert.equal(expired.timedOut, true);
    assert.equal(expired.endedAt, endedAt);
    assert.deepEqual(expired.turns, turns);
    assert.equal((await call(app, user, 'GET', '/api/me/stats')).json().aiQuota.used, 2);
    const report = await call(app, user, 'POST', `${url}/report`);
    assert.equal(report.statusCode, 201, report.body);
    const completed = (await call(app, user, 'GET', url)).json();
    assert.equal(completed.status, 'completed');
    assert.equal(completed.endedAt, endedAt);
    assert.equal(completed.timedOut, true);
  });

  it('releases the active slot on expiry without answers and prevents an empty report', async (t) => {
    const app = await setup();
    t.after(() => app.close());
    const user = await register(app, 'expired-empty@example.com');
    const firstSession = await create(app, user);
    const secondUser = await register(app, 'expired-list@example.com');
    const secondSession = await create(app, secondUser);
    await app.db.execute(sql`UPDATE interview_sessions SET deadline_at = now() - interval '1 minute'
      WHERE id IN (${firstSession.id}, ${secondSession.id})`);

    const replacement = await create(app, user);
    assert.notEqual(replacement.id, firstSession.id);
    const url = `/api/sessions/${firstSession.id}`;
    const expired = (await call(app, user, 'GET', url)).json();
    assert.equal(expired.status, 'cancelled');
    assert.equal(expired.timedOut, true);
    const report = await call(app, user, 'POST', `${url}/report`);
    assert.equal(report.statusCode, 409, report.body);
    assert.equal(report.json().error.code, 'NOTHING_TO_EVALUATE');
    const list = (await call(app, secondUser, 'GET', '/api/sessions?status=cancelled')).json();
    assert.deepEqual(list.items.map((item: { id: string; timedOut: boolean }) => [item.id, item.timedOut]), [[secondSession.id, true]]);
  });
});

describe('private interview materials', () => {
  function upload(app: App, auth: Auth, name: string, bytes: Uint8Array, type = 'readme') {
    const form = new FormData();
    form.append('file', new Blob([Uint8Array.from(bytes)]), name);
    form.append('type', type);
    const request = new Response(form);
    return request.arrayBuffer().then((payload) => app.inject({
      method: 'POST',
      url: '/api/materials',
      headers: { cookie: auth.cookie, 'content-type': request.headers.get('content-type')! },
      payload: Buffer.from(payload),
    }));
  }

  function textPdf(text: string) {
    const glyphs = [...new Set(text)];
    const cid = (index: number) => (index + 1).toString(16).padStart(4, '0');
    const codes = [...text].map((character) => cid(glyphs.indexOf(character))).join('');
    const mappings = glyphs.map((character, index) => `<${cid(index)}> <${character.charCodeAt(0).toString(16).padStart(4, '0')}>`).join('\n');
    const cmap = `/CIDInit /ProcSet findresource begin\n12 dict begin\nbegincmap\n/CIDSystemInfo << /Registry (Adobe) /Ordering (UCS) /Supplement 0 >> def\n/CMapName /TestText def\n/CMapType 2 def\n1 begincodespacerange\n<0000> <FFFF>\nendcodespacerange\n${glyphs.length} beginbfchar\n${mappings}\nendbfchar\nendcmap\nCMapName currentdict /CMap defineresource pop\nend\nend\n`;
    const content = text ? `BT /F1 12 Tf 72 700 Td <${codes}> Tj ET\n` : '';
    const stream = (value: string) => `<< /Length ${value.length} >>\nstream\n${value}\nendstream`;
    const objects = [
      '<< /Type /Catalog /Pages 2 0 R >>',
      '<< /Type /Pages /Count 1 /Kids [3 0 R] >>',
      '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>',
      '<< /Type /Font /Subtype /Type0 /BaseFont /TestFont /Encoding /Identity-H /DescendantFonts [6 0 R] /ToUnicode 7 0 R >>',
      stream(content),
      '<< /Type /Font /Subtype /CIDFontType2 /BaseFont /TestFont /CIDSystemInfo << /Registry (Adobe) /Ordering (Identity) /Supplement 0 >> /DW 1000 >>',
      stream(cmap),
    ];
    let pdf = '%PDF-1.4\n';
    const offsets = objects.map((value, index) => {
      const offset = pdf.length;
      pdf += `${index + 1} 0 obj\n${value}\nendobj\n`;
      return String(offset).padStart(10, '0') + ' 00000 n \n';
    });
    return Buffer.from(`${pdf}xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.join('')}trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${pdf.length}\n%%EOF\n`);
  }

  it('limits access to the owner and copies selected text into an interview', async (t) => {
    const app = await setup();
    t.after(() => app.close());
    const owner = await register(app, 'material-owner@example.com');
    const admin = await register(app, ADMIN);
    assert.equal((await call(app, null, 'GET', '/api/materials')).statusCode, 401);

    const markdown = '# 项目经历\r\n使用 Angular、TypeScript 和 JavaScript。';
    const created = await upload(app, owner, '项目说明.md', Buffer.from(markdown));
    assert.equal(created.statusCode, 201, created.body);
    const material = created.json();
    const url = `/api/materials/${material.id}`;
    assert.equal(created.headers.location, url);
    assert.equal(created.headers['cache-control'], 'no-store');
    assert.equal(material.fileName, '项目说明.md');
    assert.equal(material.extractedText, markdown.replaceAll('\r\n', '\n'));
    assert.ok(material.skills.includes('Angular'));
    assert.ok(!material.skills.includes('Java'));
    assert.equal((await call(app, admin, 'GET', url)).statusCode, 404);
    assert.equal((await call(app, admin, 'DELETE', url)).statusCode, 404);
    assert.deepEqual((await call(app, admin, 'GET', '/api/materials')).json().items, []);
    const list = (await call(app, owner, 'GET', '/api/materials?page=1&pageSize=1')).json();
    assert.equal(list.total, 1);
    assert.equal(list.items[0].id, material.id);
    assert.equal(list.items[0].extractedText, undefined);
    assert.equal((await call(app, owner, 'GET', url)).json().extractedText, material.extractedText);

    const config = { scene: 'defense', position: '课程答辩', difficulty: 'junior', questionCount: 3, materialId: material.id };
    assert.equal((await call(app, admin, 'POST', '/api/sessions', config)).statusCode, 404);
    assert.equal((await call(app, owner, 'POST', '/api/sessions', { ...config, material: '同时提供背景文本' })).statusCode, 400);
    const session = await call(app, owner, 'POST', '/api/sessions', config);
    assert.equal(session.statusCode, 201, session.body);
    const sessionUrl = `/api/sessions/${session.json().id}`;
    assert.equal(session.json().material, undefined);
    assert.equal((await call(app, owner, 'DELETE', url)).statusCode, 204);
    assert.equal((await call(app, owner, 'GET', url)).statusCode, 404);
    assert.equal((await app.repo.getSession(session.json().id))?.material, material.extractedText);
    assert.equal((await call(app, owner, 'GET', sessionUrl)).json().hasMaterial, true);
    assert.equal((await call(app, owner, 'POST', `${sessionUrl}/advance`, {})).statusCode, 200);
  });

  it('extracts Chinese PDF text and rejects PDFs without extractable text', async (t) => {
    const app = await setup();
    t.after(() => app.close());
    const owner = await register(app, 'pdf-owner@example.com');
    const text = '简历 Python Docker';
    const response = await upload(app, owner, '简历.pdf', textPdf(text), 'resume');
    assert.equal(response.statusCode, 201, response.body);
    assert.equal(response.json().extractedText, text);
    assert.deepEqual(response.json().skills, ['Python', 'Docker']);
    const blank = await upload(app, owner, '空白.pdf', textPdf(''), 'resume');
    assert.equal(blank.statusCode, 422, blank.body);
    assert.equal(blank.json().error.code, 'EMPTY_MATERIAL_TEXT');
  });

  it('rejects invalid material uploads without storing rows', async (t) => {
    const app = await setup();
    t.after(() => app.close());
    const owner = await register(app, 'bad-upload@example.com');
    const plain = Buffer.from('项目材料');
    assert.equal((await call(app, owner, 'POST', '/api/materials', { type: 'resume' })).statusCode, 415);
    assert.equal((await upload(app, owner, '简历.docx', plain)).statusCode, 415);
    assert.equal((await upload(app, owner, 'fake.pdf', plain)).json().error.code, 'PDF_PARSE_FAILED');
    assert.equal((await upload(app, owner, 'wrong-encoding.txt', Buffer.from([0xff]))).json().error.code, 'INVALID_MATERIAL_TEXT');
    assert.equal((await upload(app, owner, 'readme.md', plain, 'unknown')).statusCode, 400);
    const oversized = await upload(app, owner, 'large.txt', Buffer.alloc(MAX_UPLOAD_BYTES + 1, 0x61));
    assert.equal(oversized.statusCode, 413, oversized.body);
    assert.equal(oversized.json().error.code, 'MATERIAL_FILE_TOO_LARGE');
    assert.deepEqual((await call(app, owner, 'GET', '/api/materials')).json().items, []);
  });
});
