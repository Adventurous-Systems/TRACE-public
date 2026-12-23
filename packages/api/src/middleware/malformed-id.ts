import type { FastifyRequest } from 'fastify';
import { NotFoundError } from '@trace/core';

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

/** The route parameters that hold a row's id. (`:txHash` is not one.) */
const ID_PARAMS = ['id', 'passportId'];

/**
 * A mistyped or truncated link is "not found". PostgreSQL used to refuse the
 * value instead, a 500, and the passport page then said the verification
 * service couldn't be reached.
 */
export async function refuseMalformedIds(request: FastifyRequest): Promise<void> {
  const params = (request.params ?? {}) as Record<string, string | undefined>;
  for (const name of ID_PARAMS) {
    const value = params[name];
    if (value !== undefined && !UUID.test(value)) throw new NotFoundError('Record');
  }
}
