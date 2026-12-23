/**
 * Typed API client for the TRACE backend.
 * Used in both server components (directly) and client components (via TanStack Query).
 */

function getApiUrl(): string {
  const configured = process.env.NEXT_PUBLIC_API_URL?.trim();
  if (configured) {
    return configured.replace(/\/$/, '');
  }

  // In the browser, default to same-origin so staging/prod works behind a reverse proxy.
  // Keep localhost DX by defaulting to API on :3001 when running web on :3000.
  if (typeof window !== 'undefined') {
    const { hostname, protocol, port } = window.location;
    const isLocalHost =
      hostname === 'localhost' || hostname === '127.0.0.1' || hostname === '0.0.0.0';
    if (isLocalHost && port === '3000') {
      return `${protocol}//${hostname}:3001`;
    }
    return window.location.origin;
  }

  // Server-side fallback for local dev and server components.
  return (process.env.API_URL ?? 'http://localhost:3001').replace(/\/$/, '');
}

export class ApiError extends Error {
  constructor(
    public readonly code: string,
    message: string,
    public readonly status: number,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

/**
 * Fired on `window` when the API refuses a request for want of a session
 * (expired, revoked, or signed out in another tab). The session provider
 * listens and checks again (lib/session.tsx).
 */
export const SESSION_ENDED_EVENT = 'trace:session-ended';

function noteSessionEnded(path: string, status: number): void {
  // A wrong password on the sign-in form is a 401 too, but no session ended.
  if (status !== 401 || path.startsWith('/api/v1/auth/')) return;
  if (typeof window !== 'undefined') window.dispatchEvent(new Event(SESSION_ENDED_EVENT));
}

// The browser's session is an httpOnly cookie (M3a), sent with every call:
// `credentials: 'include'` covers the local stack too, where the API is on
// another port. No script can read the token.
async function request<T>(path: string, options: RequestInit = {}): Promise<T> {
  // JSON only when there is a body: Fastify refuses an empty body labelled
  // JSON (400), which is how sign-out once never reached the API.
  const headers: Record<string, string> = {
    ...(options.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
    ...(options.headers as Record<string, string>),
  };

  let res: Response;
  try {
    res = await fetch(`${getApiUrl()}${path}`, {
      ...options,
      headers,
      credentials: 'include',
    });
  } catch {
    throw new ApiError(
      'NETWORK_ERROR',
      'Unable to reach TRACE API. Check NEXT_PUBLIC_API_URL or reverse-proxy routing.',
      0,
    );
  }

  let json: unknown;
  try {
    json = await res.json();
  } catch {
    throw new ApiError('INVALID_RESPONSE', 'API returned a non-JSON response', res.status);
  }

  const payload = json as
    | { success: true; data: T }
    | { success: false; error: { code?: string; message?: string } };

  if (payload.success === true) {
    return payload.data;
  }

  if (payload.success === false) {
    noteSessionEnded(path, res.status);
    throw new ApiError(
      payload.error.code ?? 'API_ERROR',
      payload.error.message ?? 'Request failed',
      res.status,
    );
  }

  throw new ApiError('INVALID_RESPONSE', 'API returned an unexpected response shape', res.status);
}

// ─── Auth ─────────────────────────────────────────────────────────────────

export interface AuthResponse {
  token: string;
  user: {
    id: string;
    email: string;
    role: string;
    organisationId: string | null;
  };
}

export interface AccessRequest {
  id: string;
  userId: string;
  requestedRole: 'hub_staff' | 'hub_admin';
  organisationName: string | null;
  targetOrganisationId: string | null;
  notes: string | null;
  reviewNotes: string | null;
  status: 'pending' | 'approved' | 'rejected';
  reviewedBy: string | null;
  reviewedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface AccessRequestReview extends AccessRequest {
  user: {
    id: string;
    email: string;
    name: string;
    role: string;
    organisationId: string | null;
  } | null;
  targetOrganisation?: {
    id: string;
    name: string;
    slug: string;
    type: string;
    verified: boolean;
    blockchainAddress: string | null;
  } | null;
  reviewer?: {
    id: string;
    email: string;
    name: string;
    role: string;
    organisationId: string | null;
  } | null;
}

export interface AccessRequestOrganisation {
  id: string;
  name: string;
  slug: string;
  type: string;
  verified: boolean;
  blockchainAddress: string | null;
}

export const auth = {
  login: (email: string, password: string) =>
    request<AuthResponse>('/api/v1/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email, password }),
    }),

  register: (data: { name: string; email: string; password: string }) =>
    request<AuthResponse>('/api/v1/auth/register', {
      method: 'POST',
      body: JSON.stringify(data),
    }),

  me: () => request<AuthResponse['user']>('/api/v1/auth/me'),

  /** The signed-in user, or null: never a 401, so anonymous pages log no error. */
  session: () => request<AuthResponse['user'] | null>('/api/v1/auth/session'),

  logout: () => request<null>('/api/v1/auth/logout', { method: 'POST' }),
};

export const accessRequests = {
  submit: (data: {
    requestedRole: 'hub_staff' | 'hub_admin';
    organisationName: string;
    notes?: string | undefined;
  }) =>
    request<AccessRequest>('/api/v1/access-requests', {
      method: 'POST',
      body: JSON.stringify(data),
    }),

  mine: () => request<AccessRequest[]>('/api/v1/access-requests/mine'),

  list: (status?: 'pending' | 'approved' | 'rejected') =>
    request<AccessRequestReview[]>(`/api/v1/access-requests${status ? `?status=${status}` : ''}`),

  organisations: () =>
    request<AccessRequestOrganisation[]>('/api/v1/access-requests/organisations'),

  approve: (
    id: string,
    data: {
      role: 'hub_staff' | 'hub_admin';
      organisationId?: string | undefined;
      organisationName?: string | undefined;
      reviewNotes?: string | undefined;
    },
  ) =>
    request<AccessRequestReview>(`/api/v1/access-requests/${id}/approve`, {
      method: 'POST',
      body: JSON.stringify(data),
    }),

  reject: (
    id: string,
    data: {
      reviewNotes?: string | undefined;
    },
  ) =>
    request<AccessRequest>(`/api/v1/access-requests/${id}/reject`, {
      method: 'POST',
      body: JSON.stringify(data),
    }),

  updatePending: (
    id: string,
    data: {
      requestedRole: 'hub_staff' | 'hub_admin';
      organisationName: string;
      notes?: string | undefined;
      reviewNotes?: string | undefined;
    },
  ) =>
    request<AccessRequestReview>(`/api/v1/access-requests/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(data),
    }),

  updateApprovedUser: (
    id: string,
    data: {
      role: 'buyer' | 'hub_staff' | 'hub_admin';
      organisationId?: string | undefined;
      organisationName?: string | undefined;
      reviewNotes?: string | undefined;
    },
  ) =>
    request<AccessRequestReview>(`/api/v1/access-requests/${id}/approved-user`, {
      method: 'PATCH',
      body: JSON.stringify(data),
    }),

  updateOrganisation: (
    id: string,
    data: {
      name: string;
      verified: boolean;
    },
  ) =>
    request<AccessRequestOrganisation>(`/api/v1/access-requests/organisations/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(data),
    }),
};

// ─── Passports ───────────────────────────────────────────────────────────

export interface PassportSummary {
  id: string;
  productName: string;
  categoryL1: string;
  categoryL2: string | null;
  unitOfMeasure: string | null;
  conditionGrade: string | null;
  status: string;
  qrCodeUrl: string | null;
  conditionPhotos: string[];
  blockchainTxHash: string | null;
  blockchainAnchoredAt: string | null;
  createdAt: string;
  /** Only to the passport's organisation and the platform. */
  updatedAt?: string;
}

/** The passport's listing a visitor would go and see (on sale, else the one it sold through). */
export interface PassportListing {
  id: string;
  status: string;
  pricePence: number;
  currency: string;
  listedAt: string;
}

export interface PassportDetail extends PassportSummary {
  /** For its organisation: true once its record can no longer change. */
  recordLocked?: boolean;
  organisationId: string;
  gtin: string | null;
  serialNumber: string | null;
  digitalLinkUri: string | null;
  materialComposition: Array<{ material: string; percentage?: number; recycled?: boolean }>;
  dimensions: {
    length?: number;
    width?: number;
    height?: number;
    weight?: number;
    unit: string;
    weightUnit?: string;
  } | null;
  technicalSpecs: Record<string, unknown>;
  manufacturerName: string | null;
  countryOfOrigin: string | null;
  productionDate: string | null;
  gwpTotal: string | null;
  embodiedCarbon: string | null;
  recycledContent: string | null;
  epdReference: string | null;
  ceMarking: boolean;
  conditionNotes: string | null;
  /** reclaimed | surplus | new; null when the seller has not said. */
  origin: string | null;
  previousBuildingId: string | null;
  deconstructionDate: string | null;
  deconstructionMethod: string | null;
  reclaimedBy: string | null;
  remainingLifeEstimate: number | null;
  carbonSavingsVsNew: string | null;
  circularityScore: number | null;
  reuseSuitability: string[];
  handlingRequirements: string | null;
  hazardousSubstances: Array<{
    name: string;
    casNumber?: string;
    concentration?: string;
    hazardClass?: string;
  }>;
  blockchainPassportHash: string | null;
  verified?: boolean;
  listing?: PassportListing | null;
}

export interface PassportEvent {
  id: string;
  eventType: string;
  eventData: Record<string, unknown>;
  createdAt: string;
}

export interface PassportCertificate {
  passportId: string;
  status: 'pending' | 'verified' | 'failed' | 'simulated';
  certificateHash: string | null;
  certificateId: string | null;
  txHash: string | null;
  registeredAt: string | null;
  blockNumber: number | null;
  blockId: string | null;
  hub: { name: string; address: string | null } | null;
  onchainVerified: boolean | null;
  failureReason: string | null;
  lastAttemptAt: string | null;
  chainId: string | null;
  networkLabel: string | null;
}

export interface PassportListResponse {
  data: PassportSummary[];
  total: number;
  page: number;
  limit: number;
}

// ─── Marketplace ──────────────────────────────────────────────────────────

export interface ListingPassport {
  productName: string;
  categoryL1: string;
  categoryL2: string | null;
  unitOfMeasure: string | null;
  conditionGrade: string | null;
  conditionNotes: string | null;
  carbonSavingsVsNew: string | null;
  qrCodeUrl: string | null;
  /** reclaimed | surplus | new; null when the seller has not said. */
  origin?: string | null;
  photo?: string | null;
}

export interface ListingShippingOption {
  method: string;
  deliveryRadiusMiles?: number;
  deliveryCostPence?: number;
  notes?: string;
}

export interface ListingSummary {
  id: string;
  passportId: string;
  organisationId: string;
  pricePence: number;
  currency: string;
  /** The lot size, in the passport's unit of measure. */
  quantity: number;
  /** What open and completed orders have not taken. */
  quantityAvailable: number;
  /** How much one order may take; less than quantityAvailable when the demo keeps a lot's last unit. */
  orderableQuantity?: number;
  /** The smallest order a buyer may place, unless less than that is left. */
  minOrderQuantity: number;
  shippingOptions: ListingShippingOption[];
  status: string;
  expiresAt: string | null;
  createdAt: string;
  passport: ListingPassport;
  organisation: { name: string; slug: string };
}

export interface MarketplaceListResponse {
  data: ListingSummary[];
  total: number;
  page: number;
  limit: number;
}

export interface MarketplaceTransaction {
  id: string;
  listingId: string;
  buyerId: string;
  sellerId: string;
  /** How much of the lot the order takes. */
  quantity: number;
  /** The order total. */
  amountPence: number;
  status: string;
  disputeDeadline: string | null;
  notes: string | null;
  createdAt: string;
  /** The material the order is for (present on the user's order list). */
  productName?: string | null;
  passportId?: string | null;
  unitOfMeasure?: string | null;
  /** Placed before quantity ordering: it took the whole lot at one unit's price. */
  legacyWholeLot?: boolean;
  /** Which side of the order the signed-in user is on (order list only). */
  viewerSide?: 'buyer' | 'seller';
  /** The order steps the signed-in user may take now (order list only). */
  allowedActions?: string[];
  /** When an unanswered order lapses (pending orders only). */
  responseDeadline?: string | null;
  /** How the order got to where it is, oldest first (order list only). */
  steps?: OrderStep[];
  /** Someone else moved it since the signed-in user last opened their orders. */
  isNew?: boolean;
  /** It is waiting for the signed-in user. */
  needsViewer?: boolean;
}

/** One step of an order: who took it and what they said. */
export interface OrderStep {
  action: string;
  toStatus: string;
  actorSide: string;
  note: string | null;
  createdAt: string;
}

/** What the "Orders" link shows: what waits for this person, and what changed. */
export interface OrdersSummary {
  needsAction: number;
  changed: number;
  /** Platform admin only: flagged orders waiting to be resolved. */
  flagged: number;
}

/** A flagged order as the platform admin, who resolves it, sees it. */
export interface FlaggedOrder {
  id: string;
  status: string;
  quantity: number;
  amountPence: number;
  createdAt: string;
  productName: string | null;
  passportId: string | null;
  unitOfMeasure: string | null;
  buyer: { name: string; email: string } | null;
  sellerOrganisation: string | null;
  flaggedAt: string | null;
  reason: string | null;
  resolution: { outcome: 'sale_stands' | 'cancel_order'; note: string | null; at: string } | null;
  steps: OrderStep[];
}

export interface AuditEvent {
  id: string;
  actorId: string | null;
  actorRole: string | null;
  actorEmail: string | null;
  organisationId: string | null;
  action: string;
  resourceType: string;
  resourceId: string | null;
  status: string;
  failureReason: string | null;
  origin: string | null;
  metadata: Record<string, unknown>;
  createdAt: string;
}

export interface BlockchainTransactionLog {
  id: string;
  txHash: string | null;
  action: string;
  resourceType: string;
  resourceId: string | null;
  originAddress: string | null;
  gasPayerAddress: string | null;
  contractAddress: string | null;
  status: string;
  gasLimit: number | null;
  gasUsed: number | null;
  vthoPaidWei: string | null;
  blockNumber: number | null;
  blockId: string | null;
  failureReason: string | null;
  metadata: Record<string, unknown>;
  submittedAt: string | null;
  confirmedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface BlockchainTransactionsResponse {
  items: BlockchainTransactionLog[];
  summary: {
    recentSpendWei: string;
    statusCounts: Record<string, number>;
    gasPayer: {
      address: string | null;
      energyWei: string | null;
      status: string;
    };
  };
}

export const marketplace = {
  search: (params: URLSearchParams) =>
    request<MarketplaceListResponse>(`/api/v1/marketplace/listings?${params.toString()}`),

  stats: () =>
    request<{ totalCarbonSavedKg: number; activeCount: number }>('/api/v1/marketplace/stats'),

  facets: () =>
    request<{ categoryL1: string[]; conditionGrade: string[] }>('/api/v1/marketplace/facets'),

  hubListings: () => request<ListingSummary[]>('/api/v1/marketplace/listings/hub'),

  getListing: (id: string) => request<ListingSummary>(`/api/v1/marketplace/listings/${id}`),

  createListing: (data: unknown) =>
    request<ListingSummary>('/api/v1/marketplace/listings', {
      method: 'POST',
      body: JSON.stringify(data),
    }),

  /** Change a lot's terms; send only the fields that changed. */
  updateListing: (id: string, data: Record<string, unknown>) =>
    request<ListingSummary>(`/api/v1/marketplace/listings/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(data),
    }),

  cancelListing: (id: string) =>
    request<ListingSummary>(`/api/v1/marketplace/listings/${id}`, {
      method: 'PATCH',
      body: JSON.stringify({ action: 'cancel' }),
    }),

  makeOffer: (data: { listingId: string; quantity?: number; notes?: string }) =>
    request<MarketplaceTransaction>('/api/v1/marketplace/offers', {
      method: 'POST',
      body: JSON.stringify(data),
    }),

  transactions: () => request<MarketplaceTransaction[]>('/api/v1/marketplace/transactions'),

  updateTransaction: (
    id: string,
    action: string,
    extra: { notes?: string; outcome?: 'sale_stands' | 'cancel_order' } = {},
  ) =>
    request<MarketplaceTransaction>(`/api/v1/marketplace/transactions/${id}`, {
      method: 'PATCH',
      body: JSON.stringify({ action, ...extra }),
    }),

  ordersSummary: () => request<OrdersSummary>('/api/v1/marketplace/transactions/summary'),

  /** The person has opened their orders: what is there now is no longer new. */
  markOrdersSeen: () =>
    request<null>('/api/v1/marketplace/transactions/seen', {
      method: 'POST',
      // A JSON request with no body at all is refused before it reaches the route.
      body: '{}',
    }),

  /** Platform admin: flagged orders, waiting first, then those resolved. */
  flaggedOrders: () => request<FlaggedOrder[]>('/api/v1/marketplace/transactions/flagged'),
};

export const audit = {
  events: (limit = 50) => request<AuditEvent[]>(`/api/v1/audit/events?limit=${limit}`),

  blockchainTransactions: (limit = 50) =>
    request<BlockchainTransactionsResponse>(`/api/v1/audit/blockchain-transactions?limit=${limit}`),
};

export interface BlockchainTransactionDetail {
  id: string;
  status: 'pending' | 'confirmed' | 'failed';
  transaction: unknown;
  receipt: {
    gasUsed?: number;
    gasPayer?: string;
    paid?: string;
    reverted?: boolean;
    meta?: { blockNumber?: number; blockID?: string; blockTimestamp?: number };
  } | null;
  decoded: Record<string, unknown> | null;
  localLog: BlockchainTransactionLog | null;
}

export const blockchain = {
  transaction: (txHash: string) =>
    request<BlockchainTransactionDetail>(`/api/v1/blockchain/transactions/${txHash}`),
};

// ─── Quality ──────────────────────────────────────────────────────────────

/** A quality report as anyone may see it: no email address, no user id. */
export interface QualityReportSummary {
  id: string;
  passportId: string;
  structuralScore: number | null;
  aestheticScore: number | null;
  environmentalScore: number | null;
  overallGrade: 'A' | 'B' | 'C' | 'D' | null;
  reportNotes: string | null;
  photoUrls: string[];
  blockchainTxHash: string | null;
  disputed: boolean;
  createdAt: string;
  /** Who filed it: name and role. */
  inspector: { name: string; role: string } | null;
  /** An inspector's report is independent; a hub's own is the seller's check. */
  source: 'independent' | 'seller' | 'platform';
}

/** One of the signed-in user's own reports, with the material it is about. */
export interface OwnQualityReport extends Omit<QualityReportSummary, 'inspector' | 'source'> {
  inspectorRole: string | null;
  material: {
    productName: string;
    serialNumber: string | null;
    categoryL1: string;
    photo: string | null;
  } | null;
}

/** A registered material an inspector can choose to inspect. */
export interface InspectionMaterial {
  id: string;
  productName: string;
  serialNumber: string | null;
  categoryL1: string;
  categoryL2: string | null;
  conditionGrade: string | null;
  conditionNotes: string | null;
  status: string;
  unitOfMeasure: string | null;
  dimensions: {
    length?: number;
    width?: number;
    height?: number;
    weight?: number;
    unit?: string;
    weightUnit?: string;
  } | null;
  photo: string | null;
  organisationName: string;
  reportCount: number;
  lastIndependentInspectionAt: string | null;
}

export const quality = {
  getForPassport: (passportId: string) =>
    request<QualityReportSummary[]>(`/api/v1/quality/reports/passport/${passportId}`),

  getReport: (id: string) => request<QualityReportSummary>(`/api/v1/quality/reports/${id}`),

  myReports: () => request<OwnQualityReport[]>('/api/v1/quality/reports/mine'),

  /** Materials to inspect, least recently inspected first. */
  materials: (params: {
    q?: string;
    categoryL1?: string;
    uninspected?: boolean;
    page?: number;
    limit?: number;
  }) => {
    const query = new URLSearchParams();
    if (params.q) query.set('q', params.q);
    if (params.categoryL1) query.set('categoryL1', params.categoryL1);
    if (params.uninspected) query.set('uninspected', 'true');
    if (params.page) query.set('page', String(params.page));
    if (params.limit) query.set('limit', String(params.limit));
    return request<{ data: InspectionMaterial[]; total: number; page: number; limit: number }>(
      `/api/v1/quality/materials?${query.toString()}`,
    );
  },

  summary: () =>
    request<{ materials: number; notIndependentlyInspected: number; myReports: number }>(
      '/api/v1/quality/summary',
    ),

  submit: (data: {
    passportId: string;
    structuralScore?: number;
    aestheticScore?: number;
    environmentalScore?: number;
    overallGrade: 'A' | 'B' | 'C' | 'D';
    reportNotes?: string;
    photoUrls?: string[];
  }) =>
    request<OwnQualityReport>('/api/v1/quality/reports', {
      method: 'POST',
      body: JSON.stringify(data),
    }),

  dispute: (reportId: string) =>
    request<OwnQualityReport>(`/api/v1/quality/reports/${reportId}/dispute`, {
      method: 'POST',
    }),
};

export const passports = {
  list: (params: URLSearchParams) =>
    request<PassportListResponse>(`/api/v1/passports?${params.toString()}`),

  get: (id: string) => request<PassportDetail>(`/api/v1/passports/${id}`),

  verify: (id: string) =>
    request<PassportDetail & { verified: boolean; onchainVerified: boolean | null }>(
      `/api/v1/passports/${id}/verify`,
    ),

  certificate: (id: string) => request<PassportCertificate>(`/api/v1/passports/${id}/certificate`),

  verifyIntegrity: (id: string) =>
    request<{
      match: boolean;
      pending: boolean;
      recomputedHash: string;
      storedHash: string | null;
    }>(`/api/v1/passports/${id}/verify-integrity`),

  create: (data: unknown) =>
    request<PassportDetail>('/api/v1/passports', {
      method: 'POST',
      body: JSON.stringify(data),
    }),

  update: (id: string, data: unknown) =>
    request<PassportDetail>(`/api/v1/passports/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(data),
    }),

  /** Newest first. The public view has no actors, buyers or amounts. */
  history: (id: string) => request<PassportEvent[]>(`/api/v1/passports/${id}/history`),

  /** Counts over all of the organisation's passports, for the dashboard. */
  stats: () =>
    request<{
      total: number;
      byStatus: Record<string, number>;
      anchored: number;
      awaitingAnchor: number;
    }>('/api/v1/passports/stats'),

  uploadPhoto: async (id: string, file: File): Promise<PassportDetail> => {
    const formData = new FormData();
    formData.append('file', file);
    // The same base as every other call. This used to fall back to '' (the web
    // server's own origin), which only works behind a reverse proxy.
    const path = `/api/v1/passports/${id}/photos`;
    const response = await fetch(`${getApiUrl()}${path}`, {
      method: 'POST',
      credentials: 'include',
      body: formData,
    });
    if (!response.ok) {
      noteSessionEnded(path, response.status);
      const err = (await response
        .json()
        .catch(() => ({ error: { message: 'Upload failed' } }))) as {
        error?: { message?: string };
      };
      throw new Error(err.error?.message ?? 'Upload failed');
    }
    const json = (await response.json()) as { data: PassportDetail };
    return json.data;
  },
};

// ─── Feedback ─────────────────────────────────────────────────────────────

export interface FeedbackEntry {
  id: string;
  userId: string | null;
  rating: number;
  category: 'bug' | 'ux' | 'feature' | 'general';
  message: string;
  pageUrl: string | null;
  createdAt: string;
  user: { id: string; name: string; email: string } | null;
}

export const feedback = {
  submit: (data: { rating: number; category: string; message: string; pageUrl?: string }) =>
    request<FeedbackEntry>('/api/v1/feedback', {
      method: 'POST',
      body: JSON.stringify(data),
    }),

  list: () => request<FeedbackEntry[]>('/api/v1/feedback'),
};
