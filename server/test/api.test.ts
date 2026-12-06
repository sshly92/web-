import assert from 'node:assert/strict';
import { beforeEach, describe, it } from 'node:test';
import { MockAiProvider } from '../src/ai/mock.ts';
import { OpenAiCompatibleProvider } from '../src/ai/openai.ts';
import type { AiProvider } from '../src/ai/provider.ts';
import { buildApp } from '../src/app.ts';
import { DIMENSIONS } from '../src/domain.ts';
import { testDatabase } from './postgres.ts';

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
  const { db } = await testDatabase();
  const app = await buildApp({ db, ai, jwtSecret: 'test-secret' });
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

it('reports database readiness and returns a safe 503 if the probe fails', async (t) => {
  const app = await setup();
  t.after(() => app.close());
  const ready = await app.inject({ method: 'GET', url: '/api/health' });
  assert.equal(ready.statusCode, 200, ready.body);
  assert.deepEqual(ready.json(), { status: 'ok', ai: 'mock' });

  t.mock.method(app.db.$client, 'query', async () => {
    throw new Error('simulated database failure');
  });
  const unready = await app.inject({ method: 'GET', url: '/api/health' });
  assert.equal(unready.statusCode, 503, unready.body);
  assert.equal(unready.json().error.code, 'DATABASE_UNAVAILABLE');
  assert.doesNotMatch(unready.body, /simulated database failure/);
});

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

