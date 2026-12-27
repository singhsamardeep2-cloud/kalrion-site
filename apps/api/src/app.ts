import { randomUUID } from 'node:crypto';
import cookie from '@fastify/cookie';
import Fastify, { type FastifyInstance } from 'fastify';
import type { AppConfig } from './platform/config.js';
import { createErrorReporter, type ErrorReporter } from './platform/error-reporter.js';
import { registerErrorHandlers } from './platform/errors.js';
import { buildLoggerOptions } from './platform/logger.js';
import { MetricsRegistry, registerMetricsRoute } from './platform/metrics.js';
import { createGlobalRateLimiter } from './platform/rate-limiter.js';
import type { ReadinessCheck } from './platform/readiness.js';
import { applyApiSecurityHeaders } from './platform/security-headers.js';
import { resolveTraceContext, type TraceContext } from './platform/tracing.js';
import { registerHealthRoutes } from './modules/health/health.routes.js';
import { registerAuthRoutes } from './modules/auth/auth.routes.js';
import { AuthService } from './modules/auth/auth.service.js';
import { InMemoryAuthRepository } from './modules/auth/memory-repository.js';
import type {
  AuthRepository,
  EmailProvider,
  SmsProvider,
  TurnstileVerifier
} from './modules/auth/ports.js';
import { createProviders } from './modules/auth/providers.js';
import { registerLeadsRoutes } from './modules/leads/leads.routes.js';
import { LeadsService } from './modules/leads/leads.service.js';
import { InMemoryLeadsRepository } from './modules/leads/memory-repository.js';
import type { LeadsRepository } from './modules/leads/ports.js';

declare module 'fastify' {
  interface FastifyRequest {
    traceContext?: TraceContext;
    startTimeNs?: bigint;
  }
}

export interface BuildAppOptions {
  config: AppConfig;
  readinessChecks?: Record<string, ReadinessCheck>;
  authRepository?: AuthRepository;
  leadsRepository?: LeadsRepository;
  emailProvider?: EmailProvider;
  smsProvider?: SmsProvider;
  turnstileVerifier?: TurnstileVerifier;
  errorReporter?: ErrorReporter;
  metricsRegistry?: MetricsRegistry;
}

/**
 * Pure application factory — enables fast, isolated integration tests via fastify.inject().
 */
export async function buildApp(options: BuildAppOptions): Promise<FastifyInstance> {
  const app = Fastify({
    logger: buildLoggerOptions(options.config),
    trustProxy: true,
    requestIdHeader: 'x-request-id',
    genReqId: (req) => {
      const incoming = req.headers['x-request-id'];
      if (typeof incoming === 'string' && incoming.trim().length > 0 && incoming.length <= 128) {
        return incoming.trim();
      }
      return randomUUID();
    }
  });

  const metrics = options.metricsRegistry ?? new MetricsRegistry();
  const errorReporter =
    options.errorReporter ??
    createErrorReporter(
      options.config.SENTRY_DSN,
      options.config.NODE_ENV,
      options.config.APP_VERSION,
      app.log
    );

  await app.register(cookie);

  // W3C Trace Context + in-flight RED metrics + structured log correlation
  app.addHook('onRequest', async (req) => {
    req.startTimeNs = process.hrtime.bigint();
    const trace = resolveTraceContext(req.headers.traceparent);
    req.traceContext = trace;
    req.log = req.log.child({ trace_id: trace.traceId, span_id: trace.spanId });
    metrics.incInFlight();
  });

  // Global per-IP rate limiter (probes & /metrics are exempt)
  app.addHook('preHandler', createGlobalRateLimiter(options.config.GLOBAL_RATE_LIMIT_PER_MIN));

  // Echo correlation ID, W3C traceparent, and defense-in-depth security headers
  app.addHook('onSend', async (req, reply, payload) => {
    void reply.header('x-request-id', req.id);
    if (req.traceContext) {
      void reply.header('traceparent', req.traceContext.traceparent);
    }
    applyApiSecurityHeaders(reply, options.config);
    return payload;
  });

  // Record Prometheus RED histogram using route template (low cardinality)
  app.addHook('onResponse', async (req, reply) => {
    metrics.decInFlight();
    const route = req.routeOptions?.url ?? 'unmatched';
    const durationSec = req.startTimeNs
      ? Number(process.hrtime.bigint() - req.startTimeNs) / 1e9
      : 0;
    metrics.observeHttpRequest(req.method, route, reply.statusCode, durationSec);
  });

  registerErrorHandlers(
    (handler) => app.setErrorHandler(handler),
    (handler) => app.setNotFoundHandler(handler),
    errorReporter
  );

  await registerHealthRoutes(app, {
    config: options.config,
    readinessChecks: options.readinessChecks
  });

  await registerMetricsRoute(app, metrics, options.config.METRICS_BEARER_TOKEN);

  const authRepo = options.authRepository ?? new InMemoryAuthRepository();
  const leadsRepo = options.leadsRepository ?? new InMemoryLeadsRepository();
  const defaultProviders = createProviders(options.config, app.log);
  const authService = new AuthService(
    authRepo,
    options.config,
    options.emailProvider ?? defaultProviders.emailProvider,
    options.smsProvider ?? defaultProviders.smsProvider,
    options.turnstileVerifier ?? defaultProviders.turnstileVerifier
  );
  const leadsService = new LeadsService(leadsRepo, authRepo);

  await registerAuthRoutes(app, authService, options.config);
  await registerLeadsRoutes(app, leadsService, authService, options.config);

  return app;
}
