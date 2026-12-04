import { Attempt, type Owed } from './attempt.js';
import type { CollectionStore } from './store.js';

/**
 * Where the outbox keeps its rows. A slug cannot start with `_`, so no
 * collection has this name.
 */
export const outboxCollection = '_outbox';

/** An event that its write has stored and no relay has published yet. */
export type OutboxRow = {
  /** The event's id: the same each time a relay publishes it. */
  readonly id: string;
  /** The event's token, such as `deals.created`. */
  readonly token: string;
  /**
   * The payload as JSON. A string, so a handler gets exactly what a queue
   * would carry, such as a value's `toJSON()`, whatever the store keeps.
   */
  readonly payload: string;
  /** When its transaction stored it. One transaction's rows share it. */
  readonly createdAt: string;
  /** Its place among its transaction's events, from 0. */
  readonly position: number;
  /** How many times a relay failed to publish it. A new row has none. */
  readonly attempts?: number;
  /** When a relay may try it again. A new row has none, and is due now. */
  readonly retryAt?: string;
};

/**
 * The app's event publisher, such as app-template's `DomainEventPublisher`.
 * `publish` is a method signature, so its parameter is bivariant: a publisher
 * typed by any catalog fits here. `build()` checks that it takes every
 * collection's events.
 */
export type EventPublisher = { publish(event: object): Promise<void> };

/** What `build()` takes as `events`: the app's publisher, or an outbox. */
export type EventsPort = EventPublisher | Outbox<Catalog>;

/** Where a write's events go: what the app gave, or its transaction's attempt. */
export type Delivery = EventsPort | Attempt;

/**
 * An `EventCatalog` class as the outbox reads it. `message` is a method
 * signature, so its parameter is bivariant: any catalog fits here.
 */
export type Catalog = {
  readonly events: Readonly<
    Record<
      string,
      (abstract new (...args: never[]) => object) & { readonly token: string }
    >
  >;
  message(event: object): { readonly key: string; readonly payload: unknown };
};

/**
 * What `outbox()` returns and `build()` takes as `events`. It holds the
 * app's catalog. Only its type is exported, so an app can name it.
 */
export class Outbox<C extends Catalog> {
  readonly #catalog: C;

  constructor(catalog: C) {
    this.#catalog = catalog;
  }

  /** The rows that store `events`, in order. Throws for one it cannot store. */
  static rows(outbox: Outbox<Catalog>, events: readonly object[]): OutboxRow[] {
    const catalog = outbox.#catalog;
    // One time for them all, so `position` alone orders them.
    const createdAt = new Date().toISOString();
    return events.map((event, position) => {
      const { key, payload } = catalog.message(event);
      const token = catalog.events[key]?.token ?? key;
      return {
        id: crypto.randomUUID(),
        token,
        payload: encoded(token, payload),
        createdAt,
        position,
      };
    });
  }
}

/** `payload` as JSON, which is what a queue would make of it. */
function encoded(token: string, payload: unknown): string {
  let json: string | undefined;
  let cause: unknown;
  try {
    json = JSON.stringify(payload);
  } catch (error) {
    cause = error;
  }
  if (json === undefined) {
    throw new Error(
      `Lattice: the payload of "${token}" cannot be stored as JSON`,
      { cause },
    );
  }
  return json;
}

/**
 * Runs a write and delivers the events it owes: the one place that decides
 * how. With an outbox, the write and its events are one store transaction,
 * so both are stored or neither is. The store may run `work` again, and only
 * the last run's events are stored.
 *
 * With a publisher, the events are published after the write, which runs in
 * a transaction only when `atomic`. A publish that fails then reaches the
 * caller although the write stays: the gap an outbox closes.
 *
 * Inside an app's transaction, its attempt holds the events until `work`
 * ends, and the write joins that transaction.
 */
export async function committed<T>(
  store: CollectionStore,
  events: Delivery,
  atomic: boolean,
  work: (store: CollectionStore) => Promise<Owed<T>>,
): Promise<T> {
  if (events instanceof Attempt) return events.write(store, work);
  if (events instanceof Outbox) {
    return store.transaction(async (tx) => {
      const { value, owed } = await work(tx);
      for (const row of Outbox.rows(events, owed)) {
        await tx.insert(outboxCollection, row);
      }
      return value;
    });
  }
  const { value, owed } = atomic
    ? await store.transaction(work)
    : await work(store);
  for (const event of owed) await events.publish(event);
  return value;
}

/**
 * Stores each event in the same transaction as its write, for a relay to
 * publish. `catalog` is the app's domain catalog: an event outside it fails
 * the write.
 */
export function outbox<C extends Catalog>(catalog: C): Outbox<C> {
  return new Outbox(catalog);
}
