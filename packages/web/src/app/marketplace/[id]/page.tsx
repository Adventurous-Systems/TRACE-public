'use client';

import { OriginBadge } from '@/components/passport/OriginBadge';
import { useEffect, useState } from 'react';
import { useParams, useRouter } from 'next/navigation';
import Link from 'next/link';
import { ApiError, marketplace, type ListingSummary } from '@/lib/api-client';
import { formatQuantity, perUnit, unitLabel } from '@trace/core';
import {
  defaultOrderQuantity,
  keepsLastUnit,
  orderableOf,
  orderQuantityProblem,
} from '@/lib/order-quantity';
import { listingStatus } from '@/lib/orders';
import { canCreateListing } from '@/lib/auth';
import { useSession } from '@/lib/session';
import { AccountNav } from '@/components/marketplace/AccountNav';
import { categoryLabel, subcategoryLabel } from '@/lib/categories';
import { getErrorMessage } from '@/lib/api-errors';
import { track, priceBand } from '@/lib/analytics';
import { toast } from '@/components/ui/use-toast';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent } from '@/components/ui/card';
import { LoadFailure } from '@/components/ui/load-state';
import { Logo } from '@/components/ui/Logo';
import { shippingMethodLabel, formatPrice } from '@/lib/format';
import { ListingPhoto } from '@/components/marketplace/ListingPhoto';

function PriceUnit({ unit }: { unit: string | null | undefined }) {
  const per = perUnit(unit);
  return per ? (
    <>
      {' '}
      <span className="ml-1 text-base font-medium text-gray-500">{per}</span>
    </>
  ) : null;
}

const LISTING_STATUS_LABELS: Record<string, string> = {
  active: 'Available',
  reserved: 'Reserved',
  sold: 'Sold',
  cancelled: 'No longer available',
  expired: 'Expired',
};

function listingStatusLabel(status: string): string {
  return LISTING_STATUS_LABELS[status] ?? status;
}

