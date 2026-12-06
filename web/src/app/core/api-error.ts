import { HttpErrorResponse } from '@angular/common/http';

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly details: { field?: string; message?: string }[] = [],
    readonly retryAfterSeconds: number | null = null,
  ) {
    super(message);
  }
}

interface ErrorBody {
  error?: { code?: string; message?: string; details?: { field?: string; message?: string }[] };
}

function retryDelay(value: string | null) {
  if (!value || !/^\d+$/.test(value)) return null;
  const seconds = Number(value);
  return Number.isSafeInteger(seconds) ? seconds : null;
}

export function toApiError(err: unknown): ApiError {
  if (err instanceof ApiError) return err;
  if (err instanceof HttpErrorResponse) {
    const body = err.error as ErrorBody | null;
    if (err.status === 0) return new ApiError(0, 'NETWORK_ERROR', '无法连接服务器，请检查网络或稍后再试');
    return new ApiError(err.status, body?.error?.code ?? 'HTTP_ERROR', body?.error?.message ?? `请求失败（${err.status}）`, body?.error?.details, retryDelay(err.headers.get('Retry-After')));
  }
  return new ApiError(0, 'UNKNOWN', err instanceof Error ? err.message : '发生未知错误');
}

export async function errorFromResponse(res: Response): Promise<ApiError> {
  const body = (await res.json().catch(() => null)) as ErrorBody | null;
  return new ApiError(res.status, body?.error?.code ?? 'HTTP_ERROR', body?.error?.message ?? `请求失败（${res.status}）`, body?.error?.details, retryDelay(res.headers.get('Retry-After')));
}