describe('OpenAI-compatible provider', () => {
  const opts = { apiKey: 'test-key', baseUrl: 'https://model.example.test/v1/', model: 'test-model' };

  function streamResponse(data: string) {
    const bytes = new TextEncoder().encode(data);
    let offset = 0;
    return new Response(new ReadableStream<Uint8Array>({
      pull(controller) {
        if (offset === bytes.length) {
          controller.close();
          return;
        }
        const end = Math.min(offset + 2, bytes.length);
        controller.enqueue(bytes.subarray(offset, end));
        offset = end;
      },
    }), { headers: { 'Content-Type': 'text/event-stream' } });
  }

  it('streams fragmented Chinese text, sends interview context, and retries an invalid report response', async (t) => {
    const question = '请解释浏览器的事件循环。';
    const followup = '微任务会在什么时候清空？';
    const answer = '同步代码先进入调用栈。';
    const material = '候选人用 Angular 写过前端应用。标签示例为 <note>。';
    const evaluation = {
      totalScore: 75,
      summary: '已说清调用栈，可以补充微任务的执行时机。',
      dimensions: DIMENSIONS.map(({ key, label }) => ({ key, label, score: 75, comment: '有具体内容' })),
      items: [{ questionIndex: 1, question, score: 75, comment: '补充执行顺序', highlights: [answer] }],
      suggestions: ['用一段具体的异步代码举例。'],
    };
    const replies = [
      streamResponse(`: keepalive\r\n\r\ndata: {"choices":[\r\ndata: {"delta":{"content":"${question}"}}]}\r\n\r\ndata: [DONE]\r\n\r\n`),
      streamResponse(`data: {"choices":[{"delta":{"content":"${followup}"}}]}\ndata: \n\ndata: {"choices":[{"finish_reason":"stop"}]}\n\n`),
      new Response('<html>temporary gateway page</html>', { headers: { 'Content-Type': 'text/html' } }),
      Response.json({ choices: [{ message: { content: JSON.stringify({ ...evaluation, totalScore: 101 }) } }] }),
      Response.json({ choices: [{ message: { content: JSON.stringify(evaluation) } }] }),
    ];
    const upstream: { url: string; authorization: string | null; body: { model: string; stream?: boolean; messages: { role: string; content: string }[]; response_format?: object } }[] = [];
    t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
      upstream.push({ url, authorization: new Headers(init.headers).get('Authorization'), body: JSON.parse(init.body as string) });
      const response = replies.shift();
      assert.ok(response, 'an unexpected upstream request was sent');
      return response;
    });

    const app = await setup(new OpenAiCompatibleProvider(opts));
    t.after(() => app.close());
    const headers = await register(app);
    const created = await app.inject({ method: 'POST', url: '/api/sessions', headers, payload: { ...newSession, material } });
    assert.equal(created.statusCode, 201, created.body);
    const url = `/api/sessions/${created.json().id}`;
    const first = parseSse((await app.inject({ method: 'POST', url: `${url}/advance`, headers, payload: {} })).payload);
    assert.equal(first.find((event) => event.event === 'delta')?.data.text, question);
    assert.equal(first.at(-1)?.data.turn.content, question);
    const second = parseSse((await app.inject({ method: 'POST', url: `${url}/advance`, headers, payload: { answer } })).payload);
    assert.equal(second.at(-1)?.data.turn.kind, 'followup');
    assert.equal(second.at(-1)?.data.turn.content, followup);

    const finished = await app.inject({ method: 'PATCH', url, headers, payload: { action: 'finish' } });
    assert.equal(finished.json().status, 'evaluating');
    const report = await app.inject({ method: 'POST', url: `${url}/report`, headers });
    assert.equal(report.statusCode, 201, report.body);
    assert.equal(report.json().totalScore, 75);
    assert.equal((await app.inject({ method: 'GET', url, headers })).json().status, 'completed');

    assert.equal(upstream.length, 5);
    for (const req of upstream) {
      assert.equal(req.url, 'https://model.example.test/v1/chat/completions');
      assert.equal(req.authorization, 'Bearer test-key');
      assert.equal(req.body.model, 'test-model');
    }
    assert.equal(upstream[0].body.stream, true);
    assert.ok(upstream[0].body.messages.every((message) => message.role !== 'system' || !message.content.includes('候选人用 Angular')));
    assert.ok(upstream[0].body.messages.some((message) => message.role === 'user' && message.content.includes('&lt;note&gt;')));
    assert.ok(upstream[1].body.messages.some((message) => message.role === 'user' && message.content.includes(`<user_answer>${answer}</user_answer>`)));
    assert.ok(upstream[2].body.messages.some((message) => message.role === 'user' && message.content.includes(`<user_answer>${answer}</user_answer>`)));
    assert.deepEqual(upstream[2].body.response_format, { type: 'json_object' });
  });

  it('keeps an interrupted or shortened question out of the transcript and allows a retry', async (t) => {
    const partial = '请举一个';
    const complete = '请举一个事件循环的例子。';
    const upstream = [
      streamResponse(`data: {"choices":[{"delta":{"content":"${partial}"}}]}\n\n`),
      streamResponse(`data: {"choices":[{"delta":{"content":"${partial}"}}]}\n\ndata: {"choices":[{"finish_reason":"length"}]}\n\ndata: [DONE]\n\n`),
      streamResponse(`data: {"choices":[{"delta":{"content":"${complete}"},"finish_reason":"stop"}]}\r\r`),
    ];
    t.mock.method(globalThis, 'fetch', async () => {
      const response = upstream.shift();
      assert.ok(response, 'an unexpected upstream request was sent');
      return response;
    });

    const app = await setup(new OpenAiCompatibleProvider(opts));
    t.after(() => app.close());
    const headers = await register(app);
    const created = await app.inject({ method: 'POST', url: '/api/sessions', headers, payload: newSession });
    assert.equal(created.statusCode, 201, created.body);
    const url = `/api/sessions/${created.json().id}`;
    const advance = () => app.inject({ method: 'POST', url: `${url}/advance`, headers, payload: {} });
    for (let i = 0; i < 2; i++) {
      const events = parseSse((await advance()).payload);
      assert.equal(events.at(-1)?.event, 'error');
      assert.equal(events.at(-1)?.data.error.code, 'AI_UPSTREAM_ERROR');
      const detail = (await app.inject({ method: 'GET', url, headers })).json();
      assert.deepEqual(detail.turns, []);
      assert.equal(detail.currentQuestion, 0);
    }

    const result = parseSse((await advance()).payload);
    assert.equal(result.at(-1)?.event, 'done');
    assert.equal(result.at(-1)?.data.turn.content, complete);
    assert.equal(result.at(-1)?.data.session.currentQuestion, 1);
  });
});
