import { timingSafeEqual } from 'node:crypto';
import type { FastifyInstance } from 'fastify';

const DURATION_BUCKETS = [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5];

interface HistogramSeries {
  buckets: number[];
  count: number;
  sum: number;
}

function escapeLabel(value: string): string {
  return value.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\n/g, '\\n');
}

function labelsToKey(labels: Record<string, string>): string {
  return Object.entries(labels)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([k, v]) => `${k}="${escapeLabel(v)}"`)
    .join(',');
}

/**
 * Lightweight, zero-dependency Prometheus registry emitting RED metrics
 * (Rate, Errors, Duration) using route templates to avoid high-cardinality label explosions.
 */
export class MetricsRegistry {
  private readonly requestsTotal = new Map<string, number>();
  private readonly requestDuration = new Map<string, HistogramSeries>();
  private readonly domainEvents = new Map<string, number>();
  private inFlight = 0;

  incInFlight(): void {
    this.inFlight += 1;
  }

  decInFlight(): void {
    this.inFlight = Math.max(0, this.inFlight - 1);
  }

  observeHttpRequest(method: string, route: string, statusCode: number, durationSec: number): void {
    const statusClass = `${Math.floor(statusCode / 100)}xx`;
    const counterKey = labelsToKey({ method, route, status_class: statusClass });
    this.requestsTotal.set(counterKey, (this.requestsTotal.get(counterKey) ?? 0) + 1);

    const histKey = labelsToKey({ method, route });
    let series = this.requestDuration.get(histKey);
    if (!series) {
      series = { buckets: DURATION_BUCKETS.map(() => 0), count: 0, sum: 0 };
      this.requestDuration.set(histKey, series);
    }
    series.count += 1;
    series.sum += durationSec;
    for (let i = 0; i < DURATION_BUCKETS.length; i++) {
      if (durationSec <= (DURATION_BUCKETS[i] ?? Infinity)) {
        series.buckets[i] = (series.buckets[i] ?? 0) + 1;
      }
    }
  }

  incDomainEvent(metricName: string, labels: Record<string, string>): void {
    const key = `${metricName}{${labelsToKey(labels)}}`;
    this.domainEvents.set(key, (this.domainEvents.get(key) ?? 0) + 1);
  }

  renderPrometheus(): string {
    const lines: string[] = [];

    lines.push('# HELP http_requests_total Total number of HTTP requests handled by kalrion-api.');
    lines.push('# TYPE http_requests_total counter');
    for (const [labelKey, value] of this.requestsTotal.entries()) {
      lines.push(`http_requests_total{${labelKey}} ${value}`);
    }

    lines.push('# HELP http_requests_in_flight Current number of in-flight HTTP requests.');
    lines.push('# TYPE http_requests_in_flight gauge');
    lines.push(`http_requests_in_flight ${this.inFlight}`);

    lines.push('# HELP http_request_duration_seconds HTTP request latency histogram in seconds.');
    lines.push('# TYPE http_request_duration_seconds histogram');
    for (const [labelKey, series] of this.requestDuration.entries()) {
      for (let i = 0; i < DURATION_BUCKETS.length; i++) {
        const le = DURATION_BUCKETS[i]!;
        lines.push(
          `http_request_duration_seconds_bucket{${labelKey},le="${le}"} ${series.buckets[i]}`
        );
      }
      lines.push(`http_request_duration_seconds_bucket{${labelKey},le="+Inf"} ${series.count}`);
      lines.push(`http_request_duration_seconds_sum{${labelKey}} ${series.sum.toFixed(6)}`);
      lines.push(`http_request_duration_seconds_count{${labelKey}} ${series.count}`);
    }

    lines.push('# HELP kalrion_process_uptime_seconds Process uptime in seconds.');
    lines.push('# TYPE kalrion_process_uptime_seconds gauge');
    lines.push(`kalrion_process_uptime_seconds ${Math.floor(process.uptime())}`);

    lines.push('# HELP kalrion_process_resident_memory_bytes Process RSS memory in bytes.');
    lines.push('# TYPE kalrion_process_resident_memory_bytes gauge');
    lines.push(`kalrion_process_resident_memory_bytes ${process.memoryUsage().rss}`);

    if (this.domainEvents.size > 0) {
      lines.push('# HELP kalrion_domain_events_total Count of domain events by type.');
      lines.push('# TYPE kalrion_domain_events_total counter');
      for (const [metricWithLabels, value] of this.domainEvents.entries()) {
        lines.push(`${metricWithLabels} ${value}`);
      }
    }

    return `${lines.join('\n')}\n`;
  }
}

function bearerMatches(header: string | undefined, expectedToken: string): boolean {
  if (!header || !header.startsWith('Bearer ')) return false;
  const provided = Buffer.from(header.slice('Bearer '.length).trim());
  const expected = Buffer.from(expectedToken);
  if (provided.length !== expected.length || provided.length === 0) return false;
  return timingSafeEqual(provided, expected);
}

export async function registerMetricsRoute(
  app: FastifyInstance,
  registry: MetricsRegistry,
  bearerToken: string | undefined
): Promise<void> {
  app.get('/metrics', async (req, reply) => {
    if (bearerToken && !bearerMatches(req.headers.authorization, bearerToken)) {
      return reply.status(401).send({
        error: {
          code: 'UNAUTHORIZED',
          message: 'Valid metrics bearer token required',
          requestId: req.id
        }
      });
    }
    void reply.header('content-type', 'text/plain; version=0.0.4; charset=utf-8');
    void reply.header('cache-control', 'no-store');
    return reply.status(200).send(registry.renderPrometheus());
  });
}
