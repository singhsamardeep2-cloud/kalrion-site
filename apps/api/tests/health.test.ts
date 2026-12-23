import { describe, expect, it } from 'vitest';
import { HealthResponseSchema, ReadinessResponseSchema } from '@kalrion/contracts';
import { buildApp } from '../src/app.js';
import { loadConfig } from '../src/platform/config.js';

const testConfig = loadConfig({ NODE_ENV: 'test', APP_VERSION: '0.1.0-test' });

describe('kalrion-api health & platform baseline', () => {
  it('returns 200 and valid contract on /healthz and /api/v1/healthz', async () => {
    const app = await buildApp({ config: testConfig });

    for (const url of ['/healthz', '/api/v1/healthz']) {
      const res = await app.inject({ method: 'GET', url });
      expect(res.statusCode).toBe(200);
      expect(res.headers['x-request-id']).toBeTruthy();
      expect(res.headers['x-content-type-options']).toBe('nosniff');
      expect(res.headers['x-frame-options']).toBe('DENY');

      const parsed = HealthResponseSchema.safeParse(res.json());
      expect(parsed.success).toBe(true);
    }

    await app.close();
  });

  it('propagates incoming x-request-id header for distributed tracing', async () => {
    const app = await buildApp({ config: testConfig });
    const res = await app.inject({
      method: 'GET',
      url: '/healthz',
      headers: { 'x-request-id': 'trace-test-12345' }
    });
    expect(res.headers['x-request-id']).toBe('trace-test-12345');
    await app.close();
  });

  it('returns 200 on /readyz when all dependency checks pass', async () => {
    const app = await buildApp({
      config: testConfig,
      readinessChecks: {
        database: async () => ({ status: 'ok', latencyMs: 2 })
      }
    });

    const res = await app.inject({ method: 'GET', url: '/readyz' });
    expect(res.statusCode).toBe(200);
    const parsed = ReadinessResponseSchema.safeParse(res.json());
    expect(parsed.success).toBe(true);
    expect(res.json().checks.database.status).toBe('ok');

    await app.close();
  });

  it('returns 503 on /readyz when a dependency check fails or throws', async () => {
    const app = await buildApp({
      config: testConfig,
      readinessChecks: {
        database: async () => {
          throw new Error('connection refused');
        }
      }
    });

    const res = await app.inject({ method: 'GET', url: '/api/v1/readyz' });
    expect(res.statusCode).toBe(503);
    expect(res.json().status).toBe('error');
    expect(res.json().checks.database.status).toBe('error');

    await app.close();
  });

  it('returns structured 404 ApiError envelope for unknown routes', async () => {
    const app = await buildApp({ config: testConfig });
    const res = await app.inject({ method: 'GET', url: '/api/v1/does-not-exist' });
    expect(res.statusCode).toBe(404);
    expect(res.json().error.code).toBe('NOT_FOUND');
    expect(res.json().error.requestId).toBeTruthy();

    await app.close();
  });

  it('fails fast on invalid PORT configuration', () => {
    expect(() => loadConfig({ PORT: '99999' })).toThrow(/Invalid environment configuration/);
  });
});
