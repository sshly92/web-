import { Ajv } from 'ajv';
import { eq, sql } from 'drizzle-orm';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { consumeAiQuota, loadSessionFor, refreshSessionTimeout } from '../access.ts';
import { all, asIso, first, isUniqueViolation, now } from '../db.ts';
import { revisionRequests, sessions } from '../db-schema.ts';
import { DIMENSIONS, MAX_BACKGROUND_CHARS, type Difficulty, type Evaluation, type Scene, type Session, type SessionAction, type SessionMode, type Turn } from '../domain.ts';
import { AppError, errors } from '../errors.ts';
import { applyInterviewerTurn, checkAdvance, decideNext, questionIndexFor, sessionDeadline, transitionSession } from '../interview/state.ts';
import {
  advanceBody,
  coachCommentBody,
  createSessionBody,
  evaluationSchema,
  idParams,
  listQuery,
  patchSessionBody,
} from '../schemas.ts';
import { openSse } from '../sse.ts';
import { canAssignBank, canUseBank } from './banks.ts';
import { findAssignment } from './camps.ts';

const validateEvaluation = new Ajv({ allErrors: true }).compile<Evaluation>(evaluationSchema);
const EVALUATE_ATTEMPTS = 3;

interface CreateBody {
  scene?: Scene;
  position?: string;
  difficulty?: Difficulty;
  questionCount?: number;
  material?: string;
  materialId?: string;
  bankId?: string;
  assignmentId?: string;
  reviewNoteId?: string;
  revisionRequestId?: string;
}

const publicSession = ({ userId: _userId, material: _material, version: _version, questionPlan, ...s }: Session) => ({
  ...s,
  plannedQuestions: questionPlan.length,
});

