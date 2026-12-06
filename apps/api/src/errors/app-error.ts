export class AppError extends Error {
  public readonly statusCode: number;
  public readonly code: string;
  public readonly isOperational: boolean;
  public readonly details?: unknown;

  constructor(
    message: string,
    statusCode = 500,
    code = 'INTERNAL_SERVER_ERROR',
    isOperational = true,
    details?: unknown,
  ) {
    super(message);
    this.name = this.constructor.name;
    this.statusCode = statusCode;
    this.code = code;
    this.isOperational = isOperational;
    this.details = details;
    Error.captureStackTrace(this, this.constructor);
  }
}

export class BadRequestError extends AppError {
  constructor(message = 'Bad Request', details?: unknown) {
    super(message, 400, 'BAD_REQUEST', true, details);
  }
}

export class UnauthorizedError extends AppError {
  constructor(message = 'Unauthorized access', details?: unknown) {
    super(message, 401, 'UNAUTHORIZED', true, details);
  }
}

export class ForbiddenError extends AppError {
  constructor(message = 'Forbidden action', details?: unknown, code = 'FORBIDDEN') {
    super(message, 403, code, true, details);
  }
}

export class NotFoundError extends AppError {
  constructor(message = 'Requested resource not found', details?: unknown) {
    super(message, 404, 'NOT_FOUND', true, details);
  }
}

export class ConflictError extends AppError {
  constructor(message = 'Resource conflict', details?: unknown) {
    super(message, 409, 'CONFLICT', true, details);
  }
}

export class ValidationError extends AppError {
  constructor(message = 'Validation failed', details?: unknown) {
    super(message, 422, 'VALIDATION_ERROR', true, details);
  }
}

export class QuotaExceededError extends AppError {
  constructor(
    message = 'YouTube API quota threshold exceeded. Action temporarily restricted to protect daily limits.',
    details?: unknown,
  ) {
    super(message, 429, 'QUOTA_EXCEEDED', true, details);
  }
}

export class TooManyRequestsError extends AppError {
  public readonly retryAfterSeconds?: number;

  constructor(
    message = 'Too many requests, please try again later',
    retryAfterSeconds?: number,
    code = 'RATE_LIMIT_EXCEEDED',
    details?: Record<string, unknown>,
  ) {
    const mergedDetails =
      retryAfterSeconds !== undefined ? { retryAfterSeconds, ...(details ?? {}) } : details;
    super(message, 429, code, true, mergedDetails);
    this.retryAfterSeconds = retryAfterSeconds;
  }
}

export class TokenDecryptionError extends AppError {
  constructor(message = 'Failed to decrypt encrypted token payload') {
    super(message, 500, 'TOKEN_DECRYPTION_FAILED', true);
  }
}

export class OAuthTokenRevokedError extends AppError {
  constructor(
    message = 'YouTube OAuth authorization has been revoked or expired; channel reconnection required',
    details?: unknown,
  ) {
    super(message, 401, 'OAUTH_TOKEN_REVOKED', true, details);
  }
}

export class YouTubeApiError extends AppError {
  constructor(
    message = 'Upstream YouTube API request failed',
    statusCode = 502,
    details?: unknown,
  ) {
    super(message, statusCode, 'YOUTUBE_API_ERROR', true, details);
  }
}

export class N8nApiError extends AppError {
  constructor(
    message = 'Upstream n8n API request failed',
    statusCode = 502,
    details?: unknown,
  ) {
    super(message, statusCode, 'N8N_API_ERROR', true, details);
  }
}
