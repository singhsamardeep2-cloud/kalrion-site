import { randomUUID } from 'node:crypto';
import Fastify, { type FastifyInstance } from 'fastify';
import type { AppConfig } from './platform/config.js';
import { registerErrorHandlers } from './platform/errors.js';
import { buildLoggerOptions } from './platform/logger.js';
import type { ReadinessCheck } from './platform/readiness.js';
import { registerHealthRoutes } from './modules/health/health.routes.js';

export interface BuildAppOptions {
  config: AppConfig;
  readinessChecks?: Record<string, ReadinessCheck>;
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

  return app;
}
