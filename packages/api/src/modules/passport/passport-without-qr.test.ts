/**
 * The QR image is written to storage, which can fail (a full disk). The
 * material must still be registered: it used to stay a draft for good, with no
 * way for its seller to finish it.
 */
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import type * as identifiers from '../../lib/passport-identifiers.js';
import { createTestApp, getAuthHeader, getTestPersona, type TestApp } from '../../test-utils.js';

vi.mock('../../lib/passport-identifiers.js', async (original) => ({
  ...(await original<typeof identifiers>()),
  issuePassportIdentifiers: vi.fn().mockRejectedValue(new Error('no space left on device')),
}));

let app: TestApp;
beforeAll(async () => {
  app = await createTestApp();
});
afterAll(async () => {
  await app.close();
});

it('registers a material even when its QR image cannot be stored', async () => {
  const { email, password } = getTestPersona('hubStaff');
  const res = await app.inject({
    method: 'POST',
    url: '/api/v1/passports',
    headers: await getAuthHeader(app, email, password),
    payload: { productName: `No QR ${Date.now()}`, categoryL1: 'masonry' },
  });
  expect(res.statusCode).toBe(201);
  expect(res.json<{ data: object }>().data).toMatchObject({ status: 'active', qrCodeUrl: null });
});
