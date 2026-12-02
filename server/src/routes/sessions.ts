import { Ajv } from 'ajv';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { isUniqueViolation, now } from '../db.ts';
import { DIMENSIONS, type Evaluation, type Session, type Turn } from '../domain.ts';
import { AppError, errors } from '../errors.ts';
import { applyInterviewerTurn, checkAdvance, decideNext, questionIndexFor } from '../interview/state.ts';
import { advanceBody, createSessionBody, evaluationSchema, idParams, listQuery, patchSessionBody } from '../schemas.ts';
import { openSse } from '../sse.ts';

const validateEvaluation = new Ajv({ allErrors: true }).compile<Evaluation>(evaluationSchema);
const EVALUATE_ATTEMPTS = 3;

type CreateBody = Pick<Session, 'scene' | 'position' | 'difficulty' | 'questionCount'> & { material?: string };

const publicSession = ({ userId: _userId, material: _material, ...s }: Session) => s;

export async function sessionRoutes(app: FastifyInstance) {
  /** 同一场面试同一时刻只允许一个生成任务，避免并发请求打乱轮次 */
  const busy = new Set<string>();

  app.addHook('preHandler', app.authenticate);

  const loadOwnSession = (request: FastifyRequest, id: string) => {
    const session = app.repo.getSession(id);
    if (!session) throw errors.notFound('面试场次');
    if (session.userId !== request.user.sub) throw errors.forbidden('只能访问自己的面试记录');
    return session;
  };

  app.post<{ Body: CreateBody }>('/', { schema: { body: createSessionBody } }, async (request, reply) => {
    const { scene, position, difficulty, questionCount, material } = request.body;
    const session: Session = {
      id: crypto.randomUUID(),
      userId: request.user.sub,
      scene,
      position: position.trim(),
      difficulty,
      questionCount,
      material: material?.trim() || null,
      status: 'in_progress',
      currentQuestion: 0,
      followupsOnCurrent: 0,
      createdAt: now(),
      endedAt: null,
    };
    try {
      app.repo.insertSession(session);
    } catch (err) {
      if (isUniqueViolation(err))
        throw errors.conflict('SESSION_ALREADY_IN_PROGRESS', '你还有一场进行中的面试，请先结束或放弃它');
      throw err;
    }
    return reply.status(201).header('Location', `/api/sessions/${session.id}`).send(publicSession(session));
  });

  app.get<{ Querystring: { status?: string; page: number; pageSize: number } }>(
    '/',
    { schema: { querystring: listQuery } },
    async (request) => {
      const { status, page, pageSize } = request.query;
      const { rows, total } = app.repo.listSessions(request.user.sub, status, pageSize, (page - 1) * pageSize);
      const items = rows.map((r) => ({
        id: r.id,
        scene: r.scene,
        position: r.position,
        difficulty: r.difficulty,
        questionCount: r.question_count,
        status: r.status,
        createdAt: r.created_at,
        endedAt: r.ended_at ?? null,
        totalScore: r.total_score ?? null,
      }));
      return { items, page, pageSize, total };
    },
  );

  app.get<{ Params: { id: string } }>('/:id', { schema: { params: idParams } }, async (request) => {
    const session = loadOwnSession(request, request.params.id);
    return { ...publicSession(session), hasMaterial: !!session.material, turns: app.repo.listTurns(session.id) };
  });

  app.patch<{ Params: { id: string }; Body: { action: 'finish' | 'cancel' } }>(
    '/:id',
    { schema: { params: idParams, body: patchSessionBody } },
    async (request) => {
      const session = loadOwnSession(request, request.params.id);
      if (busy.has(session.id)) throw errors.conflict('SESSION_BUSY', '面试官正在发言，请稍后再操作');
      if (request.body.action === 'cancel') {
        if (session.status !== 'in_progress' && session.status !== 'evaluating')
          throw errors.conflict('SESSION_NOT_ACTIVE', '这场面试已经结束');
        app.repo.setSessionStatus(session.id, 'cancelled', now());
      } else {
        if (session.status !== 'in_progress') throw errors.conflict('SESSION_NOT_ACTIVE', '这场面试不在进行中');
        if (!app.repo.listTurns(session.id).some((t) => t.kind === 'answer'))
          throw errors.conflict('NOTHING_TO_EVALUATE', '至少回答一道题后才能生成报告');
        app.repo.setSessionStatus(session.id, 'evaluating', now());
      }
      return publicSession(app.repo.getSession(session.id)!);
    },
  );

  /**
   * 推进面试：提交回答（首轮无需回答），由后端决定追问 / 换题 / 收尾，
   * 并以 SSE 流式返回面试官的下一句话。
   */
  app.post<{ Params: { id: string }; Body: { answer?: string } | undefined }>(
    '/:id/advance',
    { schema: { params: idParams, body: advanceBody } },
    async (request, reply) => {
      const session = loadOwnSession(request, request.params.id);
      if (session.status !== 'in_progress') throw errors.conflict('SESSION_NOT_ACTIVE', '这场面试不在进行中');
      if (busy.has(session.id)) throw errors.conflict('SESSION_BUSY', '面试官正在发言，请稍后再提交');

      const turns = app.repo.listTurns(session.id);
      const answer = request.body?.answer;
      const check = checkAdvance(turns, answer);
      if (!check.ok) throw check.code === 'INTERVIEW_FINISHED' ? errors.conflict(check.code, check.message) : errors.badRequest(check.code, check.message);

      busy.add(session.id);
      const sse = openSse(reply);
      try {
        if (check.needsAnswer) {
          const answerTurn: Turn = {
            seq: turns.length + 1,
            role: 'candidate',
            kind: 'answer',
            questionIndex: session.currentQuestion,
            content: answer!.trim(),
            createdAt: now(),
          };
          app.repo.insertTurn(session.id, answerTurn);
          turns.push(answerTurn);
          sse.send('answer', { turn: answerTurn });
        }
        const lastAnswer = turns.at(-1)?.kind === 'answer' ? turns.at(-1)!.content : undefined;
        const kind = decideNext(session, lastAnswer);
        const questionIndex = questionIndexFor(session, kind);
        sse.send('meta', { kind, questionIndex, questionCount: session.questionCount });

        let content = '';
        for await (const delta of app.ai.streamInterviewer({ session, turns, kind, questionIndex, signal: sse.signal })) {
          content += delta;
          sse.send('delta', { text: delta });
        }
        if (sse.signal.aborted) return;
        if (!content.trim()) throw errors.upstream('AI 没有返回内容，请重试');

        const turn: Turn = { seq: turns.length + 1, role: 'interviewer', kind, questionIndex, content: content.trim(), createdAt: now() };
        app.repo.transaction(() => {
          app.repo.insertTurn(session.id, turn);
          app.repo.updateSessionProgress(session.id, applyInterviewerTurn(session, kind));
          if (kind === 'closing') app.repo.setSessionStatus(session.id, 'evaluating', now());
        });
        sse.send('done', { turn, session: publicSession(app.repo.getSession(session.id)!) });
      } catch (err) {
        request.log.error(err);
        const e = err instanceof AppError ? err : errors.upstream();
        sse.send('error', { error: { code: e.code, message: e.message, requestId: request.id } });
      } finally {
        busy.delete(session.id);
        sse.end();
      }
    },
  );

  app.post<{ Params: { id: string } }>('/:id/report', { schema: { params: idParams } }, async (request, reply) => {
    const session = loadOwnSession(request, request.params.id);
    if (app.repo.getReport(session.id)) throw errors.conflict('REPORT_EXISTS', '报告已生成');
    if (session.status !== 'evaluating') throw errors.conflict('SESSION_NOT_READY', '面试还没有结束，暂时不能生成报告');
    if (busy.has(session.id)) throw errors.conflict('SESSION_BUSY', '报告正在生成中');

    busy.add(session.id);
    try {
      const turns = app.repo.listTurns(session.id);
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
      app.repo.transaction(() => {
        app.repo.insertReport(report);
        app.repo.setSessionStatus(session.id, 'completed', now());
      });
      return reply.status(201).send(report);
    } finally {
      busy.delete(session.id);
    }
  });

  app.get<{ Params: { id: string } }>('/:id/report', { schema: { params: idParams } }, async (request) => {
    const session = loadOwnSession(request, request.params.id);
    const report = app.repo.getReport(session.id);
    if (!report) throw errors.notFound('报告');
    return report;
  });
}
