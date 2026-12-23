'use client';

import { OriginBadge } from '@/components/passport/OriginBadge';
import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useSession } from '@/lib/session';
import { track } from '@/lib/analytics';
import { marketplace, type ListingSummary } from '@/lib/api-client';
import { formatPrice } from '@/lib/format';
import { perUnit, MATERIAL_CATEGORIES, getCategoryBySlug } from '@trace/core';
import { subcategoryLabel } from '@/lib/categories';
import { AccountNav } from '@/components/marketplace/AccountNav';
import { Card, CardContent } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { LoadFailure } from '@/components/ui/load-state';
import { getErrorMessage } from '@/lib/api-errors';
import { CountUp } from '@/components/ui/count-up';
import { Logo } from '@/components/ui/Logo';
import { DemoGuide } from '@/components/DemoGuide';
import { ListingPhoto } from '@/components/marketplace/ListingPhoto';
import { Recycle, Leaf } from 'lucide-react';

const CONDITION_COLORS: Record<string, 'default' | 'success' | 'warning' | 'outline'> = {
  A: 'success',
  B: 'success',
  C: 'warning',
  D: 'outline',
};

const SEARCH_PAUSE_MS = 300;

export default function MarketplacePage() {
  const [items, setItems] = useState<ListingSummary[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  // What is typed, and what is searched for: the search follows a pause in
  // typing, not every key.
  const [typed, setTyped] = useState('');
  const [q, setQ] = useState('');
  const [categoryL1, setCategoryL1] = useState('');
  const [conditionGrade, setConditionGrade] = useState('');
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const { user, signOut } = useSession();
  const [stats, setStats] = useState<{ totalCarbonSavedKg: number; activeCount: number } | null>(
    null,
  );
  // Which categories/grades browse can actually return. Starts as the full
  // lists — every option available, same as before this existed — and narrows
  // only once facets resolves, so a slow or failed fetch is never worse than
  // today, just not yet narrowed.
  const [categoryOptions, setCategoryOptions] = useState(MATERIAL_CATEGORIES);
  const [gradeOptions, setGradeOptions] = useState<string[]>(['A', 'B', 'C', 'D']);
  const searchTrackTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    marketplace
      .stats()
      .then(setStats)
      .catch(() => {});
    marketplace
      .facets()
      .then((facets) => {
        setCategoryOptions(MATERIAL_CATEGORIES.filter((c) => facets.categoryL1.includes(c.slug)));
        setGradeOptions(['A', 'B', 'C', 'D'].filter((g) => facets.conditionGrade.includes(g)));
      })
      .catch(() => {});
  }, []);

  useEffect(() => {
    if (typed === q) return;
    const timer = setTimeout(() => {
      setQ(typed);
      setPage(1);
    }, SEARCH_PAUSE_MS);
    return () => clearTimeout(timer);
  }, [typed, q]);

  useEffect(() => {
    // Set once a newer search has started: its answer is the one to show,
    // whichever arrives last.
    let superseded = false;
    setLoading(true);
    setLoadError(null);
    const params = new URLSearchParams({ page: String(page), limit: '20' });
    if (q) params.set('q', q);
    if (categoryL1) params.set('categoryL1', categoryL1);
    if (conditionGrade) params.set('conditionGrade', conditionGrade);

    marketplace
      .search(params)
      .then((res) => {
        if (superseded) return;
        setItems(res.data ?? []);
        setTotal(res.total ?? 0);
        // Only a genuine search/filter/pagination is worth an event (not the bare
        // marketplace landing — that's already a pageview). Debounced so a typed
        // query collapses into one event instead of firing per keystroke.
        if (q || categoryL1 || conditionGrade || page > 1) {
          if (searchTrackTimer.current) clearTimeout(searchTrackTimer.current);
          searchTrackTimer.current = setTimeout(() => {
            track('marketplace-search', {
              filterCategory: categoryL1 || 'all',
              conditionGrade: conditionGrade || 'any',
              resultsCount: res.total ?? 0,
              page,
              hasQuery: q.length > 0,
            });
          }, 600);
        }
      })
      .catch((e: unknown) => {
        if (!superseded) setLoadError(getErrorMessage(e, 'load the marketplace'));
      })
      .finally(() => {
        if (!superseded) setLoading(false);
      });
    return () => {
      superseded = true;
    };
  }, [page, q, categoryL1, conditionGrade, attempt]);

  const totalPages = Math.ceil(total / 20);
  const hasActiveFilters = Boolean(q || categoryL1 || conditionGrade || page > 1);

  function handleSignOut() {
    void signOut();
  }

  return (
    <div className="min-h-screen bg-gray-50">
      {/* Header */}
      <header className="bg-white border-b sticky top-0 z-50">
        <div className="max-w-7xl mx-auto px-4 flex items-center justify-between h-14">
          <Link href="/" className="flex items-center gap-2" aria-label="TRACE Marketplace home">
            <Logo className="h-7" />
            <span className="font-semibold text-sm text-gray-500 hidden sm:inline">
              Marketplace
            </span>
          </Link>
          <AccountNav user={user} onSignOut={handleSignOut} />
        </div>
      </header>

      <main className="max-w-7xl mx-auto px-4 py-8 space-y-6">
        <div>
          <h1 className="text-3xl font-bold">Material Marketplace</h1>
          <p className="text-gray-500 mt-1">
            Browse reclaimed, surplus and circular construction materials from Stirling Reuse Hub.
          </p>
        </div>

        <DemoGuide />

        {stats && stats.totalCarbonSavedKg > 0 && (
          <div className="flex items-center gap-2 rounded-lg border border-green-200 bg-green-50 px-4 py-2.5 text-sm text-green-800 motion-safe:animate-fade-in-up">
            <Recycle className="h-4 w-4 shrink-0" />
            <span>
              Reusing everything listed here saves{' '}
              <CountUp value={stats.totalCarbonSavedKg} className="font-bold" /> kg CO₂e compared
              with new materials, across {stats.activeCount} material
              {stats.activeCount !== 1 ? 's' : ''}
            </span>
          </div>
        )}

        {/* Filters */}
        <div className="flex flex-wrap gap-3">
          <input
            type="text"
            placeholder="Search materials..."
            aria-label="Search materials"
            value={typed}
            onChange={(e) => setTyped(e.target.value)}
            className="h-9 rounded-md border border-input bg-white px-3 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring w-64"
          />
          <select
            aria-label="Filter by category"
            value={categoryL1}
            onChange={(e) => {
              setCategoryL1(e.target.value);
              setPage(1);
            }}
            className="h-9 rounded-md border border-input bg-white px-3 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <option value="">All categories</option>
            {/* D-08: option values must be the slugs the API filters on
                (materialPassports.categoryL1), not the display labels — the
                two were previously the same hardcoded list, but the API
                never matched labels against stored slugs, so every category
                selection silently returned zero results.
                Narrowed to /marketplace/facets — a category with no active
                listing would otherwise dead-end in "No listings match your
                search" every time it's picked. */}
            {categoryOptions.map((c) => (
              <option key={c.slug} value={c.slug}>
                {c.label}
              </option>
            ))}
          </select>
          <select
            aria-label="Filter by condition grade"
            value={conditionGrade}
            onChange={(e) => {
              setConditionGrade(e.target.value);
              setPage(1);
            }}
            className="h-9 rounded-md border border-input bg-white px-3 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <option value="">Any condition</option>
            {gradeOptions.map((g) => (
              <option key={g} value={g}>
                Grade {g}
              </option>
            ))}
          </select>
        </div>

        {/* Listings grid */}
        {loading ? (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
            {Array.from({ length: 8 }).map((_, i) => (
              <div key={i} className="rounded-lg border p-4 space-y-3">
                <Skeleton className="aspect-square w-full" />
                <Skeleton className="h-4 w-3/4" />
                <Skeleton className="h-3 w-1/2" />
              </div>
            ))}
          </div>
        ) : loadError ? (
          <LoadFailure message={loadError} onRetry={() => setAttempt((n) => n + 1)} />
        ) : items.length === 0 ? (
          <div className="py-16 text-center space-y-3">
            {hasActiveFilters ? (
              <>
                <p className="text-gray-400">No listings match your search.</p>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    setTyped('');
                    setQ('');
                    setCategoryL1('');
                    setConditionGrade('');
                    setPage(1);
                  }}
                >
                  Clear filters
                </Button>
              </>
            ) : (
              <>
                <p className="text-gray-400">No listings right now.</p>
                <p className="trace-public-buyer-demo-only text-sm text-gray-400 max-w-md mx-auto">
                  Someone likely just reserved the last lot of every product — the catalogue
                  replenishes automatically, so check back soon.
                </p>
              </>
            )}
          </div>
        ) : (
          <>
            <p className="text-sm text-gray-500">
              {total} listing{total !== 1 ? 's' : ''}
            </p>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
              {items.map((listing) => (
                <Link
                  key={listing.id}
                  href={`/marketplace/${listing.id}`}
                  className="group block h-full"
                >
                  <Card className="h-full overflow-hidden cursor-pointer transition-all group-hover:shadow-lg motion-safe:group-hover:-translate-y-0.5">
                    <div className="relative aspect-square overflow-hidden bg-gray-100">
                      <ListingPhoto
                        src={listing.passport.photo}
                        alt={listing.passport.productName}
                      />
                      {listing.passport.carbonSavingsVsNew && (
                        <span className="absolute left-2 top-2 inline-flex items-center gap-1 rounded-full bg-green-600/90 px-2 py-0.5 text-xs font-medium text-white backdrop-blur-sm">
                          <Leaf className="h-3 w-3" /> {listing.passport.carbonSavingsVsNew} kgCO₂e
                          {listing.passport.unitOfMeasure
                            ? ` ${perUnit(listing.passport.unitOfMeasure)}`
                            : ''}
                        </span>
                      )}
                      {listing.passport.conditionGrade && (
                        <Badge
                          variant={CONDITION_COLORS[listing.passport.conditionGrade] ?? 'outline'}
                          className="absolute right-2 top-2"
                        >
                          Grade {listing.passport.conditionGrade}
                        </Badge>
                      )}
                    </div>
                    <CardContent className="p-4 space-y-1">
                      <p
                        className="font-semibold text-sm leading-tight line-clamp-2"
                        title={listing.passport.productName}
                      >
                        {listing.passport.productName}
                      </p>
                      <p className="text-xs text-gray-500">
                        {getCategoryBySlug(listing.passport.categoryL1)?.label ??
                          listing.passport.categoryL1}
                        {listing.passport.categoryL2
                          ? ` · ${subcategoryLabel(listing.passport.categoryL1, listing.passport.categoryL2)}`
                          : ''}
                      </p>
                      <OriginBadge origin={listing.passport.origin} />
                      <div className="flex items-center justify-between pt-1">
                        <span className="text-lg font-bold text-brand-700">
                          {formatPrice(listing.pricePence)}
                          {listing.passport.unitOfMeasure && (
                            <span className="ml-0.5 text-xs font-medium text-gray-500">
                              {' '}
                              {perUnit(listing.passport.unitOfMeasure)}
                            </span>
                          )}
                        </span>
                        <span className="text-xs text-gray-400 truncate max-w-[55%]">
                          {listing.organisation.name}
                        </span>
                      </div>
                    </CardContent>
                  </Card>
                </Link>
              ))}
            </div>
          </>
        )}

        {/* Pagination */}
        {totalPages > 1 && (
          <div className="flex items-center justify-between">
            <Button
              variant="outline"
              size="sm"
              onClick={() => setPage((p) => Math.max(1, p - 1))}
              disabled={page === 1}
            >
              Previous
            </Button>
            <span className="text-sm text-gray-500">
              {page} / {totalPages}
            </span>
            <Button
              variant="outline"
              size="sm"
              onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
              disabled={page === totalPages}
            >
              Next
            </Button>
          </div>
        )}
      </main>
    </div>
  );
}
