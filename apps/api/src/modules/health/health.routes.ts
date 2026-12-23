import type { FastifyInstance } from 'fastify';
import type { HealthResponse, ReadinessResponse } from '@kalrion/contracts';
import type { AppConfig } from '../../platform/config.js';
import type { ReadinessCheck } from '../../platform/readiness.js';

export interface HealthModuleOptions {
  config: AppConfig;
  readinessChecks?: Record<string, ReadinessCheck>;
}

/**
 * Registers Kubernetes / Cloud Run compatible liveness & readiness probes
 * at both root (/healthz, /readyz) and versioned API (/api/v1/*) paths.
 */
export async function registerHealthRoutes(
  app: FastifyInstance,
  options: HealthModuleOptions
): Promise<void> {
  const buildHealthPayload = (): HealthResponse => ({
    status: 'ok',
    service: 'kalrion-api',
    version: options.config.APP_VERSION,
    uptimeSeconds: Math.floor(process.uptime()),
    timestamp: new Date().toISOString()
  });

  const handleReadiness = async () => {
    const checks: ReadinessResponse['checks'] = {};
    let isReady = true;

    const entries = Object.entries(options.readinessChecks ?? {});
    for (const [name, fn] of entries) {
      const start = performance.now();
      try {
        const result = await fn();
        checks[name] = {
          status: result.status,
          latencyMs: result.latencyMs ?? Math.round(performance.now() - start),
          message: result.message
        };
        if (result.status !== 'ok') isReady = false;
      } catch (err) {
        isReady = false;
        checks[name] = {
          status: 'error',
          latencyMs: Math.round(performance.now() - start),
          message: err instanceof Error ? err.message : 'Check failed'
        };
      }
    }

    const payload: ReadinessResponse = {
      ...buildHealthPayload(),
      status: isReady ? 'ok' : 'error',
      checks
    };

    return { statusCode: isReady ? 200 : 503, payload };
  };

  for (const path of ['/healthz', '/api/v1/healthz']) {
    app.get(path, async () => buildHealthPayload());
  }

  for (const path of ['/readyz', '/api/v1/readyz']) {
    app.get(path, async (_req, reply) => {
      const { statusCode, payload } = await handleReadiness();
      return reply.status(statusCode).send(payload);
    });
  }
}
