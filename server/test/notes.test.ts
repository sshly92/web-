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

describe('review notebook', () => {
  let app: App;
  let admin: Auth;
  let coach: Auth;
  let student: Auth;
  let other: Auth;

  beforeEach(async () => {
    app = await setup();
    admin = await register(app, ADMIN, '管理员');
    coach = await register(app, 'coach@example.com', '教练');
    student = await register(app, 'stu@example.com', '学员');
    other = await register(app, 'other@example.com', '旁人');
    await call(app, admin, 'PATCH', `/api/admin/users/${coach.id}`, { role: 'coach' });
  });

  it('saves, deduplicates, updates, filters, and deletes review notes from a completed report', async () => {
    const created = await call(app, student, 'POST', '/api/sessions', {
      scene: 'tech',
      position: '后端工程师',
      difficulty: 'middle',
      questionCount: 3,
    });
    assert.equal(created.statusCode, 201);
    const sessionId = created.json().id as string;

    // Cannot save before interview is completed
    const tooEarly = await call(app, student, 'POST', '/api/review-notes', { sessionId, questionIndex: 1, note: '提前收藏' });
    assert.equal(tooEarly.statusCode, 409);
    assert.equal(tooEarly.json().error.code, 'SESSION_NOT_COMPLETED');

    await completeInterview(app, student, sessionId);

    // Invalid questionIndex returns 404
    const missingQ = await call(app, student, 'POST', '/api/review-notes', { sessionId, questionIndex: 9 });
    assert.equal(missingQ.statusCode, 404);

    // First save creates entry (201)
    const saved = await call(app, student, 'POST', '/api/review-notes', {
      sessionId,
      questionIndex: 1,
      note: '下次要补充监控指标和具体耗时数字',
    });
    assert.equal(saved.statusCode, 201, saved.body);
    const note1 = saved.json();
    assert.equal(note1.sessionId, sessionId);
    assert.equal(note1.questionIndex, 1);
    assert.equal(note1.status, 'pending');
    assert.equal(note1.note, '下次要补充监控指标和具体耗时数字');
    assert.equal(note1.scene, 'tech');
    assert.equal(note1.position, '后端工程师');
    assert.ok(note1.question.length > 0);
    assert.ok(Array.isArray(note1.answers) && note1.answers.length >= 1);
    assert.equal(typeof note1.score, 'number');

    // Repeated save of the same question upserts into one entry (200)
    const repeated = await call(app, student, 'POST', '/api/review-notes', {
      sessionId,
      questionIndex: 1,
      note: '补充：先讲结论再展开定位过程',
    });
    assert.equal(repeated.statusCode, 200, repeated.body);
    assert.equal(repeated.json().id, note1.id);
    assert.equal(repeated.json().note, '补充：先讲结论再展开定位过程');

    // Patch status to mastered
    const patched = await call(app, student, 'PATCH', `/api/review-notes/${note1.id}`, { status: 'mastered' });
    assert.equal(patched.statusCode, 200, patched.body);
    assert.equal(patched.json().status, 'mastered');

    // List and filter
    const listAll = await call(app, student, 'GET', '/api/review-notes');
    assert.equal(listAll.statusCode, 200);
    assert.equal(listAll.json().total, 1);
    assert.deepEqual(listAll.json().counts, { total: 1, pending: 0, mastered: 1 });

    const listPending = await call(app, student, 'GET', '/api/review-notes?status=pending');
    assert.equal(listPending.json().total, 0);

    const listTech = await call(app, student, 'GET', `/api/review-notes?scene=tech&sessionId=${sessionId}`);
    assert.equal(listTech.json().total, 1);

    // Get by id
    const detail = await call(app, student, 'GET', `/api/review-notes/${note1.id}`);
    assert.equal(detail.statusCode, 200);
    assert.equal(detail.json().id, note1.id);

    // Delete
    const removed = await call(app, student, 'DELETE', `/api/review-notes/${note1.id}`);
    assert.equal(removed.statusCode, 204);
    assert.equal((await call(app, student, 'GET', `/api/review-notes/${note1.id}`)).statusCode, 404);
  });

  it('keeps the original follow-ups in turn order, including the last unanswered prompt', async () => {
    const created = await call(app, student, 'POST', '/api/sessions', {
      scene: 'hr', position: '产品经理', difficulty: 'senior', questionCount: 3,
    });
    const sessionId = created.json().id;
    const path = `/api/sessions/${sessionId}`;
    const answers = ['我喜欢团队协作。', '我会先和大家对齐目标。'];
    for (const payload of [{}, ...answers.map(answer => ({ answer }))]) {
      const res = await call(app, student, 'POST', path + '/advance', payload);
      assert.equal(res.statusCode, 200, res.body);
    }
    await call(app, student, 'PATCH', path, { action: 'finish' });
    const report = await call(app, student, 'POST', path + '/report');
    assert.equal(report.statusCode, 201, report.body);
    const turns = (await app.repo.listTurns(sessionId)).filter(t => t.kind === 'followup');
    assert.equal(turns.length, 2);
    const saved = await call(app, student, 'POST', '/api/review-notes', { sessionId, questionIndex: 1 });
    assert.equal(saved.statusCode, 201, saved.body);
    const note = saved.json();
    assert.deepEqual(note.answers, answers);
    assert.equal(note.followups, 2);
    assert.deepEqual(note.followUpQuestions, turns.map(t => t.content));
    const list = await call(app, student, 'GET', '/api/review-notes');
    assert.deepEqual(list.json().items[0].followUpQuestions, note.followUpQuestions);
    assert.equal((await call(app, other, 'GET', '/api/review-notes/' + note.id)).statusCode, 403);
  });

  it('keeps review notes private from other learners and even the assignment camp coach', async () => {
    const camp = (await call(app, coach, 'POST', '/api/camps', { name: '春招冲刺营' })).json();
    await call(app, student, 'POST', '/api/camps/join', { inviteCode: camp.inviteCode });
    const assignment = (
      await call(app, coach, 'POST', `/api/camps/${camp.id}/assignments`, {
        title: '后端一次模考',
        scene: 'tech',
        position: '后端实习',
        difficulty: 'junior',
        questionCount: 3,
      })
    ).json();

    const sessionId = (await call(app, student, 'POST', '/api/sessions', { assignmentId: assignment.id })).json().id as string;
    await completeInterview(app, student, sessionId);

    const saved = await call(app, student, 'POST', '/api/review-notes', {
      sessionId,
      questionIndex: 1,
      note: '私密复盘：这里紧张了',
    });
    assert.equal(saved.statusCode, 201);
    const noteId = saved.json().id as string;

    // Coach CAN read the shared report, and the report payload must NOT contain the private note
    const coachReport = await call(app, coach, 'GET', `/api/sessions/${sessionId}/report`);
    assert.equal(coachReport.statusCode, 200);
    assert.equal(coachReport.body.includes('私密复盘'), false);

    // Coach CANNOT create, read, update, or delete the learner's review note
    assert.equal((await call(app, coach, 'POST', '/api/review-notes', { sessionId, questionIndex: 2 })).statusCode, 403);
    assert.equal((await call(app, coach, 'GET', `/api/review-notes/${noteId}`)).statusCode, 403);
    assert.equal((await call(app, coach, 'PATCH', `/api/review-notes/${noteId}`, { note: '越权修改' })).statusCode, 403);
    assert.equal((await call(app, coach, 'DELETE', `/api/review-notes/${noteId}`)).statusCode, 403);
    assert.equal((await call(app, coach, 'GET', `/api/review-notes?sessionId=${sessionId}`)).json().total, 0);

    // Another learner is also denied
    assert.equal((await call(app, other, 'GET', `/api/review-notes/${noteId}`)).statusCode, 403);
    assert.equal((await call(app, other, 'PATCH', `/api/review-notes/${noteId}`, { status: 'mastered' })).statusCode, 403);
    assert.equal((await call(app, other, 'DELETE', `/api/review-notes/${noteId}`)).statusCode, 403);
  });

  it('runs a targeted 1-question replay verbatim without polluting full-interview averages', async () => {
    const full = await call(app, student, 'POST', '/api/sessions', {
      scene: 'tech',
      position: '前端开发',
      difficulty: 'middle',
      questionCount: 3,
    });
    assert.equal(full.statusCode, 201);
    const fullId = full.json().id as string;
    await completeInterview(app, student, fullId);

    const statsBefore = (await call(app, student, 'GET', '/api/me/stats')).json();
    assert.equal(statsBefore.completed, 1);

    const saved = await call(app, student, 'POST', '/api/review-notes', { sessionId: fullId, questionIndex: 1 });
    assert.equal(saved.statusCode, 201);
    const note = saved.json();
    assert.equal(note.replayCount, 0);

    // Another learner cannot start a replay from someone else's note
    assert.equal((await call(app, other, 'POST', '/api/sessions', { reviewNoteId: note.id })).statusCode, 403);

    // Start replay drill
    const replayRes = await call(app, student, 'POST', '/api/sessions', { reviewNoteId: note.id });
    assert.equal(replayRes.statusCode, 201, replayRes.body);
    const replay = replayRes.json();
    assert.equal(replay.mode, 'replay');
    assert.equal(replay.questionCount, 1);
    assert.equal(replay.sourceNoteId, note.id);

    // Respects one-active-session constraint
    const second = await call(app, student, 'POST', '/api/sessions', { reviewNoteId: note.id });
    assert.equal(second.statusCode, 409);
    assert.equal(second.json().error.code, 'SESSION_ALREADY_IN_PROGRESS');

    // Opening turn delivers exact verbatim question without consuming quota
    const quotaBefore = (await call(app, student, 'GET', '/api/me/stats')).json().aiQuota.used;
    const openSse = await call(app, student, 'POST', `/api/sessions/${replay.id}/advance`, {});
    assert.equal(openSse.statusCode, 200);
    const quotaAfterOpen = (await call(app, student, 'GET', '/api/me/stats')).json().aiQuota.used;
    assert.equal(quotaAfterOpen, quotaBefore);

    const detail = (await call(app, student, 'GET', `/api/sessions/${replay.id}`)).json();
    assert.equal(detail.turns[0].content, note.question);

    // Pause & resume still work on replay sessions
    assert.equal((await call(app, student, 'PATCH', `/api/sessions/${replay.id}`, { action: 'pause' })).statusCode, 200);
    assert.equal((await call(app, student, 'PATCH', `/api/sessions/${replay.id}`, { action: 'resume' })).statusCode, 200);

    // Finish replay and generate report
    const answer = '我会先排查渲染瓶颈，再用 DevTools Flamegraph 定位长任务，最后通过虚拟列表和增量计算把帧率稳定在 60fps。';
    for (let i = 0; i < 6; i++) {
      const step = await call(app, student, 'POST', `/api/sessions/${replay.id}/advance`, { answer });
      if (step.payload.includes('"kind":"closing"')) break;
    }
    const replayReport = await call(app, student, 'POST', `/api/sessions/${replay.id}/report`);
    assert.equal(replayReport.statusCode, 201, replayReport.body);

    // Full-interview stats remain unchanged
    const statsAfter = (await call(app, student, 'GET', '/api/me/stats')).json();
    assert.equal(statsAfter.completed, statsBefore.completed);
    assert.equal(statsAfter.averageScore, statsBefore.averageScore);

    // Notebook entry now reflects replay count and latest score
    const noteAfter = (await call(app, student, 'GET', `/api/review-notes/${note.id}`)).json();
    assert.equal(noteAfter.replayCount, 1);
    assert.equal(noteAfter.latestReplaySessionId, replay.id);
    assert.equal(noteAfter.latestReplayScore, replayReport.json().totalScore);

    // History lists replay with mode='replay'
    const history = (await call(app, student, 'GET', '/api/sessions')).json();
    const replayRow = history.items.find((x: { id: string }) => x.id === replay.id);
    assert.equal(replayRow.mode, 'replay');
    assert.equal(replayRow.sourceNoteId, note.id);

    // History filter by mode & scene
    const onlyReplay = (await call(app, student, 'GET', '/api/sessions?mode=replay')).json();
    assert.equal(onlyReplay.total, 1);
    const onlyHr = (await call(app, student, 'GET', '/api/sessions?scene=hr')).json();
    assert.equal(onlyHr.total, 0);
  });

  it('computes comparable progress cohorts with signed dimension deltas', async () => {
    const s1 = (
      await call(app, student, 'POST', '/api/sessions', { scene: 'tech', position: '后端开发', difficulty: 'middle', questionCount: 3 })
    ).json().id as string;
    await completeInterview(app, student, s1);

    // Single report in cohort -> comparison is null
    const single = (await call(app, student, 'GET', '/api/me/stats?scene=tech&difficulty=middle')).json();
    assert.equal(single.completed, 1);
    assert.equal(single.comparison, null);

    // Different scene cohort -> 0 reports
    const emptyCohort = (await call(app, student, 'GET', '/api/me/stats?scene=hr')).json();
    assert.equal(emptyCohort.completed, 0);
    assert.equal(emptyCohort.comparison, null);

    // Second report in same cohort -> comparison populated
    const s2 = (
      await call(app, student, 'POST', '/api/sessions', { scene: 'tech', position: '后端开发', difficulty: 'middle', questionCount: 3 })
    ).json().id as string;
    await completeInterview(app, student, s2);

    const compared = (await call(app, student, 'GET', '/api/me/stats?scene=tech&difficulty=middle&position=%E5%90%8E%E7%AB%AF')).json();
    assert.equal(compared.completed, 2);
    assert.ok(compared.comparison);
    assert.equal(compared.comparison.previous.sessionId, s1);
    assert.equal(compared.comparison.latest.sessionId, s2);
    assert.equal(compared.comparison.totalDelta, compared.comparison.latest.totalScore - compared.comparison.previous.totalScore);
    assert.equal(compared.comparison.dimensions.length, 5);
  });
});
