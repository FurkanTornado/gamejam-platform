export type AppErrorCode =
  | 'EVENTS_UNAVAILABLE'
  | 'AUTH_UNAVAILABLE'
  | 'UNAUTHENTICATED'
  | 'ACCOUNT_INACTIVE'
  | 'FORBIDDEN'
  | 'NOT_FOUND'
  | 'VALIDATION_ERROR'
  | 'INVALID_TOKEN'
  | 'CONFLICT'
  | 'PAYLOAD_TOO_LARGE'
  | 'RATE_LIMITED'
  | 'INTERNAL';

export class AppError extends Error {
  constructor(
    public readonly code: AppErrorCode,
    message: string,
    options?: ErrorOptions,
  ) {
    super(message, options);
    this.name = 'AppError';
  }
}

export function toAppError(error: unknown, code: AppErrorCode, message: string): AppError {
  if (error instanceof AppError) {
    return error;
  }

  return new AppError(code, message, { cause: error });
}
