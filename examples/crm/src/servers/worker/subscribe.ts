import type { LogFields, Logger } from '@hexok/logger';
import type { Queue, QueueMaxDeliveries } from '@hexok/queue';
import { SpanKind, SpanStatusCode, trace } from '@opentelemetry/api';
import { CodedError } from 'hexok';
import { QueuedEvent } from '../../infra/events/domain-event-queue.js';

/** The worker's tracer: the job spans around each handled event. */
const tracer = trace.getTracer('crm-worker');

/** One event handler, as a hexok `EventHandler` instance is. */
export type QueueEventHandler<E> = {
  readonly token: string;
  readonly event: { readonly token: string; parse(value: unknown): E };
  handle(event: E): Promise<void> | void;
};

/**
 * Subscribes `handler` to its event's topic, the event token, in its own
 * consumer group, `crm:<handler token>`, so each handler gets every event.
 * Each delivery runs in a job span, active while it runs, so the handler's
 * store spans nest under it. A message that is no `QueuedEvent`, or whose
 * payload the event schema rejects, is logged and dropped: a redelivery
 * would fail the same way. The span and that log carry the outbox id, when
 * it can be read: every repeat of an event has the same one. A throw from
 * `handle` is left to the queue, which retries up to `maxDeliveries`.
 */
export async function subscribeHandler<E>(
  queue: Queue,
  handler: QueueEventHandler<E>,
  options: {
    readonly maxDeliveries: QueueMaxDeliveries;
    readonly logger: Logger;
  },
): Promise<{ readonly topic: string; readonly group: string }> {
  const topic = handler.event.token;
  const group = `crm:${handler.token}`;
  await queue.subscribe(topic, {
    consumerGroup: group,
    maxDeliveries: options.maxDeliveries,
    handler: (message) =>
      tracer.startActiveSpan(
        `process ${topic}`,
        {
          kind: SpanKind.CONSUMER,
          attributes: {
            'messaging.system': 'hexok.queue',
            'messaging.operation.type': 'process',
            'messaging.operation.name': 'process',
            'messaging.destination.name': topic,
            'messaging.consumer.group.name': group,
            'messaging.message.id': message.id,
            'hexok.queue.deliveries': message.deliveries,
          },
        },
        async (span) => {
          try {
            const dropped = (fields: LogFields) => {
              const { id } = message;
              options.logger.warn('event dropped', {
                topic,
                group,
                id,
                ...fields,
              });
              span.setAttribute('hexok.queue.outcome', 'dropped');
              return 'drop' as const;
            };
            const queued = QueuedEvent.safeParse(message.payload);
            if (!queued.success) return dropped({ code: 'ENVELOPE' });
            const eventId = queued.data.id;
            span.setAttribute('crm.event.id', eventId);
            let event: E;
            try {
              event = handler.event.parse(queued.data.payload);
            } catch (error) {
              if (!(error instanceof CodedError)) throw error;
              return dropped({ eventId, code: error.code });
            }
            await handler.handle(event);
            span.setAttribute('hexok.queue.outcome', 'ok');
            return 'ack';
          } catch (error) {
            // No exception event: a handler's error can quote a document.
            span.setAttributes({
              'hexok.queue.outcome': 'failed',
              'error.type': error instanceof Error ? error.name : typeof error,
            });
            span.setStatus({ code: SpanStatusCode.ERROR });
            throw error;
          } finally {
            span.end();
          }
        },
      ),
  });
  return { topic, group };
}
