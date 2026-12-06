import multipart from '@fastify/multipart';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { now } from '../db.ts';
import type { MaterialType } from '../domain.ts';
import { AppError, errors } from '../errors.ts';
import { MAX_UPLOAD_BYTES, parseMaterial } from '../materials/parse.ts';
import { idParams, materialsListQuery } from '../schemas.ts';

function fileTooLarge() {
  return new AppError(413, 'MATERIAL_FILE_TOO_LARGE', '文件大小不能超过 5 MiB');
}

type MaterialFile = { name: string; bytes: Buffer };

async function readUpload(app: FastifyInstance, request: FastifyRequest): Promise<{ file: MaterialFile; type: MaterialType }> {
  if (!request.isMultipart()) throw new AppError(415, 'MATERIAL_MULTIPART_REQUIRED', '请使用 multipart/form-data 上传材料');
  let file: MaterialFile | undefined;
  let type: unknown;
  let unexpectedField = false;
  try {
    for await (const part of request.parts()) {
      if (part.type === 'file') {
        const bytes = await part.toBuffer();
        if (part.fieldname === 'file') file = { name: part.filename, bytes };
        else unexpectedField = true;
      } else if (part.fieldname === 'type' && !part.valueTruncated && !part.fieldnameTruncated) {
        type = part.value;
      } else {
        unexpectedField = true;
      }
    }
  } catch (error) {
    if (error instanceof app.multipartErrors.RequestFileTooLargeError) throw fileTooLarge();
    throw errors.badRequest('INVALID_MATERIAL_UPLOAD', '请上传单个文件，并提供一个材料类型');
  }
  if (unexpectedField || !file || (type !== 'resume' && type !== 'readme')) {
    throw errors.badRequest('INVALID_MATERIAL_UPLOAD', '请提供文件 file，并将 type 设为 resume 或 readme');
  }
  if (file.bytes.length > MAX_UPLOAD_BYTES) throw fileTooLarge();
  return { file, type };
}

export async function materialRoutes(app: FastifyInstance) {
  await app.register(multipart, { limits: { files: 1, fields: 1, parts: 3, fieldSize: 24, fileSize: MAX_UPLOAD_BYTES + 1 } });
  app.addHook('onRequest', async (request, reply) => {
    reply.header('Cache-Control', 'no-store');
    await app.authenticate(request);
  });

  app.post('/', async (request, reply) => {
    const { file, type } = await readUpload(app, request);
    const parsed = await parseMaterial(file.name, file.bytes);
    const id = crypto.randomUUID();
    const userId = request.currentUser.id;
    await app.repo.insertMaterial({ ...parsed, id, userId, type, createdAt: now() });
    return reply.status(201).header('Location', `/api/materials/${id}`).send(await app.repo.findMaterial(userId, id));
  });

  app.get<{ Querystring: { page: number; pageSize: number } }>('/', { schema: { querystring: materialsListQuery } }, async (request) =>
    app.repo.listMaterials(request.currentUser.id, request.query.page, request.query.pageSize),
  );

  app.get<{ Params: { id: string } }>('/:id', { schema: { params: idParams } }, async (request) => {
    const material = await app.repo.findMaterial(request.currentUser.id, request.params.id);
    if (!material) throw errors.notFound('材料');
    return material;
  });

  app.delete<{ Params: { id: string } }>('/:id', { schema: { params: idParams } }, async (request, reply) => {
    if (!(await app.repo.deleteMaterial(request.currentUser.id, request.params.id))) throw errors.notFound('材料');
    return reply.status(204).send();
  });
}
