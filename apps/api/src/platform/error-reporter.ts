import type { FastifyBaseLogger } from 'fastify';

export interface ErrorReportContext {
  requestId: string;
  traceId?: string;
  method?: string;
  route?: string;
  statusCode: number;
}

/**
 * Port interface for external error tracking (Sentry, Bugsnag, Cloud Error Reporting).
 */
export interface ErrorReporter {
  captureException(error: unknown, context: ErrorReportContext): Promise<void>;
}

export class NoopErrorReporter implements ErrorReporter {
  async captureException(_error: unknown, _context: ErrorReportContext): Promise<void> {
    // Intentionally empty when SENTRY_DSN is not configured.
  }
}

/**
 * Zero-dependency Sentry envelope reporter (native fetch, strips cookies/PII).
 */
export class SentryEnvelopeReporter implements ErrorReporter {
  private readonly ingestUrl: string;

  constructor(
    private readonly dsn: string,
    private readonly environment: string,
    private readonly release: string,
    private readonly logger: FastifyBaseLogger
  ) {
    const parsed = new URL(dsn);
    const projectId = parsed.pathname.replace(/^\//, '');
    this.ingestUrl = `${parsed.protocol}//${parsed.host}/api/${projectId}/envelope/`;
  }

  async captureException(error: unknown, context: ErrorReportContext): Promise<void> {
    const errObj = error instanceof Error ? error : new Error(String(error));
    const envelopeHeader = JSON.stringify({
      dsn: this.dsn,
      sent_at: new Date().toISOString()
    });
    const itemHeader = JSON.stringify({ type: 'event' });
    const eventPayload = JSON.stringify({
      platform: 'node',
      level: 'error',
      environment: this.environment,
      release: this.release,
      message: errObj.message,
      exception: {
        values: [
          {
            type: errObj.name,
            value: errObj.message
          }
        ]
      },
      tags: {
        request_id: context.requestId,
        trace_id: context.traceId ?? 'unknown',
        method: context.method ?? 'unknown',
        route: context.route ?? 'unknown',
        status_code: String(context.statusCode)
      }
    });

    try {
      await fetch(this.ingestUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-sentry-envelope' },
        body: `${envelopeHeader}\n${itemHeader}\n${eventPayload}`,
        signal: AbortSignal.timeout(3_000)
      });
    } catch (reportErr) {
      this.logger.warn({ err: reportErr }, 'Failed to deliver error report to Sentry');
    }
  }
}

export function createErrorReporter(
  sentryDsn: string | undefined,
  environment: string,
  release: string,
  logger: FastifyBaseLogger
): ErrorReporter {
  if (!sentryDsn) return new NoopErrorReporter();
  try {
    return new SentryEnvelopeReporter(sentryDsn, environment, release, logger);
  } catch {
    logger.warn('Invalid SENTRY_DSN provided — falling back to NoopErrorReporter');
    return new NoopErrorReporter();
  }
}
