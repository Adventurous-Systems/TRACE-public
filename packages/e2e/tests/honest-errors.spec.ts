import { test, expect, request as pwRequest } from '@playwright/test';
import { API_URL, statePath } from '../fixtures/accounts';
import { createListedPassport, sessionToken } from '../fixtures/api';
import { uniqueName } from '../fixtures/test-helpers';

/**
 * What the site says when something fails has to be true (hardening,
 * 2026-12-23): a page that couldn't load used to say there was nothing there,
 * and a mistyped passport link said the service was down.
 */
const LISTINGS = '**/api/v1/marketplace/listings?*';
const nothing = { success: true, data: { data: [], total: 0, page: 1, limit: 20 } };

test.describe('When loading fails', () => {
  test('the marketplace says so, and recovers on "Try again"', async ({ page }) => {
    await page.route(LISTINGS, (route) => route.abort());
    await page.goto('/marketplace');
    await expect(page.getByText(/couldn't reach the TRACE API/i)).toBeVisible();
    await expect(page.getByText('No listings right now.')).toHaveCount(0);

    await page.unroute(LISTINGS);
    await page.getByRole('button', { name: 'Try again' }).click();
    await expect(page.locator('a[href^="/marketplace/"]').first()).toBeVisible();
  });

  test('a listing says so, and only a missing one is "not found"', async ({ page }) => {
    const url = '/marketplace/00000000-0000-4000-8000-000000000000';
    await page.goto(url);
    await expect(page.getByText('Listing not found.')).toBeVisible();
    await page.route('**/api/v1/marketplace/listings/*', (route) => route.abort());
    await page.goto(url);
    await expect(page.getByText(/couldn't reach the TRACE API/i)).toBeVisible();
  });

  test('orders and new listing say so', async ({ browser }) => {
    const context = await browser.newContext({ storageState: statePath('supplier') });
    const page = await context.newPage();
    await page.route('**/api/v1/marketplace/transactions', (route) => route.abort());
    await page.route('**/api/v1/passports?*', (route) => route.abort());
    await page.goto('/transactions');
    await expect(page.getByText(/couldn't reach the TRACE API/i)).toBeVisible();
    await expect(page.getByText('No orders yet.')).toHaveCount(0);
    await page.goto('/listings/new');
    await expect(page.getByText(/couldn't reach the TRACE API/i)).toBeVisible();
    await expect(page.getByText(/no material can be listed yet/i)).toHaveCount(0);
    await context.close();
  });
});

test('a mistyped passport link is "not found", not a service failure', async ({ page }) => {
  await page.goto('/passport/not-a-real-id');
  await expect(page.getByRole('heading', { name: 'Passport not found' })).toBeVisible();
});

test('search waits for a pause, and a late answer never replaces a newer one', async ({ page }) => {
  const asked: string[] = [];
  await page.route(LISTINGS, async (route) => {
    const q = new URL(route.request().url()).searchParams.get('q') ?? '';
    asked.push(q);
    if (q !== 'slow') return route.fulfill({ json: nothing });
    // The older search answers last, with something to show.
    await new Promise((resolve) => setTimeout(resolve, 1500));
    return route.continue({ url: route.request().url().replace('q=slow', 'q=') });
  });
  await page.goto('/marketplace');
  const box = page.getByLabel('Search materials');
  await box.pressSequentially('slow', { delay: 30 });
  await expect.poll(() => asked).toContain('slow');
  await box.fill('zzz nothing');
  await expect(page.getByText('No listings match your search.')).toBeVisible();
  await page.waitForTimeout(2000);
  await expect(page.getByText('No listings match your search.')).toBeVisible();
  expect(asked.filter(Boolean)).toEqual(['slow', 'zzz nothing']);
});

test('a part-sold material shows its record is locked', async ({ browser }) => {
  const ctx = await pwRequest.newContext();
  const seller = { Authorization: `Bearer ${sessionToken('supplier')}` };
  const buyer = { Authorization: `Bearer ${sessionToken('buyer')}` };
  const { listingId, passportId } = await createListedPassport(ctx, sessionToken('supplier'), {
    productName: uniqueName('E2E Part Sold'),
    quantity: 10,
  });
  const order = await ctx.post(`${API_URL}/api/v1/marketplace/offers`, {
    headers: buyer,
    data: { listingId, quantity: 6 },
  });
  const orderUrl = `${API_URL}/api/v1/marketplace/transactions/${(await order.json()).data.id}`;
  const done = [
    await ctx.patch(orderUrl, { headers: seller, data: { action: 'accept' } }),
    await ctx.patch(orderUrl, { headers: buyer, data: { action: 'confirm_delivery' } }),
    await ctx.patch(`${API_URL}/api/v1/marketplace/listings/${listingId}`, {
      headers: seller,
      data: { action: 'cancel' },
    }),
  ];
  expect(done.map((r) => r.status())).toEqual([200, 200, 200]);
  await ctx.dispose();

  const context = await browser.newContext({ storageState: statePath('supplier') });
  const page = await context.newPage();
  await page.goto(`/passports/${passportId}`);
  await expect(page.getByText(/some of this material has been sold/i)).toBeVisible();
  await expect(page.getByRole('link', { name: 'Edit', exact: true })).toHaveCount(0);
  await expect(page.getByRole('button', { name: '+ Add photo' })).toHaveCount(0);
  // What is left can still go back on sale.
  await expect(page.getByRole('link', { name: 'List for sale' })).toBeVisible();
  await page.goto(`/passports/${passportId}/edit`);
  await expect(page.getByText(/some of this material has been sold/i)).toBeVisible();
  await context.close();
});
