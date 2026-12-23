import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestApp, type TestApp } from '../../test-utils.js';

describe('POST /api/v1/feedback page URL', () => {
  let app: TestApp;

  beforeAll(async () => {
    app = await createTestApp();
  });

  afterAll(async () => {
    await app.close();
  });

  const submit = (pageUrl?: string) =>
    app.inject({
      method: 'POST',
      url: '/api/v1/feedback',
      payload: {
        rating: 4,
        category: 'general',
        message: 'Feedback page URL test',
        ...(pageUrl === undefined ? {} : { pageUrl }),
      },
    });

  it('accepts an http(s) page URL, or none', async () => {
    const withUrl = await submit('https://demo.example/marketplace?q=brick');
    expect(withUrl.statusCode).toBe(201);
    expect(withUrl.json().data.pageUrl).toBe('https://demo.example/marketplace?q=brick');

    expect((await submit()).statusCode).toBe(201);
  });

  it.each([
    'javascript:alert(document.cookie)',
    'JAVASCRIPT:alert(1)',
    'data:text/html,<script>alert(1)</script>',
    'vbscript:msgbox(1)',
    'file:///etc/passwd',
    '/marketplace',
    `https://demo.example/${'a'.repeat(2048)}`,
  ])('refuses %s', async (pageUrl) => {
    const res = await submit(pageUrl);
    expect(res.statusCode).toBe(400);
    expect(res.json().error.code).toBe('VALIDATION_ERROR');
  });
});
