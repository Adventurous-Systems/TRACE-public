import { expect, it } from 'vitest';
import { failureReasonOf } from './database-error.js';

// failureReason is public on /passports/:id/certificate.
it('a stored failure reason never holds the query or its values', () => {
  const cause = Object.assign(new Error('deadlock detected'), {
    name: 'PostgresError',
    code: '40P01',
  });
  const query = 'Failed query: update organisations\nparams: 0xabc,encrypted-key';
  expect(failureReasonOf(new Error(query, { cause }))).toBe('Database error 40P01');
  // A lost connection has no code.
  expect(failureReasonOf(new Error(query, { cause: new Error('ECONNREFUSED') }))).toBe(
    'Database error',
  );
  expect(failureReasonOf(new Error('Chain unavailable'))).toBe('Chain unavailable');
});

it("a stored failure reason never holds a node's or fee payer's address", () => {
  const error = new Error(
    'Request failed: {"url":"https://node.example/v1?key=s3cret"} (HTTP 502)',
  );
  expect(failureReasonOf(error)).toBe('Request failed: {"url":"[address]"} (HTTP 502)');
});
