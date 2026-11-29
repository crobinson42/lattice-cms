import type { Queue } from '@hexok/queue';
import type { OutboxMessage } from '@latticecms/store-mongo';
import { z } from 'zod';

/**
 * A domain event on the queue: its outbox id, the same each time the relay
 * publishes it, and its payload, which each subscriber's event class parses.
 */
export const QueuedEvent = z.object({ id: z.string(), payload: z.unknown() });

/**
 * The outbox relay's `publish`: sends each domain event to the queue, on a
 * topic named by its token. The worker consumes the topics; another product
 * never does (0010).
 */
export function publishTo(
  queue: Queue,
): (message: OutboxMessage) => Promise<unknown> {
  return ({ id, token, payload }) => {
    const queued: z.input<typeof QueuedEvent> = { id, payload };
    return queue.publish(token, queued);
  };
}