export default function ListingDetailPage() {
  const params = useParams<{ id: string }>();
  const router = useRouter();
  const [listing, setListing] = useState<ListingSummary | null>(null);
  const [loading, setLoading] = useState(true);
  // Only a 404 means there is no such listing; anything else is our failure.
  const [loadError, setLoadError] = useState<string | null>(null);
  const [offerLoading, setOfferLoading] = useState(false);
  const [notes, setNotes] = useState('');
  const [quantity, setQuantity] = useState(1);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const { user, signOut } = useSession();

  function load() {
    setLoading(true);
    setLoadError(null);
    marketplace
      .getListing(params.id)
      .then((found) => {
        setListing(found);
        setQuantity(defaultOrderQuantity(found));
      })
      .catch((e: unknown) => {
        if (!(e instanceof ApiError && e.status === 404)) {
          setLoadError(getErrorMessage(e, 'load this listing'));
        }
      })
      .finally(() => setLoading(false));
  }

  useEffect(load, [params.id]);

  async function handleMakeOffer() {
    if (!user) {
      router.push(`/login?next=${encodeURIComponent(`/marketplace/${params.id}`)}`);
      return;
    }

    setOfferLoading(true);
    setError('');
    try {
      const offerPayload: { listingId: string; quantity: number; notes?: string } = {
        listingId: params.id,
        quantity,
      };
      if (notes) offerPayload.notes = notes;
      await marketplace.makeOffer(offerPayload);
      track('make-offer', {
        listingCategory: listing?.passport?.categoryL1 ?? 'unknown',
        hasCustomNote: notes.trim().length > 0,
        priceBand: priceBand(listing?.pricePence ?? 0),
      });
      setSuccess(
        'Order placed. The seller accepts or rejects it; follow it under Orders, where they see it too.',
      );
      toast({ title: 'Order placed', description: 'Track it in your Orders.', variant: 'success' });
    } catch (e) {
      // A refusal (400/409) nearly always means the lot changed after this
      // page loaded. Show what is true now instead of a bare failure; the
      // server's own wording is never shown (J-10).
      const changed =
        e instanceof ApiError && (e.status === 409 || e.status === 400)
          ? await marketplace.getListing(params.id).catch(() => null)
          : null;
      if (changed) {
        setListing(changed);
        setQuantity(defaultOrderQuantity(changed));
        const now = listingStatus(changed);
        setError(
          now === 'expired'
            ? 'This listing has expired, so it takes no new orders.'
            : now !== 'active' || orderableOf(changed) < 1
              ? 'Someone else has just ordered the rest of this lot.'
              : `This lot changed while you were looking at it: ${formatQuantity(changed.quantityAvailable, changed.passport.unitOfMeasure)} left now. Check the quantity and order again.`,
        );
      } else {
        setError(getErrorMessage(e, 'place this order'));
      }
    } finally {
      setOfferLoading(false);
    }
  }

  if (loading) {
    return (
      <div className="min-h-screen bg-gray-50 flex items-center justify-center">
        <p className="text-gray-400 text-sm">Loading…</p>
      </div>
    );
  }

  if (loadError) {
    return (
      <div className="min-h-screen bg-gray-50 flex items-center justify-center">
        <LoadFailure message={loadError} onRetry={load} />
      </div>
    );
  }

  if (!listing) {
    return (
      <div className="min-h-screen bg-gray-50 flex items-center justify-center">
        <p className="text-gray-400 text-sm">Listing not found.</p>
      </div>
    );
  }

  const quantityProblem = orderQuantityProblem(quantity, listing);

  return (
    <div className="min-h-screen bg-gray-50">
      <header className="bg-white border-b sticky top-0 z-50">
        <div className="max-w-4xl mx-auto px-4 flex items-center justify-between h-14">
          <Link
            href="/marketplace"
            className="flex items-center gap-2 text-sm text-gray-600 hover:text-gray-900"
          >
            ← Marketplace
          </Link>
          <div className="flex items-center gap-3">
            <AccountNav
              user={user}
              onSignOut={() => void signOut()}
              loginNext={`/marketplace/${params.id}`}
            />
            <Link href="/" className="flex items-center" aria-label="TRACE home">
              <Logo className="h-6" />
            </Link>
          </div>
        </div>
      </header>

      <main className="max-w-4xl mx-auto px-4 py-8">
        <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
          {/* Main info */}
          <div className="md:col-span-2 space-y-4">
            <div className="aspect-[4/3] w-full overflow-hidden rounded-xl border bg-gray-100">
              <ListingPhoto src={listing.passport.photo} alt={listing.passport.productName} />
            </div>
            <div>
              <h1 className="text-2xl font-bold">{listing.passport.productName}</h1>
              <p className="text-gray-500">
                {categoryLabel(listing.passport.categoryL1, listing.passport.categoryL2)}
              </p>
            </div>

            <div className="flex items-center gap-3 flex-wrap">
              {listing.passport.conditionGrade && (
                <Badge className="text-base px-3 py-1">
                  Grade {listing.passport.conditionGrade}
                </Badge>
              )}
              <OriginBadge origin={listing.passport.origin} className="text-sm" />
              {listingStatus(listing) !== 'active' && (
                <Badge variant="outline">{listingStatusLabel(listingStatus(listing))}</Badge>
              )}
            </div>

            {listing.passport.conditionNotes && (
              <Card>
                <CardContent className="p-4">
                  <p className="text-sm font-medium mb-1">Condition notes</p>
                  <p className="text-sm text-gray-600">{listing.passport.conditionNotes}</p>
                </CardContent>
              </Card>
            )}

            <Card>
              <CardContent className="p-4 space-y-2">
                <p className="text-sm font-medium">Material details</p>
                <dl className="grid grid-cols-2 gap-x-4 gap-y-1 text-sm">
                  <dt className="text-gray-500">Category</dt>
                  <dd>{categoryLabel(listing.passport.categoryL1)}</dd>
                  {listing.passport.categoryL2 && (
                    <>
                      <dt className="text-gray-500">Subcategory</dt>
                      <dd>
                        {subcategoryLabel(listing.passport.categoryL1, listing.passport.categoryL2)}
                      </dd>
                    </>
                  )}
                  {listing.passport.carbonSavingsVsNew && (
                    <>
                      <dt className="text-gray-500">Carbon savings</dt>
                      <dd className="text-green-600">
                        {listing.passport.carbonSavingsVsNew} kgCO₂e
                        {listing.passport.unitOfMeasure
                          ? ` ${perUnit(listing.passport.unitOfMeasure)}`
                          : ''}
                        {listing.quantityAvailable > 1 && (
                          <span className="block text-xs text-gray-500">
                            {Math.round(
                              Number(listing.passport.carbonSavingsVsNew) *
                                listing.quantityAvailable,
                            ).toLocaleString('en-GB')}{' '}
                            kgCO₂e for the{' '}
                            {formatQuantity(
                              listing.quantityAvailable,
                              listing.passport.unitOfMeasure,
                            )}{' '}
                            available
                          </span>
                        )}
                      </dd>
                    </>
                  )}
                  <dt className="text-gray-500">Available</dt>
                  <dd>
                    {formatQuantity(listing.quantityAvailable, listing.passport.unitOfMeasure)}
                    {listing.quantityAvailable !== listing.quantity &&
                      ` of ${formatQuantity(listing.quantity, listing.passport.unitOfMeasure)}`}
                  </dd>
                  {listing.minOrderQuantity > 1 && (
                    <>
                      <dt className="text-gray-500">Minimum order</dt>
                      <dd>
                        {formatQuantity(listing.minOrderQuantity, listing.passport.unitOfMeasure)}
                      </dd>
                    </>
                  )}
                  <dt className="text-gray-500">Currency</dt>
                  <dd>{listing.currency}</dd>
                  <dt className="text-gray-500">Supplier hub</dt>
                  <dd>{listing.organisation.name}</dd>
                </dl>
              </CardContent>
            </Card>

            {/* Passport link */}
            <Link
              href={`/passport/${listing.passportId}`}
              className="text-sm text-brand-600 hover:underline"
            >
              View full material passport →
            </Link>
          </div>

          {/* Purchase panel */}
          <div className="space-y-4">
            <Card className="trace-showcase-only">
              <CardContent className="p-5 space-y-3">
                <p className="text-3xl font-bold text-brand-700">
                  {formatPrice(listing.pricePence)}
                  <PriceUnit unit={listing.passport.unitOfMeasure} />
                </p>
                <p className="text-sm text-gray-600">
                  This public research showcase is read-only. Transactions and offers are disabled.
                </p>
              </CardContent>
            </Card>
            <Card className="trace-self-hosted-only">
              <CardContent className="p-5 space-y-4">
                <div>
                  <p className="text-3xl font-bold text-brand-700">
                    {formatPrice(listing.pricePence)}
                    <PriceUnit unit={listing.passport.unitOfMeasure} />
                  </p>
                  <p className="text-xs text-gray-400 mt-0.5">
                    GBP · price includes VAT if applicable
                  </p>
                </div>

                {/* Above the form, so it still shows when the lot has just been
                    fully ordered and the form is gone. */}
                {error && <p className="text-xs text-red-600">{error}</p>}
                {user?.organisationId && user.organisationId === listing.organisationId ? (
                  /* A seller can't order from their own organisation's lot. */
                  <div className="text-sm text-gray-600 bg-gray-50 border rounded-md p-3 space-y-2">
                    <p>This is your organisation&apos;s listing.</p>
                    <div className="flex flex-wrap gap-x-4 gap-y-1">
                      {canCreateListing(user) &&
                        ['active', 'reserved', 'expired'].includes(listingStatus(listing)) && (
                          <Link
                            href={`/listings/${listing.id}/edit`}
                            className="font-medium text-brand-600 hover:underline"
                          >
                            Edit this listing
                          </Link>
                        )}
                      <Link href="/listings" className="font-medium text-brand-600 hover:underline">
                        Manage listings
                      </Link>
                    </div>
                  </div>
                ) : listingStatus(listing) === 'active' ? (
                  !user ? (
                    /* Logged-out visitors get a sign-up CTA, never a buy button. */
                    <div className="space-y-3">
                      <Link
                        href={`/register?next=${encodeURIComponent(`/marketplace/${params.id}`)}`}
                        className="block"
                      >
                        <Button className="w-full bg-brand-600 hover:bg-brand-700">
                          Sign up to buy this material
                        </Button>
                      </Link>
                      <p className="text-xs text-gray-500 text-center">
                        Already have an account?{' '}
                        <Link
                          href={`/login?next=${encodeURIComponent(`/marketplace/${params.id}`)}`}
                          className="text-brand-600 hover:underline"
                        >
                          Sign in
                        </Link>
                      </p>
                    </div>
                  ) : success ? (
                    <div className="text-sm text-green-700 bg-green-50 border border-green-200 rounded-md p-3 space-y-2">
                      <p>{success}</p>
                      <Link href="/transactions" className="font-medium hover:underline">
                        View orders
                      </Link>
                    </div>
                  ) : orderableOf(listing) < 1 ? (
                    /* The demo keeps a curated lot's last unit on the marketplace. */
                    <p className="text-sm text-gray-600 text-center">
                      This is the last one of this lot. On the demo it stays on the marketplace, so
                      it can&apos;t be ordered.
                    </p>
                  ) : (
                    <form
                      className="space-y-4"
                      onSubmit={(e) => {
                        e.preventDefault();
                        if (!offerLoading && quantityProblem === null) void handleMakeOffer();
                      }}
                    >
                      <div className="space-y-1">
                        <label htmlFor="order-quantity" className="text-sm font-medium">
                          Quantity
                          {listing.passport.unitOfMeasure &&
                            listing.passport.unitOfMeasure !== 'each' &&
                            ` (${unitLabel(listing.passport.unitOfMeasure)})`}
                        </label>
                        <input
                          id="order-quantity"
                          type="number"
                          inputMode="numeric"
                          min={1}
                          max={orderableOf(listing)}
                          step={1}
                          value={Number.isNaN(quantity) ? '' : quantity}
                          onChange={(e) => setQuantity(e.target.valueAsNumber)}
                          className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                        />
                        {quantityProblem ? (
                          <p className="text-xs text-red-600">{quantityProblem}</p>
                        ) : (
                          <p className="text-sm text-gray-700">
                            Total{' '}
                            <span className="font-semibold">
                              {formatPrice(listing.pricePence * quantity)}
                            </span>
                          </p>
                        )}
                        {keepsLastUnit(listing) && !quantityProblem && (
                          <p className="text-xs text-gray-500">
                            On the demo the last one of a lot stays on the marketplace: you can
                            order up to {orderableOf(listing).toLocaleString('en-GB')}.
                          </p>
                        )}
                        {orderableOf(listing) < listing.minOrderQuantity && (
                          <p className="text-xs text-gray-500">
                            Less than the minimum order is left, so you can order what remains.
                          </p>
                        )}
                      </div>
                      <textarea
                        placeholder="Add a note to the seller (optional)"
                        value={notes}
                        onChange={(e) => setNotes(e.target.value)}
                        rows={3}
                        className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring resize-none"
                      />
                      <Button
                        type="submit"
                        className="w-full bg-brand-600 hover:bg-brand-700"
                        disabled={offerLoading || quantityProblem !== null}
                      >
                        {offerLoading ? 'Placing order…' : 'Order at asking price'}
                      </Button>
                      <p className="text-xs text-gray-400 text-center">
                        The seller accepts or rejects your order.
                      </p>
                    </form>
                  )
                ) : (
                  <p className="text-sm text-gray-500 text-center">
                    This listing is {listingStatusLabel(listingStatus(listing)).toLowerCase()}.
                  </p>
                )}
              </CardContent>
            </Card>

            {/* Shipping options */}
            {listing.shippingOptions.length > 0 && (
              <Card>
                <CardContent className="p-4 space-y-2">
                  <p className="text-sm font-medium">Shipping / collection</p>
                  {listing.shippingOptions.map((opt, i) => (
                    <div key={i} className="text-sm text-gray-600">
                      <span className="font-medium">{shippingMethodLabel(opt.method)}</span>
                      {opt.deliveryCostPence !== undefined && (
                        <span>
                          {' '}
                          ·{' '}
                          {opt.deliveryCostPence === 0
                            ? 'Free'
                            : formatPrice(opt.deliveryCostPence)}
                        </span>
                      )}
                      {opt.deliveryRadiusMiles && (
                        <span> within {opt.deliveryRadiusMiles} miles</span>
                      )}
                      {opt.notes && <p className="mt-0.5">{opt.notes}</p>}
                    </div>
                  ))}
                </CardContent>
              </Card>
            )}
          </div>
        </div>
      </main>
    </div>
  );
}
