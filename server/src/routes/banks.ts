import type { FastifyInstance, FastifyRequest } from 'fastify';
import { sql } from 'drizzle-orm';
import { all, asIso, first, now, type QueryDb } from '../db.ts';
import type { StudyGuide } from '../db-schema.ts';
import type { CurrentUser, Difficulty, Scene } from '../domain.ts';
import { errors } from '../errors.ts';
import { catalog } from '../official/catalog.ts';
import type { Row } from '../repo.ts';
import { bankBody, bankListQuery, bankPatchBody, idParams, questionBatchBody, questionBody, questionPatchBody } from '../schemas.ts';

const MAX_QUESTIONS = 50;

interface BankInput {
  name: string;
  description?: string;
  scene: Scene;
  visibility?: 'private' | 'public';
}
interface QuestionInput {
  content: string;
  keyPoints?: string[];
  difficulty?: Difficulty;
}

export const toBank = (r: Row, viewer: CurrentUser) => ({
  id: r.id as string,
  name: r.name as string,
  description: r.description as string,
  scene: r.scene as Scene,
  visibility: r.visibility as 'private' | 'public',
  reviewStatus: r.review_status as 'none' | 'pending' | 'approved' | 'rejected',
  questionCount: (r.question_count as number | undefined) ?? 0,
  isOfficial: r.owner_id === null,
  suggestedPosition: r.owner_id === null ? catalog.find(b => b.id === r.id)?.position || null : null,
  ownerNickname: r.owner_id === null ? 'MockMate' : (r.owner_nickname as string | undefined) ?? '',
  isMine: r.owner_id === viewer.id,
  createdAt: asIso(r.created_at),
  updatedAt: asIso(r.updated_at),
});

const toQuestion = (r: Row, withKeyPoints: boolean) => ({
  id: r.id as string,
  content: r.content as string,
  difficulty: r.difficulty as Difficulty,
  keyPoints: withKeyPoints ? r.key_points as string[] : [],
  createdAt: asIso(r.created_at),
});

export const BANK_SELECT = sql`SELECT b.*, u.nickname AS owner_nickname,
  (SELECT COUNT(*)::int FROM questions q WHERE q.bank_id = b.id) AS question_count
  FROM banks b LEFT JOIN users u ON u.id = b.owner_id`;

export function bankRepo(db: QueryDb) {
  return {
    get: (id: string) => first(db, sql`${BANK_SELECT} WHERE b.id = ${id}`),
    questions: (bankId: string) => all(db, sql`SELECT id, content, difficulty, key_points, created_at
      FROM questions WHERE bank_id = ${bankId} ORDER BY created_at, id`),
    question: (id: string) => first(db, sql`SELECT * FROM questions WHERE id = ${id}`),
  };
}

/** 训练营可使用本营教练的自有题库和已审核的公开题库。 */
export function canAssignBank(bank: Row, coachId: string) {
  return bank.owner_id === coachId || (bank.visibility === 'public' && bank.review_status === 'approved');
}

/** 能否用这个题库出题或查看题目（不含参考要点） */
export function canUseBank(bank: Row, user: CurrentUser) {
  return user.role === 'admin' || canAssignBank(bank, user.id);
}

