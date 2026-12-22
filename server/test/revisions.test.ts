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
  return buildApp({ ai: new MockAiProvider(), jwtSecret: 'test-secret', adminEmails: [ADMIN], advanceRateLimit: 100, ...opts, db });
}

async function register(app: App, email: string, nickname = email.split('@')[0]): Promise<Auth> {
  const res = await app.inject({ method: 'POST', url: '/api/auth/register', payload: { email, password: 'password123', nickname } });
  assert.equal(res.statusCode, 201, res.body);
  return { cookie: `mm_token=${res.cookies.find((c) => c.name === 'mm_token')!.value}`, id: res.json().id };
}

function call(app: App, auth: Auth | null, method: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE', url: string, payload?: object) {
  return app.inject({ method, url, headers: auth ? { cookie: auth.cookie } : {}, ...(payload ? { payload } : {}) });
}

async function completeInterview(app: App, auth: Auth, sessionId: string) {
  const answer = '我会先用压测工具定位瓶颈，再结合数据库索引和缓存策略逐步优化，最后对比优化前后的 P99 指标。';
  await call(app, auth, 'POST', `/api/sessions/${sessionId}/advance`, {});
  for (let i = 0; i < 20; i++) {
    const res = await call(app, auth, 'POST', `/api/sessions/${sessionId}/advance`, { answer });
    if (res.payload.includes('"kind":"closing"')) break;
  }
  const report = await call(app, auth, 'POST', `/api/sessions/${sessionId}/report`);
  assert.equal(report.statusCode, 201, report.body);
  return report.json();
}

describe('coach-requested revisions', () => {
  let app: App;
  let admin: Auth;
  let coach: Auth;
  let otherCoach: Auth;
  let student: Auth;
  let otherStudent: Auth;

  beforeEach(async () => {
    app = await setup();
    admin = await register(app, ADMIN, '管理员');
    coach = await register(app, 'coach@example.com', '主教练');
    otherCoach = await register(app, 'other-coach@example.com', '外营教练');
    student = await register(app, 'stu@example.com', '学员A');
    otherStudent = await register(app, 'other-stu@example.com', '学员B');
    await call(app, admin, 'PATCH', `/api/admin/users/${coach.id}`, { role: 'coach' });
    await call(app, admin, 'PATCH', `/api/admin/users/${otherCoach.id}`, { role: 'coach' });
  });

  it('completes the full request -> revision attempt -> coach review lifecycle with strict isolation', async () => {
    const camp = (await call(app, coach, 'POST', '/api/camps', { name: '秋招训练营' })).json();
    await call(app, student, 'POST', '/api/camps/join', { inviteCode: camp.inviteCode });
    const assignment = (
      await call(app, coach, 'POST', `/api/camps/${camp.id}/assignments`, {
        title: '系统设计模考',
        scene: 'tech',
        position: '后端工程师',
        difficulty: 'middle',
        questionCount: 3,
      })
    ).json();

    const sourceId = (await call(app, student, 'POST', '/api/sessions', { assignmentId: assignment.id })).json().id as string;
    await completeInterview(app, student, sourceId);

    // Cross-camp coach is denied
    assert.equal(
      (await call(app, otherCoach, 'POST', '/api/revisions', { sourceSessionId: sourceId, instruction: '请补充容灾方案和具体指标' })).statusCode,
      403,
    );

    // Coach requests revision (201)
    const created = await call(app, coach, 'POST', '/api/revisions', {
      sourceSessionId: sourceId,
      instruction: '请补充容灾方案和具体指标',
    });
    assert.equal(created.statusCode, 201, created.body);
    const rev = created.json();
    assert.equal(rev.status, 'awaiting_revision');
    assert.equal(rev.sourceSessionId, sourceId);

    // Duplicate request while awaiting_revision updates instruction cleanly (200)
    const updated = await call(app, coach, 'POST', '/api/revisions', {
      sourceSessionId: sourceId,
      instruction: '请重点补充数据库分库分表与降级预案',
    });
    assert.equal(updated.statusCode, 200);
    assert.equal(updated.json().id, rev.id);
    assert.equal(updated.json().instruction, '请重点补充数据库分库分表与降级预案');

    // Coach cannot mark reviewed before student submits
    assert.equal((await call(app, coach, 'PATCH', `/api/revisions/${rev.id}/review`)).statusCode, 409);

    // An unrelated assignment attempt does NOT fulfill the revision request
    const unrelatedId = (await call(app, student, 'POST', '/api/sessions', { assignmentId: assignment.id })).json().id as string;
    await completeInterview(app, student, unrelatedId);
    const afterUnrelated = (await call(app, student, 'GET', `/api/revisions/by-session/${sourceId}`)).json();
    assert.equal(afterUnrelated.revision.status, 'awaiting_revision');

    // Another learner cannot start this revision
    assert.equal((await call(app, otherStudent, 'POST', '/api/sessions', { revisionRequestId: rev.id })).statusCode, 403);

    // Learner starts revision from the revision request
    const revSessionRes = await call(app, student, 'POST', '/api/sessions', { revisionRequestId: rev.id });
    assert.equal(revSessionRes.statusCode, 201, revSessionRes.body);
    const revSessionId = revSessionRes.json().id as string;

    // Pausing attempt A and trying to start attempt B is rejected (prevents orphaning A)
    assert.equal((await call(app, student, 'PATCH', `/api/sessions/${revSessionId}`, { action: 'pause' })).statusCode, 200);
    const dupStart = await call(app, student, 'POST', '/api/sessions', { revisionRequestId: rev.id });
    assert.equal(dupStart.statusCode, 409);
    assert.equal(dupStart.json().error.code, 'REVISION_IN_PROGRESS');

    // Resume and complete attempt A
    assert.equal((await call(app, student, 'PATCH', `/api/sessions/${revSessionId}`, { action: 'resume' })).statusCode, 200);
    await completeInterview(app, student, revSessionId);

    // Revision automatically transitions to submitted
    const afterSubmit = (await call(app, coach, 'GET', `/api/revisions/by-session/${revSessionId}`)).json();
    assert.equal(afterSubmit.revision.status, 'submitted');
    assert.equal(afterSubmit.revision.sourceSessionId, sourceId);
    assert.equal(afterSubmit.revision.revisionSessionId, revSessionId);
    assert.equal(typeof afterSubmit.revision.revisionScore, 'number');

    // Cross-camp coach cannot review
    assert.equal((await call(app, otherCoach, 'PATCH', `/api/revisions/${rev.id}/review`)).statusCode, 403);

    // Camp coach marks reviewed (idempotent)
    const reviewed = await call(app, coach, 'PATCH', `/api/revisions/${rev.id}/review`);
    assert.equal(reviewed.statusCode, 200, reviewed.body);
    assert.equal(reviewed.json().status, 'reviewed');
    assert.ok(reviewed.json().reviewedAt);

    const reviewedAgain = await call(app, coach, 'PATCH', `/api/revisions/${rev.id}/review`);
    assert.equal(reviewedAgain.statusCode, 200);
    assert.equal(reviewedAgain.json().status, 'reviewed');

    // Deleting assignment keeps original report readable by owner
    assert.equal((await call(app, coach, 'DELETE', `/api/camps/${camp.id}/assignments/${assignment.id}`)).statusCode, 204);
    assert.equal((await call(app, student, 'GET', `/api/sessions/${sourceId}/report`)).statusCode, 200);
  });
});
