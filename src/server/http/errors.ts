/** Typed application errors with stable machine-readable codes. */
export class AppError extends Error {
  readonly status: number;
  readonly code: string;
  readonly details?: unknown;
  /** Safe to expose to clients. Unexpected errors never are. */
  readonly expose: boolean;

  constructor(status: number, code: string, message: string, details?: unknown) {
    super(message);
    this.name = 'AppError';
    this.status = status;
    this.code = code;
    this.details = details;
    this.expose = status < 500;
  }
}

export const badRequest = (code: string, message: string, details?: unknown) =>
  new AppError(400, code, message, details);
export const unauthorized = (code = 'UNAUTHENTICATED', message = 'Authentication required.') =>
  new AppError(401, code, message);
export const forbidden = (code = 'FORBIDDEN', message = 'You do not have permission to do that.') =>
  new AppError(403, code, message);
export const notFound = (code = 'NOT_FOUND', message = 'Resource not found.') =>
  new AppError(404, code, message);
export const conflict = (code: string, message: string, details?: unknown) =>
  new AppError(409, code, message, details);
export const tooManyRequests = (message: string, retryAfterSeconds: number) =>
  new AppError(429, 'RATE_LIMITED', message, { retryAfterSeconds });
export const unavailable = (code: string, message: string, details?: unknown) =>
  new AppError(503, code, message, details);

export function toAppError(error: unknown): AppError {
  if (error instanceof AppError) return error;
  if (error && typeof error === 'object' && 'code' in error) {
    const pgCode = String((error as { code: unknown }).code);
    // 23505 unique_violation, 23503 foreign_key_violation, 23514 check_violation
    if (pgCode === '23505') return new AppError(409, 'DUPLICATE', 'That record already exists.');
    if (pgCode === '23503') return new AppError(400, 'INVALID_REFERENCE', 'A referenced record does not exist.');
    if (pgCode === '23514') return new AppError(400, 'CONSTRAINT_VIOLATION', 'The submitted values are not allowed.');
  }
  return new AppError(500, 'INTERNAL_ERROR', 'An unexpected error occurred.');
}
