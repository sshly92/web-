export class AppError extends Error {
  readonly statusCode: number;
  readonly code: string;
  readonly details: unknown[];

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
};

export interface ErrorBody {
  error: { code: string; message: string; details: unknown[]; requestId: string };
}
