/**
 * When a passport's record is final. What a buyer bought must stay readable
 * as it was sold, so once any of a material has been sold (even if the rest
 * of its lot was then withdrawn, which frees the passport to be listed again)
 * its record no longer changes; nor does it while a lot is fully ordered, or
 * after the material is installed or retired.
 */
import { and, eq, inArray } from 'drizzle-orm';
import { listings, transactions, type db, type MaterialPassport } from '@trace/db';

export type DbTx = Parameters<Parameters<typeof db.transaction>[0]>[0];

const FINAL_STATUSES = ['reserved', 'sold', 'installed', 'decommissioned'];

/** Orders whose sale stands: delivered, or a problem resolved in its favour. */
const SOLD_ORDER_STATUSES = ['completed', 'resolved'];

export async function isRecordFinal(
  executor: Pick<DbTx, 'select'>,
  passport: Pick<MaterialPassport, 'id' | 'status'>,
): Promise<boolean> {
  if (FINAL_STATUSES.includes(passport.status)) return true;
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
