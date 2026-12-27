import { randomBytes } from 'node:crypto';

export interface TraceContext {
  traceId: string;
  spanId: string;
  parentSpanId: string | null;
  traceFlags: string;
  traceparent: string;
}

// W3C Trace Context Level 1: 00-<32 hex trace-id>-<16 hex parent-id>-<2 hex flags>
const TRACEPARENT_REGEX = /^00-([0-9a-f]{32})-([0-9a-f]{16})-([0-9a-f]{2})$/i;
const ALL_ZERO_TRACE = /^0+$/;

/**
 * Parses an incoming W3C traceparent header or mints a fresh trace context
 * so logs (Loki) and distributed traces (Tempo/Cloud Trace) correlate seamlessly.
 */
export function resolveTraceContext(incomingHeader: string | string[] | undefined): TraceContext {
  const raw = Array.isArray(incomingHeader) ? incomingHeader[0] : incomingHeader;
  const spanId = randomBytes(8).toString('hex');

  if (typeof raw === 'string') {
    const match = TRACEPARENT_REGEX.exec(raw.trim());
    if (match && match[1] && match[2] && match[3] && !ALL_ZERO_TRACE.test(match[1])) {
      const traceId = match[1].toLowerCase();
      const parentSpanId = match[2].toLowerCase();
      const traceFlags = match[3].toLowerCase();
      return {
        traceId,
        spanId,
        parentSpanId,
        traceFlags,
        traceparent: `00-${traceId}-${spanId}-${traceFlags}`
      };
    }
  }

  const traceId = randomBytes(16).toString('hex');
  return {
    traceId,
    spanId,
    parentSpanId: null,
    traceFlags: '01',
    traceparent: `00-${traceId}-${spanId}-01`
  };
}
