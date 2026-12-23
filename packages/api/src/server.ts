import Fastify from 'fastify';
import cors from '@fastify/cors';
import cookie from '@fastify/cookie';
import jwt from '@fastify/jwt';
import rateLimit from '@fastify/rate-limit';
import multipart from '@fastify/multipart';
import { serializeError } from '@trace/core/logger';
import { env } from './env.js';
import { errorHandler } from './middleware/error-handler.js';
import { healthRoutes } from './modules/health/health.routes.js';
import { storageRoutes } from './modules/storage/storage.routes.js';
import { authRoutes } from './modules/auth/auth.routes.js';
import { accessRequestRoutes } from './modules/access-request/access-request.routes.js';
import { passportRoutes } from './modules/passport/passport.routes.js';
import { marketplaceRoutes } from './modules/marketplace/marketplace.routes.js';
import { qualityRoutes } from './modules/quality/quality.routes.js';
import { feedbackRoutes } from './modules/feedback/feedback.routes.js';
import { auditRoutes } from './modules/audit/audit.routes.js';
import { blockchainRoutes } from './modules/blockchain/blockchain.routes.js';
import { registerAuditFailureHooks } from './lib/audit.js';
import { enforceDeploymentProfile } from './middleware/deployment-profile.js';
import { SESSION_COOKIE } from './lib/session-cookie.js';
import { refuseCrossSiteCookieWrites } from './middleware/same-origin.js';
import { refuseMalformedIds } from './middleware/malformed-id.js';

export async function buildApp() {
  const app = Fastify({
    logger: {
      level: env.LOG_LEVEL,
      serializers: { err: serializeError },
    },
    // nginx overwrites X-Forwarded-For with its immediate client address before
    // proxying, so Fastify never receives a caller-supplied address chain.
    trustProxy: true,
  });

  // ── Plugins ────────────────────────────────────────────────────────────────

  await app.register(cors, {
    origin: env.NODE_ENV === 'production' ? env.WEB_URL : true,
    credentials: true,
  });

  // The browser sends its session as an httpOnly cookie; scripts and probes
  // still send `Authorization: Bearer`, which @fastify/jwt checks first.
  await app.register(cookie);
  await app.register(jwt, {
    secret: env.JWT_SECRET,
    sign: { expiresIn: env.JWT_EXPIRY },
    cookie: { cookieName: SESSION_COOKIE.name, signed: false },
  });

  // Rate limit is not applied in test environment to keep tests fast
  if (env.NODE_ENV !== 'test') {
    await app.register(rateLimit, {
      max: env.RATE_LIMIT_MAX,
      timeWindow: '1 minute',
    });
  }

  // Public exposure profiles fail closed before body parsing or route handlers.
  app.addHook('onRequest', enforceDeploymentProfile);
  // A write that carries the session cookie must come from the web app's own
  // origin. Runs after @fastify/cookie's own onRequest hook has parsed it.
  app.addHook('onRequest', refuseCrossSiteCookieWrites);

  // An id that can't be one names nothing: "not found", not a database error.
  app.addHook('preValidation', refuseMalformedIds);

  await app.register(multipart, {
    limits: {
      // 10 MB (owner, 2026-10-07). Photos are re-encoded to a JPEG of at most
      // 2000px, so this bounds memory per request, not what is stored.
      fileSize: env.UPLOAD_MAX_BYTES,
      files: 10,
    },
  });

  // ── Error handler ──────────────────────────────────────────────────────────

  app.setErrorHandler(errorHandler);
  registerAuditFailureHooks(app);

  // ── Routes ─────────────────────────────────────────────────────────────────

  await app.register(healthRoutes, { prefix: '/health' });
  if (env.STORAGE_SERVE) await app.register(storageRoutes, { prefix: '/minio' });
  await app.register(authRoutes, { prefix: '/api/v1/auth' });
  await app.register(accessRequestRoutes, { prefix: '/api/v1/access-requests' });
  await app.register(passportRoutes, { prefix: '/api/v1/passports' });
  await app.register(marketplaceRoutes, { prefix: '/api/v1/marketplace' });
  await app.register(qualityRoutes, { prefix: '/api/v1/quality' });
  await app.register(feedbackRoutes, { prefix: '/api/v1/feedback' });
  await app.register(auditRoutes, { prefix: '/api/v1/audit' });
  await app.register(blockchainRoutes, { prefix: '/api/v1/blockchain' });

  return app;
}

export type App = Awaited<ReturnType<typeof buildApp>>;
