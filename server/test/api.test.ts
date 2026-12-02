import assert from 'node:assert/strict';
import { beforeEach, describe, it } from 'node:test';
import { MockAiProvider } from '../src/ai/mock.ts';
import type { AiProvider } from '../src/ai/provider.ts';
import { buildApp } from '../src/app.ts';
import { openDb } from '../src/db.ts';

type App = Awaited<ReturnType<typeof buildApp>>;

function parseSse(payload: string) {
  return payload
    .split('\n\n')
    .filter(Boolean)
    .map((block) => {
      const event = /event: (.+)/.exec(block)?.[1];
      const data = /data: (.+)/.exec(block)?.[1];
      return { event, data: data ? JSON.parse(data) : null };
    });
}

async function setup(ai: AiProvider = new MockAiProvider()) {
  const app = await buildApp({ db: openDb(':memory:'), ai, jwtSecret: 'test-secret' });
  return app;
}

async function register(app: App, email = 'a@example.com') {
  const res = await app.inject({
    method: 'POST',
    url: '/api/auth/register',
    payload: { email, password: 'password123', nickname: '小明' },
  });
  assert.equal(res.statusCode, 201);
  const cookie = res.cookies.find((c) => c.name === 'mm_token')!;
  return { cookie: `mm_token=${cookie.value}` };
}

const newSession = { scene: 'tech', position: '前端开发实习生', difficulty: 'junior', questionCount: 3 };

describe('auth', () => {
  let app: App;
  beforeEach(async () => (app = await setup()));

  it('registers, rejects duplicate email with 409, and logs in', async () => {
    await register(app);
    const dup = await app.inject({
      method: 'POST',
      url: '/api/auth/register',
      payload: { email: 'A@example.com', password: 'password123', nickname: 'x' },
    });
    assert.equal(dup.statusCode, 409);
    assert.equal(dup.json().error.code, 'EMAIL_TAKEN');

    const bad = await app.inject({ method: 'POST', url: '/api/auth/login', payload: { email: 'a@example.com', password: 'wrong-pass' } });
    assert.equal(bad.statusCode, 401);
    const ok = await app.inject({ method: 'POST', url: '/api/auth/login', payload: { email: 'a@example.com', password: 'password123' } });
    assert.equal(ok.statusCode, 200);
    assert.equal(ok.json().passwordHash, undefined);
  });

  it('returns 400 with field details for invalid body', async () => {
    const res = await app.inject({ method: 'POST', url: '/api/auth/register', payload: { email: 'bad', password: '1' } });
    assert.equal(res.statusCode, 400);
    assert.equal(res.json().error.code, 'VALIDATION_FAILED');
    assert.ok(res.json().error.details.length > 0);
  });

  it('returns 401 without a session', async () => {
    const res = await app.inject({ method: 'GET', url: '/api/me' });
    assert.equal(res.statusCode, 401);
    assert.equal(res.json().error.code, 'UNAUTHORIZED');
  });
});

describe('interview flow', () => {
  let app: App;
  let auth: { cookie: string };
  beforeEach(async () => {
    app = await setup();
    auth = await register(app);
  });

  const advance = (id: string, answer?: string) =>
    app.inject({
      method: 'POST',
      url: `/api/sessions/${id}/advance`,
      headers: auth,
      payload: answer === undefined ? {} : { answer },
    });

  it('runs a full interview and generates a validated report', async () => {
    const created = await app.inject({ method: 'POST', url: '/api/sessions', headers: auth, payload: newSession });
    assert.equal(created.statusCode, 201);
    const id = created.json().id;

    const second = await app.inject({ method: 'POST', url: '/api/sessions', headers: auth, payload: newSession });
    assert.equal(second.statusCode, 409);
    assert.equal(second.json().error.code, 'SESSION_ALREADY_IN_PROGRESS');

    const first = parseSse((await advance(id)).payload);
    assert.deepEqual(first.map((e) => e.event).filter((e) => e !== 'delta'), ['meta', 'done']);
    assert.equal(first[0].data.kind, 'question');

    assert.equal((await advance(id)).statusCode, 400, 'answer is required once a question was asked');

    const kinds: string[] = [];
    const longAnswer = '首先我会确认问题范围，比如通过监控看到接口 P99 从 100ms 升到 3000ms，然后逐层排查数据库、缓存和下游服务，最终定位是缺少索引导致的全表扫描，通过加联合索引解决。';
    for (let i = 0; i < 12; i++) {
      const events = parseSse((await advance(id, i % 2 ? '不太清楚' : longAnswer)).payload);
      assert.equal(events[0].event, 'answer');
      assert.equal(events[0].data.turn.kind, 'answer');
      const meta = events.find((e) => e.event === 'meta')!;
      kinds.push(meta.data.kind);
      if (meta.data.kind === 'closing') break;
    }
    assert.ok(kinds.includes('followup'), 'should follow up at least once');
    assert.equal(kinds.at(-1), 'closing');

    const detail = await app.inject({ method: 'GET', url: `/api/sessions/${id}`, headers: auth });
    assert.equal(detail.json().status, 'evaluating');
    assert.equal((await advance(id, '还有吗')).statusCode, 409);

    const report = await app.inject({ method: 'POST', url: `/api/sessions/${id}/report`, headers: auth });
    assert.equal(report.statusCode, 201);
    assert.equal(report.json().dimensions.length, 5);
    assert.equal(report.json().items.length, 3);
    assert.equal((await app.inject({ method: 'POST', url: `/api/sessions/${id}/report`, headers: auth })).statusCode, 409);

    const stats = await app.inject({ method: 'GET', url: '/api/me/stats', headers: auth });
    assert.equal(stats.json().completed, 1);

    const list = await app.inject({ method: 'GET', url: '/api/sessions?page=1&pageSize=5', headers: auth });
    assert.equal(list.json().total, 1);
    assert.equal(list.json().items[0].totalScore, report.json().totalScore);
  });

  it('forbids access to another user\'s session with 403', async () => {
    const id = (await app.inject({ method: 'POST', url: '/api/sessions', headers: auth, payload: newSession })).json().id;
    const other = await register(app, 'b@example.com');
    const res = await app.inject({ method: 'GET', url: `/api/sessions/${id}`, headers: other });
    assert.equal(res.statusCode, 403);
    assert.equal((await app.inject({ method: 'GET', url: '/api/sessions/nope', headers: other })).statusCode, 404);
  });

  it('rejects AI output that fails schema validation with 502', async () => {
    const broken: AiProvider = {
      name: 'broken',
      streamInterviewer: (req) => new MockAiProvider().streamInterviewer(req),
      evaluate: async () => ({ totalScore: 999, summary: '满分' }),
    };
    const app2 = await setup(broken);
    const a = await register(app2);
    const id = (await app2.inject({ method: 'POST', url: '/api/sessions', headers: a, payload: newSession })).json().id;
    await app2.inject({ method: 'POST', url: `/api/sessions/${id}/advance`, headers: a, payload: {} });
    await app2.inject({ method: 'POST', url: `/api/sessions/${id}/advance`, headers: a, payload: { answer: '我的回答' } });
    const finish = await app2.inject({ method: 'PATCH', url: `/api/sessions/${id}`, headers: a, payload: { action: 'finish' } });
    assert.equal(finish.json().status, 'evaluating');
    const res = await app2.inject({ method: 'POST', url: `/api/sessions/${id}/report`, headers: a });
    assert.equal(res.statusCode, 502);
    assert.equal(res.json().error.code, 'AI_INVALID_OUTPUT');
  });
});
