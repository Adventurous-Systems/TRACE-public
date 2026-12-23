import type { FastifyError, FastifyReply, FastifyRequest } from 'fastify';
import { ZodError } from 'zod';
import { isTraceError, TooManyRequestsError } from '@trace/core';
import { databaseErrorCode } from '../lib/database-error.js';

const UNUSABLE_VALUE = {
  status: 400,
  code: 'VALIDATION_ERROR',
  message: 'The request contains a value that cannot be used',
};
const TRY_AGAIN = {
  status: 409,
  code: 'CONFLICT',
  message: 'Something else changed this at the same moment; try again',
};

/**
 * Database refusals that are about the request, not a fault of ours. Anything
 * else stays a 500. The query and its values are never sent to the caller.
 */
const DATABASE_REFUSALS: Record<string, typeof TRY_AGAIN> = {
  '22021': UNUSABLE_VALUE, // a character text can't hold (NUL)
  '22P05': UNUSABLE_VALUE, // the same, inside JSON
  '22P02': UNUSABLE_VALUE, // text that isn't a value of the column's type
  '23505': {
    status: 409,
    code: 'CONFLICT',
    message: 'This already exists, or was just created by another request',
  },
  '40001': TRY_AGAIN,
  '40P01': TRY_AGAIN,
};

export function errorHandler(
  error: FastifyError,
  request: FastifyRequest,
  reply: FastifyReply,
): void {
  // Known application errors (TraceError and subclasses)
  if (isTraceError(error)) {
    if (error instanceof TooManyRequestsError && error.retryAfterSeconds !== undefined) {
      void reply.header('retry-after', String(error.retryAfterSeconds));
    }
    void reply.status(error.statusCode).send({
      success: false,
      error: { code: error.code, message: error.message },
    });
    return;
  }

  // Zod validation errors (from manual .parse() calls in route handlers)
  if (error instanceof ZodError) {
    void reply.status(400).send({
      success: false,
      error: {
        code: 'VALIDATION_ERROR',
        message: 'Request validation failed',
        issues: error.issues,
      },
    });
    return;
  }

  const refusal = DATABASE_REFUSALS[databaseErrorCode(error) ?? ''];
  if (refusal) {
    request.log.warn({ err: error }, 'Database refused the request');
    void reply.status(refusal.status).send({
      success: false,
      error: { code: refusal.code, message: refusal.message },
    });
    return;
  }

  // Fastify built-in client errors (404, 405, etc.)
  // FastifyError always has statusCode and code as per @fastify/types
  const statusCode = error.statusCode ?? 500;

  if (statusCode < 500) {
    void reply.status(statusCode).send({
      success: false,
      error: { code: error.code, message: error.message },
    });
    return;
  }

  // Unexpected server errors — log full error, return generic message
  request.log.error({ err: error }, 'Unhandled server error');
  void reply.status(500).send({
    success: false,
    error: { code: 'INTERNAL_ERROR', message: 'An unexpected error occurred' },
  });
}
