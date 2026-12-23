/**
 * When a passport's record is final. What a buyer bought must stay readable
 * as it was sold, so once any of a material has been sold (even if the rest
 * of its lot was then withdrawn, which frees the passport to be listed again)
 * its record no longer changes, nor after it is installed or retired.
 */
import { and, eq, inArray } from 'drizzle-orm';
import { listings, transactions, type db, type MaterialPassport } from '@trace/db';

export type DbTx = Parameters<Parameters<typeof db.transaction>[0]>[0];

const SOLD_STATUSES = ['sold', 'installed', 'decommissioned'];

/** Orders whose sale stands: delivered, or a problem resolved in its favour. */
const SOLD_ORDER_STATUSES = ['completed', 'resolved'];

/** Has any of this material been sold, or left the marketplace for good? */
export async function isRecordSold(
  executor: Pick<DbTx, 'select'>,
  passport: Pick<MaterialPassport, 'id' | 'status'>,
): Promise<boolean> {
  if (SOLD_STATUSES.includes(passport.status)) return true;
  const [sale] = await executor
    .select({ id: transactions.id })
    .from(transactions)
    .innerJoin(listings, eq(listings.id, transactions.listingId))
    .where(
      and(eq(listings.passportId, passport.id), inArray(transactions.status, SOLD_ORDER_STATUSES)),
    )
    .limit(1);
  return !!sale;
}

/**
 * May its holder still change the record or add photos? Not once it has sold,
 * nor while a lot is fully ordered: that ends when the order does, so
 * something that must not be lost meanwhile (an inspection's grade) asks
 * isRecordSold instead.
 */
export async function isRecordFinal(
  executor: Pick<DbTx, 'select'>,
  passport: Pick<MaterialPassport, 'id' | 'status'>,
): Promise<boolean> {
  return passport.status === 'reserved' || isRecordSold(executor, passport);
}
