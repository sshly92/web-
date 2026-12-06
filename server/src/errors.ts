export class AppError extends Error {
  readonly statusCode: number;
  readonly code: string;
  readonly details: unknown[];
  /** 秒；用于 429 的 Retry-After 响应头 */
  retryAfter?: number;

  constructor(statusCode: number, code: string, message: string, details: unknown[] = []) {
    super(message);
    this.statusCode = statusCode;
    this.code = code;
    this.details = details;
  }
}

export const errors = {
  unauthorized: () => new AppError(401, 'UNAUTHORIZED', '请先登录'),
  forbidden: (message = '你没有权限访问该资源') => new AppError(403, 'FORBIDDEN', message),
  notFound: (what: string) => new AppError(404, 'NOT_FOUND', `${what}不存在`),
  conflict: (code: string, message: string) => new AppError(409, code, message),
  badRequest: (code: string, message: string) => new AppError(400, code, message),
  upstream: (message = 'AI 服务暂时不可用，请稍后重试') => new AppError(502, 'AI_UPSTREAM_ERROR', message),
  aiPaused: () => new AppError(429, 'AI_PAUSED', '平台暂时暂停了 AI 练习，请稍后再试'),
  quotaExceeded: (retryAfter: number) => {
    const e = new AppError(429, 'AI_QUOTA_EXCEEDED', '今日 AI 调用额度已用完');
    e.retryAfter = retryAfter;
    return e;
  },
};

export interface ErrorBody {
  error: { code: string; message: string; details: unknown[]; requestId: string };
}
