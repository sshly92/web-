import { parentPort, workerData } from 'node:worker_threads';
import { extractText, getDocumentProxy } from 'unpdf';

const MAX_PDF_PAGES = 12;

export type PdfResult = { text: string } | { code: 'PDF_PAGE_LIMIT' | 'PDF_PASSWORD_REQUIRED' | 'PDF_PARSE_FAILED'; message: string };

async function readPdf(bytes: Uint8Array): Promise<PdfResult> {
  try {
    const pdf = await getDocumentProxy(bytes, {
      stopAtErrors: true,
      useWorkerFetch: false,
      maxImageSize: 16_777_216,
    });
    try {
      if (pdf.numPages > MAX_PDF_PAGES) {
        return { code: 'PDF_PAGE_LIMIT', message: `PDF 最多支持 ${MAX_PDF_PAGES} 页` };
      }
      const { text } = await extractText(pdf, { mergePages: true });
      return { text };
    } finally {
      await pdf.loadingTask.destroy();
    }
  } catch (error) {
    if (error instanceof Error && error.name === 'PasswordException') {
      return { code: 'PDF_PASSWORD_REQUIRED', message: '请先移除 PDF 密码再上传' };
    }
    return { code: 'PDF_PARSE_FAILED', message: '无法读取 PDF，请检查文件是否损坏' };
  }
}

parentPort!.postMessage(await readPdf(workerData as Uint8Array));
