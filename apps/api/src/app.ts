import { randomUUID } from 'node:crypto';
import cookie from '@fastify/cookie';
import Fastify, { type FastifyInstance } from 'fastify';
import type { AppConfig } from './platform/config.js';
import { registerErrorHandlers } from './platform/errors.js';
import { buildLoggerOptions } from './platform/logger.js';
import type { ReadinessCheck } from './platform/readiness.js';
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

export interface BuildAppOptions {
  config: AppConfig;
  readinessChecks?: Record<string, ReadinessCheck>;
  authRepository?: AuthRepository;
  emailProvider?: EmailProvider;
  smsProvider?: SmsProvider;
  turnstileVerifier?: TurnstileVerifier;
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

  await app.register(cookie);

  // Echo correlation ID & baseline security headers on every API response.
  app.addHook('onSend', async (req, reply, payload) => {
    void reply.header('x-request-id', req.id);
    void reply.header('x-content-type-options', 'nosniff');
    void reply.header('x-frame-options', 'DENY');
    void reply.header('referrer-policy', 'strict-origin-when-cross-origin');
    return payload;
  });

  registerErrorHandlers(
    (handler) => app.setErrorHandler(handler),
    (handler) => app.setNotFoundHandler(handler)
  );

  await registerHealthRoutes(app, {
    config: options.config,
    readinessChecks: options.readinessChecks
  });

  const defaultProviders = createProviders(options.config, app.log);
  const authService = new AuthService(
    options.authRepository ?? new InMemoryAuthRepository(),
    options.config,
    options.emailProvider ?? defaultProviders.emailProvider,
    options.smsProvider ?? defaultProviders.smsProvider,
    options.turnstileVerifier ?? defaultProviders.turnstileVerifier
  );

  await registerAuthRoutes(app, authService, options.config);

  return app;
}
