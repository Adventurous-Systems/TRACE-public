/**
 * What must hold however requests arrive: one live listing per material, no
 * order stranded on a withdrawn lot, and a sold material's record kept as sold
 * (hardening, 2026-12-23). The races fire real simultaneous requests, several
 * times over, because one lucky ordering proves nothing.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import bcrypt from 'bcryptjs';
import { and, eq, inArray } from 'drizzle-orm';
import sharp from 'sharp';
import { db, listings, materialPassports, organisations, transactions, users } from '@trace/db';
import { SEED_TAG } from '@trace/core/constants/demo-catalogue';
import { createTestApp, getAuthHeader, type TestApp } from '../../test-utils.js';
import { searchListings } from './marketplace.service.js';

type Auth = { authorization: string };
const PASSWORD = 'IntegrityTest1234!';
const unique = () => `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

describe('marketplace record integrity', () => {
  let app: TestApp;
  let organisationId: string;
  let sellerId: string;
  let seller: Auth;
  let buyer: Auth;

  async function makeUser(role: string, orgId: string | null): Promise<{ id: string; auth: Auth }> {
    const email = `integrity-${role}-${unique()}@example.com`;
    const [user] = await db
      .insert(users)
      .values({
        email,
        passwordHash: await bcrypt.hash(PASSWORD, 10),
        name: `Integrity ${role}`,
        role,
        organisationId: orgId,
      })
      .returning();
    return { id: user!.id, auth: await getAuthHeader(app, email, PASSWORD) };
  }

  beforeAll(async () => {
    app = await createTestApp();
    const tag = unique();
    const [org] = await db
      .insert(organisations)
      .values({ name: `Integrity Org ${tag}`, type: 'hub', slug: `integrity-${tag}` })
      .returning();
    organisationId = org!.id;
    const supplier = await makeUser('supplier', organisationId);
    sellerId = supplier.id;
    seller = supplier.auth;
    buyer = (await makeUser('buyer', null)).auth;
  });

  afterAll(async () => {
    await app.close();
  });

  const newPassport = async (
    over: Partial<typeof materialPassports.$inferInsert> = {},
  ): Promise<string> => {
    const [passport] = await db
      .insert(materialPassports)
      .values({
        organisationId,
        registeredBy: sellerId,
        productName: `Integrity Material ${unique()}`,
        categoryL1: 'masonry',
        conditionGrade: 'B',
        conditionPhotos: ['http://localhost/p.jpg'],
        status: 'active',
        ...over,
      })
      .returning();
    return passport!.id;
  };
  const list = (passportId: string, quantity = 10) =>
    app.inject({
      method: 'POST',
      url: '/api/v1/marketplace/listings',
      headers: seller,
      payload: {
        passportId,
        pricePence: 100,
        quantity,
        shippingOptions: [{ method: 'collection' }],
      },
    });
  const listed = async (passportId: string, quantity = 10): Promise<string> => {
    const res = await list(passportId, quantity);
    expect(res.statusCode).toBe(201);
    return res.json<{ data: { id: string } }>().data.id;
  };
  const order = (listingId: string, quantity: number) =>
    app.inject({
      method: 'POST',
      url: '/api/v1/marketplace/offers',
      headers: buyer,
      payload: { listingId, quantity },
    });
  const cancel = (listingId: string) =>
    app.inject({
      method: 'PATCH',
      url: `/api/v1/marketplace/listings/${listingId}`,
      headers: seller,
      payload: { action: 'cancel' },
    });
  const step = (orderId: string, action: string, auth: Auth) =>
    app.inject({
      method: 'PATCH',
      url: `/api/v1/marketplace/transactions/${orderId}`,
      headers: auth,
      payload: { action },
    });
  const passportRow = async (id: string) =>
    (await db.query.materialPassports.findFirst({ where: eq(materialPassports.id, id) }))!;
  const editPassport = (id: string, payload: Record<string, unknown>) =>
    app.inject({ method: 'PATCH', url: `/api/v1/passports/${id}`, headers: seller, payload });
  const addPhoto = async (id: string) => {
    const image = await sharp({
      create: { width: 8, height: 8, channels: 3, background: 'red' },
    })
      .png()
      .toBuffer();
    const boundary = 'integrityBoundary';
    return app.inject({
      method: 'POST',
      url: `/api/v1/passports/${id}/photos`,
      headers: { ...seller, 'content-type': `multipart/form-data; boundary=${boundary}` },
      payload: Buffer.concat([
        Buffer.from(
          `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="a.png"\r\nContent-Type: image/png\r\n\r\n`,
        ),
        image,
        Buffer.from(`\r\n--${boundary}--\r\n`),
      ]),
    });
  };
  /** A lot of 10 with 6 sold, then withdrawn: its passport is free again. */
  const partSoldThenWithdrawn = async (): Promise<string> => {
    const passportId = await newPassport();
    const listingId = await listed(passportId);
    const orderId = (await order(listingId, 6)).json<{ data: { id: string } }>().data.id;
    expect((await step(orderId, 'accept', seller)).statusCode).toBe(200);
    expect((await step(orderId, 'confirm_delivery', buyer)).statusCode).toBe(200);
    expect((await cancel(listingId)).statusCode).toBe(200);
    expect((await passportRow(passportId)).status).toBe('active');
    return passportId;
  };

  it('two simultaneous requests to list one material make one listing', async () => {
    for (let round = 0; round < 10; round += 1) {
      const passportId = await newPassport();
      const results = await Promise.all([list(passportId), list(passportId), list(passportId)]);
      expect(results.map((r) => r.statusCode).sort()).toEqual([201, 409, 409]);
      const live = await db
        .select({ id: listings.id })
        .from(listings)
        .where(
          and(
            eq(listings.passportId, passportId),
            inArray(listings.status, ['active', 'reserved']),
          ),
        );
      expect(live).toHaveLength(1);
    }
  });

  it('the database itself refuses a second live listing for a material', async () => {
    const passportId = await newPassport();
    await listed(passportId);
    await expect(
      db.insert(listings).values({
        passportId,
        organisationId,
        sellerId,
        pricePence: 100,
        quantity: 1,
        quantityAvailable: 1,
        status: 'active',
      }),
    ).rejects.toMatchObject({ cause: { code: '23505' } });
  });

  it('an order and a withdrawal at the same moment never strand the order', async () => {
    for (let round = 0; round < 20; round += 1) {
      const listingId = await listed(await newPassport());
      const [placed, withdrawn] = await Promise.all([order(listingId, 1), cancel(listingId)]);
      // Exactly one wins; the other is told why.
      expect([placed.statusCode, withdrawn.statusCode].sort()).toEqual(
        placed.statusCode === 201 ? [201, 409] : [200, 409],
      );
      const listing = await db.query.listings.findFirst({ where: eq(listings.id, listingId) });
      const open = await db
        .select({ id: transactions.id })
        .from(transactions)
        .where(and(eq(transactions.listingId, listingId), eq(transactions.status, 'pending')));
      expect({ status: listing!.status, open: open.length }).toEqual(
        placed.statusCode === 201
          ? { status: 'active', open: 1 }
          : { status: 'cancelled', open: 0 },
      );
    }
  });

  it.each(['draft', 'installed', 'decommissioned', 'sold'])(
    'a %s material cannot be listed',
    async (status) => {
      const passportId = await newPassport({ status });
      expect((await list(passportId)).statusCode).toBe(409);
      expect((await passportRow(passportId)).status).toBe(status);
    },
  );

  it('a material that has part-sold keeps its record, and can still be listed again', async () => {
    const passportId = await partSoldThenWithdrawn();
    const before = await passportRow(passportId);

    const edit = await editPassport(passportId, { productName: 'Changed after sale' });
    expect(edit.statusCode).toBe(409);
    expect((await addPhoto(passportId)).statusCode).toBe(409);
    expect(await passportRow(passportId)).toEqual(before);

    expect((await list(passportId, 4)).statusCode).toBe(201);
  });

  it("the seller's own check is recorded but no longer re-grades a sold material", async () => {
    const hubAdmin = (await makeUser('hub_admin', organisationId)).auth;
    const check = async (passportId: string) => {
      const res = await app.inject({
        method: 'POST',
        url: '/api/v1/quality/reports',
        headers: hubAdmin,
        payload: { passportId, overallGrade: 'D' },
      });
      expect(res.statusCode).toBe(201);
      return (await passportRow(passportId)).conditionGrade;
    };
    expect(await check(await newPassport())).toBe('D');
    expect(await check(await partSoldThenWithdrawn())).toBe('B');
    // Fully ordered is not sold: the order may still fall through.
    expect(await check(await newPassport({ status: 'reserved' }))).toBe('D');
  });

  it('a draft goes on sale once its seller saves it', async () => {
    const passportId = await newPassport({ status: 'draft' });
    expect((await list(passportId)).statusCode).toBe(409);
    expect((await editPassport(passportId, { conditionNotes: 'checked' })).statusCode).toBe(200);
    expect((await passportRow(passportId)).status).toBe('active');
    expect((await list(passportId)).statusCode).toBe(201);
  });

  it('tells the organisation, and nobody else, that the record is locked', async () => {
    const locked = await partSoldThenWithdrawn();
    const open = await newPassport();
    const read = async (id: string, headers: Partial<Auth>) =>
      (await app.inject({ method: 'GET', url: `/api/v1/passports/${id}`, headers })).json<{
        data: Record<string, unknown>;
      }>().data;
    expect((await read(locked, seller))['recordLocked']).toBe(true);
    expect((await read(open, seller))['recordLocked']).toBe(false);
    expect(await read(locked, {})).not.toHaveProperty('recordLocked');
  });

  it('a photo can be added while on sale, but not once sold or installed', async () => {
    const onSale = await newPassport();
    await listed(onSale);
    expect((await addPhoto(onSale)).statusCode).toBe(200);
    for (const status of ['reserved', 'sold', 'installed', 'decommissioned']) {
      expect((await addPhoto(await newPassport({ status }))).statusCode).toBe(409);
    }
  });

  it('an installed material cannot be edited', async () => {
    const passportId = await newPassport({ status: 'installed' });
    expect((await editPassport(passportId, { conditionNotes: 'x' })).statusCode).toBe(409);
  });

  it('an edit and a listing at the same moment never edit a material on sale', async () => {
    for (let round = 0; round < 10; round += 1) {
      const passportId = await newPassport();
      const [edit, listing] = await Promise.all([
        editPassport(passportId, { conditionNotes: `round ${round}` }),
        list(passportId),
      ]);
      expect(listing.statusCode).toBe(201);
      expect([200, 409]).toContain(edit.statusCode);
      const row = await passportRow(passportId);
      expect(row.status).toBe('listed');
      expect(row.conditionNotes).toBe(edit.statusCode === 200 ? `round ${round}` : null);
    }
  });

  it('a seller cannot mark a lot as part of the curated catalogue', async () => {
    const create = (customAttributes: Record<string, unknown>) =>
      app.inject({
        method: 'POST',
        url: '/api/v1/passports',
        headers: seller,
        payload: { productName: `Tag ${unique()}`, categoryL1: 'masonry', customAttributes },
      });
    for (const key of [
      'seedSource',
      'catalogueKey',
      'catalogueName',
      'demoLotNumber',
      'demoBatch',
    ]) {
      expect((await create({ [key]: SEED_TAG })).statusCode, key).toBe(400);
    }
    expect((await create({ siteNote: 'bay 4' })).statusCode).toBe(201);
    const passportId = await newPassport();
    const edit = await editPassport(passportId, { customAttributes: { seedSource: SEED_TAG } });
    expect(edit.statusCode).toBe(400);
  });

  it("editing a curated passport's attributes keeps its catalogue tag", async () => {
    const tag = { seedSource: SEED_TAG, catalogueKey: `integrity-${unique()}` };
    const passportId = await newPassport({ customAttributes: { ...tag, siteNote: 'old' } });
    const edit = await editPassport(passportId, { customAttributes: { siteNote: 'new' } });
    expect(edit.statusCode).toBe(200);
    expect((await passportRow(passportId)).customAttributes).toEqual({ ...tag, siteNote: 'new' });
  });

  it('sorts lots without a carbon figure last, and pages without repeats', async () => {
    const q = `Sortable ${unique()}`;
    for (const carbonSavingsVsNew of [null, '5', null, '9']) {
      await listed(await newPassport({ productName: q, carbonSavingsVsNew }));
    }
    // One creation time for all of them, so only the tiebreaker orders them.
    const page = async (sortBy: 'carbonSavingsVsNew' | 'pricePence', n: number, limit: number) =>
      (await searchListings({ q, sortBy, sortOrder: 'desc', page: n, limit })).data;
    const savings = (await page('carbonSavingsVsNew', 1, 10)).map(
      (l) => l.passport.carbonSavingsVsNew && Number(l.passport.carbonSavingsVsNew),
    );
    expect(savings).toEqual([9, 5, null, null]);
    const ids = [...(await page('pricePence', 1, 2)), ...(await page('pricePence', 2, 2))];
    expect(new Set(ids.map((l) => l.id)).size).toBe(4);
  });

  it('searches for % and _ as ordinary characters', async () => {
    const mark = unique();
    await listed(await newPassport({ productName: `Offcut 50% ${mark}` }));
    await listed(await newPassport({ productName: `Offcut 500 ${mark}` }));
    const found = async (q: string) =>
      (await searchListings({ q, sortBy: 'createdAt', sortOrder: 'desc', page: 1, limit: 20 }))
        .total;
    expect(await found(`50% ${mark}`)).toBe(1);
    expect(await found(`50_ ${mark}`)).toBe(0);
  });

  it('public listings do not say which account is selling', async () => {
    const listingId = await listed(await newPassport());
    const one = await app.inject({
      method: 'GET',
      url: `/api/v1/marketplace/listings/${listingId}`,
    });
    expect(one.json<{ data: object }>().data).not.toHaveProperty('sellerId');
    const all = await app.inject({ method: 'GET', url: '/api/v1/marketplace/listings' });
    for (const listing of all.json<{ data: { data: object[] } }>().data.data) {
      expect(listing).not.toHaveProperty('sellerId');
    }
  });

  it('a mistyped id is "not found", and unusable input is refused, not a 500', async () => {
    const listingId = await listed(await newPassport());
    const get = async (url: string) =>
      (await app.inject({ method: 'GET', url: `/api/v1${url}` })).statusCode;
    for (const url of [
      '/passports/not-a-uuid',
      '/passports/not-a-uuid/verify',
      '/passports/not-a-uuid/history',
      '/passports/not-a-uuid/certificate',
      '/marketplace/listings/not-a-uuid',
      '/quality/reports/passport/not-a-uuid',
      '/quality/reports/not-a-uuid',
    ]) {
      expect(await get(url), url).toBe(404);
    }
    expect(await get('/marketplace/listings?q=%00')).toBe(400);
    const empty = await app.inject({
      method: 'PATCH',
      url: `/api/v1/marketplace/listings/${listingId}`,
      headers: seller,
    });
    expect(empty.statusCode).toBe(400);
  });

  it('registering one email twice at once makes one account and one conflict', async () => {
    const payload = {
      email: `integrity-race-${unique()}@example.com`,
      password: PASSWORD,
      name: 'R',
    };
    const register = () => app.inject({ method: 'POST', url: '/api/v1/auth/register', payload });
    const results = await Promise.all([register(), register()]);
    expect(results.map((r) => r.statusCode).sort()).toEqual([201, 409]);
  });
});