/** 用会话 id 作为种子的确定性洗牌，保证同一场面试的题目顺序稳定 */
function seededShuffle<T>(items: T[], seed: string) {
  let h = [...seed].reduce((a, c) => (a * 31 + c.charCodeAt(0)) >>> 0, 7);
  const rand = () => ((h = (h * 1103515245 + 12345) >>> 0) / 2 ** 32);
  const out = [...items];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

export async function sessionRoutes(app: FastifyInstance) {
  app.addHook('preHandler', app.authenticate);
  const aiRateLimit = (max: number) => ({
    rateLimit: { max, timeWindow: '1 minute', hook: 'preHandler' as const, keyGenerator: (request: FastifyRequest) => request.currentUser.id },
  });

  const planFromBank = async (
    bankId: string, config: Pick<Session, 'scene' | 'questionCount' | 'difficulty'>, seed: string,
    user: FastifyRequest['currentUser'], campCoachId?: string,
  ) => {
    // Read permissions and prompts in one snapshot, including on assignment retries.
    const rows = await all(app.db, sql`SELECT b.owner_id, b.scene, b.visibility, b.review_status, q.difficulty, q.content
      FROM banks b LEFT JOIN questions q ON q.bank_id = b.id WHERE b.id = ${bankId} ORDER BY q.created_at, q.id`);
    const bank = rows[0];
    if (!bank) throw errors.notFound('题库');
    if (campCoachId !== undefined ? !canAssignBank(bank, campCoachId) : !canUseBank(bank, user)) {
      throw errors.forbidden('该题库已不可用，请重新选择或联系教练');
    }
    if (bank.scene !== config.scene) throw errors.badRequest('BANK_SCENE_MISMATCH', '请选择与面试场景一致的题库');
    const { difficulty, questionCount: count } = config;
    const questions = rows.filter(q => q.content !== null);
    const preferred = questions.filter((q) => q.difficulty === difficulty);
    const rest = questions.filter((q) => q.difficulty !== difficulty);
    return [...seededShuffle(preferred, seed), ...seededShuffle(rest, seed)].slice(0, count).map((q) => q.content as string);
  };

  app.post<{ Body: CreateBody }>('/', { schema: { body: createSessionBody } }, async (request, reply) => {
    const user = request.currentUser;
    const id = crypto.randomUUID();
    let config: Pick<Session, 'scene' | 'position' | 'difficulty' | 'questionCount' | 'bankId' | 'assignmentId' | 'mode' | 'sourceNoteId'>;
    let replayPrompt: string | null = null;
    let inheritedMaterial: string | null = null;

    const sourceCount = [request.body.assignmentId, request.body.reviewNoteId, request.body.revisionRequestId].filter(Boolean).length;
    if (sourceCount > 1) {
      throw errors.badRequest('SESSION_SOURCE_CONFLICT', '训练任务、复盘笔记与复练任务不能同时指定');
    }

    let revisionRequestIdToLink: string | null = null;
    let campCoachId: string | undefined;
    if (request.body.revisionRequestId) {
      const rev = await first<{
        id: string;
        student_id: string;
        assignment_id: string | null;
        status: string;
        camp_id: string;
      }>(
        app.db,
        sql`SELECT id, student_id, assignment_id, status, camp_id FROM revision_requests WHERE id = ${request.body.revisionRequestId}`,
      );
      if (!rev) throw errors.notFound('复练任务');
      if (rev.student_id !== user.id) throw errors.forbidden('只能开始指派给自己的复练任务');
      if (rev.status !== 'awaiting_revision') throw errors.conflict('REVISION_ALREADY_SUBMITTED', '这项复练任务已完成');
      if (!rev.assignment_id) throw errors.conflict('ASSIGNMENT_REMOVED', '原训练任务已删除，无法重新发起');
      const a = await findAssignment(app, rev.assignment_id);
      if (!a) throw errors.conflict('ASSIGNMENT_REMOVED', '原训练任务已删除，无法重新发起');
      const member = await first(app.db, sql`SELECT 1 FROM camp_members WHERE camp_id = ${a.camp_id} AND user_id = ${user.id}`);
      if (!member) throw errors.forbidden('你已不在该训练营中，无法发起复练');
      revisionRequestIdToLink = rev.id;
      campCoachId = a.coach_id as string;
      config = {
        scene: a.scene as Scene,
        position: a.position as string,
        difficulty: a.difficulty as Difficulty,
        questionCount: a.question_count as number,
        bankId: (a.bank_id as string | null) ?? null,
        assignmentId: a.id as string,
        mode: 'full',
        sourceNoteId: null,
      };
    } else if (request.body.reviewNoteId) {
      const noteRow = await first<{
        id: string;
        user_id: string;
        scene: Scene;
        position: string;
        difficulty: Difficulty;
        material: string | null;
        question_content: string;
      }>(
        app.db,
        sql`SELECT n.id, n.user_id, s.scene, s.position, s.difficulty, s.material, t.content AS question_content
          FROM review_notes n
          JOIN interview_sessions s ON s.id = n.session_id
          JOIN turns t ON t.id = n.question_turn_id
          WHERE n.id = ${request.body.reviewNoteId}`,
      );
      if (!noteRow) throw errors.notFound('复盘笔记');
      if (noteRow.user_id !== user.id) throw errors.forbidden('只能重练自己收藏的复盘笔记');
      replayPrompt = noteRow.question_content;
      inheritedMaterial = noteRow.material;
      config = {
        scene: noteRow.scene,
        position: noteRow.position,
        difficulty: noteRow.difficulty,
        questionCount: 1,
        bankId: null,
        assignmentId: null,
        mode: 'replay',
        sourceNoteId: noteRow.id,
      };
    } else if (request.body.assignmentId) {
      const a = await findAssignment(app, request.body.assignmentId);
      if (!a) throw errors.notFound('训练任务');
      const member = await first(app.db, sql`SELECT 1 FROM camp_members WHERE camp_id = ${a.camp_id} AND user_id = ${user.id}`);
      if (!member) throw errors.forbidden('加入训练营后才能领取这个任务');
      campCoachId = a.coach_id as string;
      config = {
        scene: a.scene as Scene,
        position: a.position as string,
        difficulty: a.difficulty as Difficulty,
        questionCount: a.question_count as number,
        bankId: (a.bank_id as string | null) ?? null,
        assignmentId: a.id as string,
        mode: 'full',
        sourceNoteId: null,
      };
    } else {
      const b = request.body as Required<Pick<CreateBody, 'scene' | 'position' | 'difficulty' | 'questionCount'>> & CreateBody;
      config = {
        scene: b.scene,
        position: b.position.trim(),
        difficulty: b.difficulty,
        questionCount: b.questionCount,
        bankId: b.bankId ?? null,
        assignmentId: null,
        mode: 'full',
        sourceNoteId: null,
      };
    }

    const { material, materialId } = request.body;
    if (materialId && material !== undefined) {
      throw errors.badRequest('MATERIAL_SOURCE_CONFLICT', '请选择一份已上传材料，或直接填写背景文本');
    }
    const savedMaterial = materialId ? await app.repo.findMaterial(user.id, materialId) : undefined;
    if (materialId && !savedMaterial) throw errors.notFound('材料');

    const createdAt = now();
    const session: Session = {
      id,
      userId: user.id,
      ...config,
      material: savedMaterial
        ? [...savedMaterial.extractedText].slice(0, MAX_BACKGROUND_CHARS).join('')
        : material !== undefined
          ? material.trim() || null
          : inheritedMaterial,
      status: 'in_progress',
      currentQuestion: 0,
      followupsOnCurrent: 0,
      questionPlan: replayPrompt
        ? [replayPrompt]
        : config.bankId
          ? await planFromBank(config.bankId, config, id, user, campCoachId)
          : [],
      version: 0,
      createdAt,
      deadlineAt: sessionDeadline(createdAt, app.settings.sessionTimeoutMinutes),
      pausedAt: null,
      timedOut: false,
      endedAt: null,
    };
    try {
      await app.repo.expireSessions(user.id);
      if (revisionRequestIdToLink) {
        await app.db.transaction(async (tx) => {
          const locked = await first<{ status: string; revision_session_id: string | null }>(
            tx,
            sql`SELECT status, revision_session_id FROM revision_requests WHERE id = ${revisionRequestIdToLink} FOR UPDATE`,
          );
          if (!locked || locked.status !== 'awaiting_revision') {
            throw errors.conflict('REVISION_ALREADY_SUBMITTED', '这项复练任务已完成');
          }
          if (locked.revision_session_id) {
            const prior = await first<{ status: string }>(
              tx,
              sql`SELECT status FROM interview_sessions WHERE id = ${locked.revision_session_id}`,
            );
            if (prior && prior.status !== 'cancelled') {
              throw errors.conflict('REVISION_IN_PROGRESS', '你已开启了这项复练任务，请先继续或放弃已有复练场次');
            }
          }
          await tx.insert(sessions).values(session);
          await tx
            .update(revisionRequests)
            .set({ revisionSessionId: session.id })
            .where(eq(revisionRequests.id, revisionRequestIdToLink));
        });
      } else {
        await app.repo.insertSession(session);
      }
    } catch (err) {
      if (isUniqueViolation(err, 'idx_one_active_session'))
        throw errors.conflict('SESSION_ALREADY_IN_PROGRESS', '你还有一场进行中的面试，请先结束或放弃它');
      throw err;
    }
    return reply.status(201).header('Location', `/api/sessions/${session.id}`).send(publicSession(session));
  });

  app.get<{ Querystring: { status?: string; scene?: Scene; mode?: SessionMode; page: number; pageSize: number } }>(
    '/',
    { schema: { querystring: listQuery } },
    async (request) => {
      const { status, scene, mode, page, pageSize } = request.query;
      await app.repo.expireSessions(request.currentUser.id);
      const { rows, total } = await app.repo.listSessions(
        request.currentUser.id,
        { status, scene, mode },
        pageSize,
        (page - 1) * pageSize,
      );
      const items = rows.map((r) => ({
        id: r.id,
        scene: r.scene,
        position: r.position,
        difficulty: r.difficulty,
        questionCount: r.question_count,
        status: r.status,
        mode: r.mode,
        sourceNoteId: r.source_note_id ?? null,
        assignmentTitle: r.assignment_title ?? null,
        createdAt: asIso(r.created_at),
        endedAt: r.ended_at ? asIso(r.ended_at) : null,
        totalScore: r.total_score ?? null,
        timedOut: r.timed_out,
      }));
      return { items, page, pageSize, total };
    },
  );

  app.get<{ Params: { id: string } }>('/:id', { schema: { params: idParams } }, async (request) => {
    const { session, access } = await loadSessionFor(app, request, request.params.id, ['owner', 'coach', 'admin']);
    const owner = access === 'owner' ? null : ((await app.repo.findUserById(session.userId))?.nickname as string | undefined) ?? null;
    return { ...publicSession(session), access, ownerNickname: owner, hasMaterial: !!session.material, turns: await app.repo.listTurns(session.id) };
  });

  app.patch<{ Params: { id: string }; Body: { action: SessionAction } }>(
    '/:id',
    { schema: { params: idParams, body: patchSessionBody } },
    async (request) => {
      const { session } = await loadSessionFor(app, request, request.params.id);
      const { action } = request.body;
      const hasAnswer = action === 'finish' && (await app.repo.listTurns(session.id)).some((t) => t.kind === 'answer');
      const transition = transitionSession(session, action, now(), hasAnswer);
      if (!transition.ok) throw errors.conflict(transition.code, transition.message);
      try {
        if (action === 'resume') await app.repo.expireSessions(session.userId);
        return publicSession(await app.repo.setSessionStatus(session.id, session.version, transition.change));
      } catch (error) {
        if (isUniqueViolation(error, 'idx_one_active_session')) {
          throw errors.conflict('SESSION_ALREADY_IN_PROGRESS', '你还有一场进行中的面试，请先暂停、结束或放弃它');
        }
        throw error;
      }
    },
  );

  /**
   * 推进面试：提交回答（首轮无需回答），由后端决定追问 / 换题 / 收尾，
   * 并以 SSE 流式返回面试官的下一句话。
   */
  app.post<{ Params: { id: string }; Body: { answer?: string } | undefined }>(
    '/:id/advance',
    { config: aiRateLimit(app.settings.advanceRateLimit), schema: { params: idParams, body: advanceBody } },
    async (request, reply) => {
      const { session } = await loadSessionFor(app, request, request.params.id);
      if (session.status === 'paused') throw errors.conflict('SESSION_PAUSED', '面试已暂停，请先继续面试');
      if (session.timedOut) throw errors.conflict('SESSION_TIMED_OUT', '这场面试已超时结束');
      if (session.status !== 'in_progress') throw errors.conflict('SESSION_NOT_ACTIVE', '这场面试不在进行中');
      const version = await app.repo.claimSession(session.id, session.version);
      let sse: ReturnType<typeof openSse> | undefined;
      try {
        const turns = await app.repo.listTurns(session.id);
        const answer = request.body?.answer;
        const check = checkAdvance(turns, answer);
        if (!check.ok) throw check.code === 'INTERVIEW_FINISHED' ? errors.conflict(check.code, check.message) : errors.badRequest(check.code, check.message);
        const upcomingLastAnswer = check.needsAnswer ? answer!.trim() : turns.at(-1)?.kind === 'answer' ? turns.at(-1)!.content : undefined;
        const kind = decideNext(session, upcomingLastAnswer);
        const questionIndex = questionIndexFor(session, kind);
        const presetQuestion = kind === 'question' ? session.questionPlan[questionIndex - 1] : undefined;
        const verbatimReplayOpener = session.mode === 'replay' && kind === 'question' && questionIndex === 1 && !!presetQuestion;

        if (!verbatimReplayOpener) await consumeAiQuota(app, session.userId);
        sse = openSse(reply);
        if (check.needsAnswer) {
          const answerTurn: Turn = {
            seq: turns.length + 1,
            role: 'candidate',
            kind: 'answer',
            questionIndex: session.currentQuestion,
            content: answer!.trim(),
            createdAt: now(),
          };
          await app.repo.saveAnswer(session.id, version, answerTurn);
          turns.push(answerTurn);
          sse.send('answer', { turn: answerTurn });
        }
        sse.send('meta', { kind, questionIndex, questionCount: session.questionCount });

        let content = '';
        if (verbatimReplayOpener) {
          content = presetQuestion!;
          sse.send('delta', { text: content });
        } else {
          for await (const delta of app.ai.streamInterviewer({ session, turns, kind, questionIndex, presetQuestion, signal: sse.signal })) {
            content += delta;
            sse.send('delta', { text: delta });
          }
        }
        if (sse.signal.aborted) return;
        if (!content.trim()) throw errors.upstream('AI 没有返回内容，请重试');

        const turn: Turn = { seq: turns.length + 1, role: 'interviewer', kind, questionIndex, content: content.trim(), createdAt: now() };
        const updated = await app.repo.completeTurn(session.id, version, turn, applyInterviewerTurn(session, kind));
        sse.send('done', { turn, session: publicSession(await refreshSessionTimeout(app, updated)) });
      } catch (err) {
        if (!sse) throw err;
        const e = err instanceof AppError ? err : errors.upstream();
        request.log.error({ code: e.code }, 'Interview stream failed');
        sse.send('error', { error: { code: e.code, message: e.message, requestId: request.id } });
      } finally {
        await app.repo.releaseSession(session.id, version).catch((error) => request.log.error(error, 'Failed to release session lease'));
        sse?.end();
      }
    },
  );

  app.post<{ Params: { id: string } }>('/:id/report', { config: aiRateLimit(6), schema: { params: idParams } }, async (request, reply) => {
    const { session } = await loadSessionFor(app, request, request.params.id);
    if (await app.repo.getReport(session.id)) throw errors.conflict('REPORT_EXISTS', '报告已生成');
    if (session.status === 'cancelled' && session.timedOut) throw errors.conflict('NOTHING_TO_EVALUATE', '面试已超时，且没有可评分的回答');
    if (session.status !== 'evaluating') throw errors.conflict('SESSION_NOT_READY', '面试还没有结束，暂时不能生成报告');
    const version = await app.repo.claimSession(session.id, session.version);
    try {
      await consumeAiQuota(app, session.userId);
      const turns = await app.repo.listTurns(session.id);
      let evaluation: Evaluation | undefined;
      for (let attempt = 1; attempt <= EVALUATE_ATTEMPTS && !evaluation; attempt++) {
        const raw = await app.ai.evaluate(session, turns);
        if (validateEvaluation(raw)) evaluation = raw;
        else request.log.warn({ attempt, errors: validateEvaluation.errors }, 'AI evaluation failed schema validation');
      }
      if (!evaluation) throw new AppError(502, 'AI_INVALID_OUTPUT', 'AI 返回的评估结果格式不正确，请稍后重试');

      const byKey = new Map(evaluation.dimensions.map((d) => [d.key, d]));
      const report = {
        ...evaluation,
        dimensions: DIMENSIONS.map((d) => ({ ...(byKey.get(d.key) ?? { score: 0, comment: '' }), key: d.key, label: d.label })),
        sessionId: session.id,
        createdAt: now(),
      };
      await app.repo.completeReport(session.id, version, report);
      return reply.status(201).send({ ...report, coachComment: null, coachCommentedAt: null });
    } finally {
      await app.repo.releaseSession(session.id, version).catch((error) => request.log.error(error, 'Failed to release session lease'));
    }
  });

  app.get<{ Params: { id: string } }>('/:id/report', { schema: { params: idParams } }, async (request) => {
    const { session } = await loadSessionFor(app, request, request.params.id, ['owner', 'coach', 'admin']);
    const report = await app.repo.getReport(session.id);
    if (!report) throw errors.notFound('报告');
    return report;
  });

  /** 训练营教练为学员的报告写点评；传 null 删除点评 */
  app.patch<{ Params: { id: string }; Body: { coachComment: string | null } }>(
    '/:id/report',
    { schema: { params: idParams, body: coachCommentBody } },
    async (request) => {
      const { session } = await loadSessionFor(app, request, request.params.id, ['coach', 'admin']);
      if (!(await app.repo.getReport(session.id))) throw errors.notFound('报告');
      const comment = request.body.coachComment?.trim() || null;
      await app.repo.setCoachComment(session.id, comment, now());
      return app.repo.getReport(session.id);
    },
  );
}
