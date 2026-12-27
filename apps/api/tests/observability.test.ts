import { randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import { loadConfig } from '../src/platform/config.js';
import type { ErrorReportContext, ErrorReporter } from '../src/platform/error-reporter.js';
import { MetricsRegistry } from '../src/platform/metrics.js';

describe('kalrion-api Phase 4 observability, tracing, rate limits & security headers', () => {
  it('mints and propagates W3C traceparent headers', async () => {
    const config = loadConfig({ NODE_ENV: 'test' });
    const app = await buildApp({ config });

    const generated = await app.inject({ method: 'GET', url: '/healthz' });
    expect(String(generated.headers.traceparent)).toMatch(/^00-[0-9a-f]{32}-[0-9a-f]{16}-01$/);

    const incomingTraceId = '4bf92f3577b34da6a3ce929d0e0e4736';
    const incoming = `00-${incomingTraceId}-00f067aa0ba902b7-01`;
    const propagated = await app.inject({
      method: 'GET',
      url: '/healthz',
      headers: { traceparent: incoming }
    });
    expect(String(propagated.headers.traceparent)).toMatch(
      new RegExp(`^00-${incomingTraceId}-[0-9a-f]{16}-01$`)
    );

    await app.close();
  });

  it('exposes Prometheus RED metrics with low-cardinality route templates and optional bearer auth', async () => {
    const token = randomBytes(16).toString('hex');
    const config = loadConfig({
      NODE_ENV: 'test',
      METRICS_BEARER_TOKEN: token
    });
    const registry = new MetricsRegistry();
    const app = await buildApp({ config, metricsRegistry: registry });

    await app.inject({ method: 'GET', url: '/healthz' });
    await app.inject({ method: 'GET', url: '/api/v1/unknown-12345' });

    // Unauthorized scrape -> 401
    expect((await app.inject({ method: 'GET', url: '/metrics' })).statusCode).toBe(401);
    expect(
      (
        await app.inject({
          method: 'GET',
          url: '/metrics',
          headers: { authorization: 'Bearer wrong-token' }
        })
      ).statusCode
    ).toBe(401);

    // Authorized scrape -> 200 Prometheus text exposition
    const scrape = await app.inject({
      method: 'GET',
      url: '/metrics',
      headers: { authorization: `Bearer ${token}` }
    });
    expect(scrape.statusCode).toBe(200);
    expect(scrape.headers['content-type']).toContain('text/plain');
    expect(scrape.body).toContain('http_requests_total');
    expect(scrape.body).toContain('http_request_duration_seconds_bucket');
    expect(scrape.body).toContain('http_requests_in_flight');
    expect(scrape.body).toContain('route="/healthz"');
    // High-cardinality unmatched path must NOT leak into Prometheus labels
    expect(scrape.body).not.toContain('unknown-12345');

    await app.close();
  });

  it('enforces global per-IP rate limit while exempting health & metrics probes', async () => {
    const config = loadConfig({ NODE_ENV: 'test', GLOBAL_RATE_LIMIT_PER_MIN: '10' });
    const app = await buildApp({ config });

    for (let i = 0; i < 10; i++) {
      const res = await app.inject({ method: 'GET', url: '/api/v1/non-existent' });
      expect(res.statusCode).toBe(404);
      expect(res.headers['x-ratelimit-limit']).toBe('10');
    }

    const limited = await app.inject({ method: 'GET', url: '/api/v1/non-existent' });
    expect(limited.statusCode).toBe(429);
    expect(limited.json().error.code).toBe('GLOBAL_RATE_LIMITED');
    expect(Number(limited.headers['retry-after'])).toBeGreaterThan(0);

    // Probes stay healthy even when caller is rate-limited
    expect((await app.inject({ method: 'GET', url: '/healthz' })).statusCode).toBe(200);
    expect((await app.inject({ method: 'GET', url: '/readyz' })).statusCode).toBe(200);
    expect((await app.inject({ method: 'GET', url: '/metrics' })).statusCode).toBe(200);

    await app.close();
  });

  it('emits strict security headers including HSTS in production and captures 5xx via ErrorReporter', async () => {
    const captured: ErrorReportContext[] = [];
    const errorReporter: ErrorReporter = {
      async captureException(_err, ctx) {
        captured.push(ctx);
      }
    };

    const config = loadConfig({
      NODE_ENV: 'production',
      DATABASE_URL: 'postgres://u:p@localhost:5432/kalrion',
      SESSION_SECRET: randomBytes(32).toString('hex')
    });
    const app = await buildApp({ config, errorReporter });
    app.get('/api/v1/test-boom', async () => {
      throw new Error('simulated crash');
    });

    const res = await app.inject({ method: 'GET', url: '/api/v1/test-boom' });
    expect(res.statusCode).toBe(500);
    expect(res.headers['strict-transport-security']).toContain('max-age=31536000');
    expect(res.headers['content-security-policy']).toContain("default-src 'none'");
    expect(res.headers['x-frame-options']).toBe('DENY');
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(captured.length).toBe(1);
    expect(captured[0]?.statusCode).toBe(500);
    expect(captured[0]?.traceId).toMatch(/^[0-9a-f]{32}$/);

    await app.close();
  });
});
