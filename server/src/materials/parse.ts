import { basename, extname } from 'node:path';
import { Worker } from 'node:worker_threads';
import { AppError } from '../errors.ts';
import type { PdfResult } from './pdf-worker.ts';

export const MAX_UPLOAD_BYTES = 5 * 1024 * 1024;
const MAX_EXTRACTED_CHARS = 24_000;
const MAX_PDF_WORKERS = 2;
const PDF_TIMEOUT_MS = 10_000;
let activePdfWorkers = 0;

const skillPatterns = [
  'HTML', 'CSS', 'JavaScript', 'TypeScript', 'Angular', 'React', 'Vue', 'Node.js', 'Fastify',
  'Java', 'Spring Boot', 'Python', 'Django', 'C++', 'C#', 'Rust',
  'SQL', 'SQLite', 'MySQL', 'PostgreSQL', 'Redis', 'Docker', 'Kubernetes', 'Git', 'Linux', 'Nginx', 'REST',
].map((skill) => ({ skill, pattern: new RegExp(`(?<!\\w)${skill.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?!\\w)`, 'i') }));

async function parsePdf(bytes: Buffer) {
  if (!bytes.subarray(0, 1024).includes('%PDF-')) {
    throw new AppError(422, 'PDF_PARSE_FAILED', '文件内容不是可读取的 PDF');
  }
  if (activePdfWorkers >= MAX_PDF_WORKERS) {
    throw new AppError(503, 'MATERIAL_PARSER_BUSY', 'PDF 正在排队处理，请稍后再试');
  }
  const data = Uint8Array.from(bytes);
  const worker = new Worker(new URL('./pdf-worker.ts', import.meta.url), {
    workerData: data,
    transferList: [data.buffer],
    resourceLimits: { maxOldGenerationSizeMb: 128 },
  });
  activePdfWorkers++;
  let timeout: ReturnType<typeof setTimeout> | undefined;
  const failed = () => new AppError(422, 'PDF_PARSE_FAILED', '无法读取 PDF，请尝试另存为新的 PDF 文件');
  try {
    const result = await new Promise<PdfResult>((resolve, reject) => {
      timeout = setTimeout(() => reject(new AppError(422, 'PDF_PARSE_TIMEOUT', 'PDF 解析超时，请拆分文件后重试')), PDF_TIMEOUT_MS);
      worker.once('message', resolve);
      worker.once('error', () => reject(failed()));
      worker.once('exit', () => reject(failed()));
    });
    if ('code' in result) throw new AppError(422, result.code, result.message);
    return result.text;
  } finally {
    clearTimeout(timeout);
    await worker.terminate().catch(() => undefined);
    activePdfWorkers--;
  }
}

function parseText(bytes: Buffer) {
  try {
    const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    if (/[\x00-\x08\x0e-\x1f]/.test(text)) throw new Error('Expected plain text');
    return text;
  } catch {
    throw new AppError(422, 'INVALID_MATERIAL_TEXT', '请上传以 UTF-8 保存的 Markdown 或文本文件');
  }
}

export async function parseMaterial(originalName: string, bytes: Buffer) {
  const fileName = basename(originalName.replaceAll('\\', '/')).replace(/[\x00-\x1f\x7f]/g, '').trim().normalize('NFC');
  const extension = extname(fileName).toLowerCase();
  if (extension !== '.pdf' && extension !== '.md' && extension !== '.markdown' && extension !== '.txt') {
    throw new AppError(415, 'UNSUPPORTED_MATERIAL_FORMAT', '请上传 PDF、Markdown 或 TXT 文件');
  }
  if ([...fileName].length > 180) throw new AppError(400, 'MATERIAL_NAME_TOO_LONG', '文件名不能超过 180 个字符');
  const text = extension === '.pdf' ? await parsePdf(bytes) : parseText(bytes);
  const normalized = text.replace(/\r\n?/g, '\n').replace(/\x00/g, '').trim();
  if (!normalized) throw new AppError(422, 'EMPTY_MATERIAL_TEXT', '文件中没有可提取的文字，请上传文字版 PDF 或 Markdown');

  let end = 0;
  let remaining = MAX_EXTRACTED_CHARS;
  for (const character of normalized) {
    end += character.length;
    if (--remaining === 0) break;
  }
  const extractedText = normalized.slice(0, end).trimEnd();
  const skills = skillPatterns.filter(({ pattern }) => pattern.test(extractedText)).map(({ skill }) => skill);
  return { fileName, extractedText, skills };
}