export async function bankRoutes(app: FastifyInstance) {
  const repo = bankRepo(app.db);
  app.addHook('preHandler', app.authenticate);
  const coachOnly = { preHandler: app.requireRole('coach', 'admin') };

  const loadOwnBank = async (request: FastifyRequest, id: string, db: QueryDb = app.db) => {
    const bank = await bankRepo(db).get(id);
    if (!bank) throw errors.notFound('题库');
    if (bank.owner_id === null) throw errors.forbidden('官方题库由平台统一维护，不能直接修改');
    if (bank.owner_id !== request.currentUser.id && request.currentUser.role !== 'admin') throw errors.forbidden('只能修改自己创建的题库');
    return bank;
  };

  /** 非管理员修改公开题库后需要重新审核 */
  const markEdited = (db: QueryDb, bank: Row, user: CurrentUser) => {
    const needsReview = bank.visibility === 'public' && user.role !== 'admin';
    return db.execute(sql`UPDATE banks SET updated_at = ${now()},
      review_status = CASE WHEN ${needsReview} THEN 'pending' ELSE review_status END WHERE id = ${bank.id}`);
  };

  app.get<{ Querystring: { scope: 'mine' | 'public' | 'available'; scene?: Scene } }>(
    '/banks',
    { schema: { querystring: bankListQuery } },
    async (request) => {
      const user = request.currentUser;
      const { scope, scene } = request.query;
      const publicCond = sql`(b.visibility = 'public' AND b.review_status = 'approved')`;
      const own = sql`b.owner_id = ${user.id}`;
      const cond = scope === 'mine' ? own : scope === 'public' ? publicCond : sql`(${own} OR ${publicCond})`;
      const builtInCount = scope === 'mine' ? 0 : catalog.filter(b => !scene || b.scene === scene).length;
      const rows = await all(app.db, sql`${BANK_SELECT} WHERE ${cond} ${scene ? sql`AND b.scene = ${scene}` : sql``}
        ORDER BY (b.owner_id IS NULL) DESC, b.updated_at DESC, b.id LIMIT ${100 + builtInCount}`);
      return { items: rows.map((r) => toBank(r, user)) };
    },
  );

  app.post<{ Body: BankInput }>('/banks', { ...coachOnly, schema: { body: bankBody } }, async (request, reply) => {
    const user = request.currentUser;
    const { name, description = '', scene, visibility = 'private' } = request.body;
    const id = crypto.randomUUID();
    const t = now();
    const review = visibility === 'public' ? (user.role === 'admin' ? 'approved' : 'pending') : 'none';
    await app.db.execute(sql`INSERT INTO banks (id, owner_id, name, description, scene, visibility, review_status, created_at, updated_at)
      VALUES (${id}, ${user.id}, ${name.trim()}, ${description.trim()}, ${scene}, ${visibility}, ${review}, ${t}, ${t})`);
    return reply.status(201).header('Location', `/api/banks/${id}`).send(toBank((await repo.get(id))!, user));
  });

  app.get<{ Params: { id: string } }>('/banks/:id', { schema: { params: idParams } }, async (request) => {
    const user = request.currentUser;
    const bank = await repo.get(request.params.id);
    if (!bank) throw errors.notFound('题库');
    if (!canUseBank(bank, user)) throw errors.forbidden('这个题库没有公开');
    const withKeyPoints = bank.owner_id === user.id || user.role === 'admin';
    return { ...toBank(bank, user), questions: (await repo.questions(bank.id as string)).map((q) => toQuestion(q, withKeyPoints)) };
  });

  // Keep learning material separate from question lists, interview prompts and private marking notes.
  app.get<{ Params: { id: string } }>('/questions/:id/study', { schema: { params: idParams } }, async (request, reply) => {
    const row = await first<{ study: StudyGuide }>(app.db, sql`SELECT q.study
      FROM questions q JOIN banks b ON b.id = q.bank_id
      WHERE q.id = ${request.params.id} AND b.owner_id IS NULL
        AND b.visibility = 'public' AND b.review_status = 'approved' AND q.study IS NOT NULL`);
    if (!row) throw errors.notFound('题目解析');
    return reply.header('Cache-Control', 'private, no-store').send(row.study);
  });

  app.patch<{ Params: { id: string }; Body: Partial<BankInput> }>(
    '/banks/:id',
    { ...coachOnly, schema: { params: idParams, body: bankPatchBody } },
    async (request) => {
      const user = request.currentUser;
      const b = request.body;
      return app.db.transaction(async (tx) => {
        await tx.execute(sql`SELECT id FROM banks WHERE id = ${request.params.id} FOR UPDATE`);
        const bank = await loadOwnBank(request, request.params.id, tx);
        const visibility = b.visibility ?? (bank.visibility as string);
        const review =
          visibility === 'private' ? 'none'
          : user.role === 'admin' ? 'approved'
          : b.visibility === 'public' && bank.visibility !== 'public' ? 'pending'
          : bank.visibility === 'public' && (b.name || b.description !== undefined || b.scene) ? 'pending'
          : (bank.review_status as string);
        await tx.execute(sql`UPDATE banks SET name = ${b.name?.trim() ?? bank.name}, description = ${b.description?.trim() ?? bank.description},
          scene = ${b.scene ?? bank.scene}, visibility = ${visibility}, review_status = ${review}, updated_at = ${now()} WHERE id = ${bank.id}`);
        return toBank((await bankRepo(tx).get(bank.id as string))!, user);
      });
    },
  );

  app.delete<{ Params: { id: string } }>('/banks/:id', { ...coachOnly, schema: { params: idParams } }, async (request, reply) => {
    const bank = await loadOwnBank(request, request.params.id);
    await app.db.execute(sql`DELETE FROM banks WHERE id = ${bank.id}`);
    return reply.status(204).send();
  });

  app.post<{ Params: { id: string }; Body: QuestionInput }>(
    '/banks/:id/questions',
    { ...coachOnly, schema: { params: idParams, body: questionBody } },
    async (request, reply) => {
      const { content, keyPoints = [], difficulty = 'middle' } = request.body;
      const id = crypto.randomUUID();
      const question = await app.db.transaction(async (tx) => {
        await tx.execute(sql`SELECT id FROM banks WHERE id = ${request.params.id} FOR UPDATE`);
        const bank = await loadOwnBank(request, request.params.id, tx);
        if ((bank.question_count as number) >= MAX_QUESTIONS) throw errors.conflict('BANK_FULL', `一个题库最多 ${MAX_QUESTIONS} 道题`);
        await tx.execute(sql`INSERT INTO questions (id, bank_id, content, key_points, difficulty, created_at)
          VALUES (${id}, ${bank.id}, ${content.trim()}, ${JSON.stringify(keyPoints.map((k) => k.trim()))}::jsonb, ${difficulty}, ${now()})`);
        await markEdited(tx, bank, request.currentUser);
        return (await bankRepo(tx).question(id))!;
      });
      return reply.status(201).send(toQuestion(question, true));
    },
  );

  app.post<{ Params: { id: string }; Body: { items: QuestionInput[] } }>(
    '/banks/:id/questions/batch',
    { ...coachOnly, bodyLimit: 256 * 1024, schema: { params: idParams, body: questionBatchBody } },
    async (request, reply) => {
      const normalized = request.body.items.map((item) => {
        const content = item.content.trim();
        if (content.length < 4) throw errors.badRequest('INVALID_QUESTION', '每道题干至少 4 个字');
        const keyPoints = (item.keyPoints ?? []).map((k) => k.trim()).filter(Boolean);
        return { content, keyPoints, difficulty: item.difficulty ?? ('middle' as Difficulty) };
      });
      const created = await app.db.transaction(async (tx) => {
        await tx.execute(sql`SELECT id FROM banks WHERE id = ${request.params.id} FOR UPDATE`);
        const bank = await loadOwnBank(request, request.params.id, tx);
        const currentCount = bank.question_count as number;
        if (currentCount + normalized.length > MAX_QUESTIONS) {
          throw errors.conflict('BANK_FULL', `一个题库最多 ${MAX_QUESTIONS} 道题，当前已有 ${currentCount} 道`);
        }
        const timestamp = now();
        const out = [];
        for (const item of normalized) {
          const id = crypto.randomUUID();
          await tx.execute(sql`INSERT INTO questions (id, bank_id, content, key_points, difficulty, created_at)
            VALUES (${id}, ${bank.id}, ${item.content}, ${JSON.stringify(item.keyPoints)}::jsonb, ${item.difficulty}, ${timestamp})`);
          out.push((await bankRepo(tx).question(id))!);
        }
        await markEdited(tx, bank, request.currentUser);
        return out;
      });
      return reply.status(201).send({ items: created.map((q) => toQuestion(q, true)), added: created.length });
    },
  );

  const loadOwnQuestion = async (request: FastifyRequest, id: string, db: QueryDb) => {
    const q = await bankRepo(db).question(id);
    if (!q) throw errors.notFound('题目');
    return { q, bank: await loadOwnBank(request, q.bank_id as string, db) };
  };

  app.patch<{ Params: { id: string }; Body: Partial<QuestionInput> }>(
    '/questions/:id',
    { ...coachOnly, schema: { params: idParams, body: questionPatchBody } },
    async (request) => {
      const b = request.body;
      return app.db.transaction(async (tx) => {
        const { q, bank } = await loadOwnQuestion(request, request.params.id, tx);
        const keyPoints = b.keyPoints ? b.keyPoints.map((k) => k.trim()) : q.key_points;
        const updated = await first(tx, sql`UPDATE questions SET content = ${b.content?.trim() ?? q.content},
          key_points = ${JSON.stringify(keyPoints)}::jsonb, difficulty = ${b.difficulty ?? q.difficulty}
          WHERE id = ${q.id} RETURNING *`);
        if (!updated) throw errors.notFound('题目');
        await markEdited(tx, bank, request.currentUser);
        return toQuestion(updated, true);
      });
    },
  );

  app.delete<{ Params: { id: string } }>('/questions/:id', { ...coachOnly, schema: { params: idParams } }, async (request, reply) => {
    await app.db.transaction(async (tx) => {
      const { q, bank } = await loadOwnQuestion(request, request.params.id, tx);
      const removed = await tx.execute(sql`DELETE FROM questions WHERE id = ${q.id}`);
      if (!removed.rowCount) throw errors.notFound('题目');
      await markEdited(tx, bank, request.currentUser);
    });
    return reply.status(204).send();
  });
}
