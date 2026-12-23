import { expect, it } from 'vitest';
import { serializeError } from './logger.js';

it('logs a database error without the query or its values', () => {
  const cause = Object.assign(new Error('Key (email)=(person@example.com) already exists.'), {
    code: '23505',
    table_name: 'users',
  });
  const error = new Error('Failed query: insert into users\nparams: person@example.com,hash', {
    cause,
  });
  const logged = serializeError(error);
  expect(logged).toMatchObject({ type: 'DatabaseError', code: '23505', table: 'users' });
  expect(JSON.stringify(logged)).not.toMatch(/person@example.com|hash|insert into/);
  expect((logged as { stack: string }).stack).toContain('logger.test');
});

it('logs any other error as before', () => {
  expect(serializeError(new Error('no route'))).toMatchObject({ message: 'no route' });
});
