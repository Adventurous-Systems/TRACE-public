import Fastify from 'fastify';
import { expect, it } from 'vitest';
import { LoginSchema } from '@trace/core';
import { errorHandler } from './error-handler.js';

it('preserves the HTTP validation envelope and issue paths with Zod 4', async () => {
  const app = Fastify({ logger: false });
  app.setErrorHandler(errorHandler);
  app.post('/validation-fixture', (request) => LoginSchema.parse(request.body));
  try {
    const response = await app.inject({
      method: 'POST',
      url: '/validation-fixture',
      payload: { email: 'invalid', password: 'short' },
    });
    expect(response.statusCode).toBe(400);
    expect(response.json()).toMatchObject({
      success: false,
      error: {
        code: 'VALIDATION_ERROR',
        message: 'Request validation failed',
        issues: [
          { path: ['email'], message: expect.any(String) },
          { path: ['password'], message: expect.any(String) },
        ],
      },
    });
    // Rejected values are not echoed back to the client.
    expect(response.json().error.issues[0]).not.toHaveProperty('input');
  } finally {
    await app.close();
  }
});

it.each([
  ['23505', 409],
  ['40P01', 409],
  ['22P02', 400],
  ['22021', 400],
  ['42P01', 500],
])('answers a database error %s with %i and never shows the query', async (code, status) => {
  const app = Fastify({ logger: false });
  app.setErrorHandler(errorHandler);
  app.get('/database-fixture', () => {
    const cause = Object.assign(new Error('refused'), { name: 'PostgresError', code });
    throw new Error('Failed query: insert into users\nparams: secret-value', { cause });
  });
  try {
    const response = await app.inject({ method: 'GET', url: '/database-fixture' });
    expect(response.statusCode).toBe(status);
    expect(response.body).not.toMatch(/Failed query|secret-value/);
  } finally {
    await app.close();
  }
});
