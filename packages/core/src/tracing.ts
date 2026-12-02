import { type Span, SpanStatusCode, trace } from '@opentelemetry/api';
// A constant, not a read of package.json at load, which throws once a bundler
// inlines the package (0057).
import { version } from './version.js';

/**
 * The package's tracer. With no OpenTelemetry SDK registered it is the
 * API's no-op, so tracing costs nothing until an app registers one.
 */
export const tracer = trace.getTracer('@latticecms/core', version);

/**
 * Marks `span` as failed by `error`, an unexpected throw: status ERROR, the
 * error's type, and an exception event. A refusal is never marked so.
 */
export function failed(span: Span, error: unknown): void {
  span.setAttributes({
    'lattice.outcome': 'failed',
    'error.type': error instanceof Error ? error.name : typeof error,
  });
  span.recordException(error instanceof Error ? error : String(error));
  span.setStatus({ code: SpanStatusCode.ERROR });
}
