import type { Logger } from '@hexok/logger';
import { type OutboxRow, outboxCollection } from '@latticecms/core/store';
import type { Collection, Filter, Sort } from 'mongodb';
import { type Hold, leaseLock, sleep } from './lease.js';
import { connectionOf, type MongoStore } from './mongo-store.js';

/** One stored event, as the relay gives it to `publish`. */
export type OutboxMessage = {
  /** The event's id: the same each time it is published. */
  readonly id: string;
  /** The event's token, such as `deals.created`. */
  readonly token: string;
  /** The event's payload, parsed from JSON and not validated. */
  readonly payload: unknown;
  /** When the event was stored. */
  readonly createdAt: string;
};

export type OutboxRelayOptions = {
  /** The store the app writes to. Start it before the relay, and stop it after. */
  readonly store: MongoStore;
  /**
   * Sends one event on, such as to a queue. The event stays stored until
   * this resolves. One that rejects, or takes longer than 10 seconds, is
   * retried later, so it can receive an event more than once.
   */
  readonly publish: (message: OutboxMessage) => Promise<unknown>;
  readonly logger: Logger;
  /** How long to wait before it looks for events again. Default 500. */
  readonly pollMs?: number;
};

/** A row in MongoDB, where its `id` is `_id`. */
type Row = Omit<OutboxRow, 'id'> & { readonly _id: string };

/** How long a relay that died keeps the others waiting. */
const leaseMs = 30_000;
/** How long to wait after a database error, or a lost lease. */
const recoverMs = 1000;
/** How many rows of each kind a pass takes. */
const passSize = 100;
/**
 * How long `publish` has. A Redis client holds its commands through an
 * outage, so without a limit one call would block the relay and `stop()`
 * until Redis is back.
 */
const publishMs = 10_000;

/** How long after its nth failure a row is due again: 1 s, doubling to 1 minute. */
function backoff(attempts: number): number {
  return Math.min(60_000, 1000 * 2 ** (attempts - 1));
}

/** Settles as `work` does, or rejects with a `TimeoutError` after `ms`. */
async function within(ms: number, work: Promise<unknown>): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(
      () => reject(new DOMException(`took over ${ms} ms`, 'TimeoutError')),
      ms,
    );
  });
  try {
    await Promise.race([work, timeout]);
  } finally {
    clearTimeout(timer);
  }
}

/** What a log may carry of an error. Its message can quote a document. */
function nameOf(error: unknown): string {
  return error instanceof Error ? error.name : typeof error;
}

/**
 * Publishes the events an outbox stored, then deletes them. One relay works
 * at a time, under a lease: the others wait, and one takes over when it
 * stops or dies. Each event is published at least once, and every repeat
 * has the same id. The order is approximate.
 */
export class OutboxRelay {
  #run:
    | { readonly stopping: AbortController; readonly done: Promise<void> }
    | undefined;
  /** How many times `stop()` was called: a later one ends a waiting start. */
  #stops = 0;

  constructor(private readonly options: OutboxRelayOptions) {}

  /**
   * Starts the relay, and returns before it holds the lease. Rejects with
   * `MongoStoreError` when the store is not started. Does nothing when the
   * relay is running. One called during a `stop()` waits for it, and starts
   * nothing if `stop()` is called again meanwhile.
   */
  async start(): Promise<void> {
    const stops = this.#stops;
    while (this.#run !== undefined) {
      if (!this.#run.stopping.signal.aborted) return;
      await this.#run.done;
      if (this.#stops !== stops) return;
    }
    const { store, logger } = this.options;
    if (!connectionOf(store).transactions) {
      logger.warn(
        'outbox relay: this MongoDB server has no transactions, so a crash can lose an event',
      );
    }
    const stopping = new AbortController();
    const done = this.#work(stopping.signal).finally(() => {
      this.#run = undefined;
    });
    this.#run = { stopping, done };
  }

  /**
   * Stops the relay: waits for the event it is publishing, for up to 10
   * seconds, and for its database calls, then releases the lease. Call it
   * before you stop what `publish` uses, and the store.
   */
  async stop(): Promise<void> {
    this.#stops += 1;
    this.#run?.stopping.abort();
    await this.#run?.done;
  }

  /** Holds the lease and relays, again after each error, until `stopping`. */
  async #work(stopping: AbortSignal): Promise<void> {
    const { store, logger } = this.options;
    while (!stopping.aborted) {
      try {
        // Asked for each time: a store that restarts has a new client.
        const { db } = connectionOf(store);
        const lock = leaseLock(db, {
          collection: '_outbox_lock',
          id: 'relay',
          ttlMs: leaseMs,
          onWait: (heldSince) =>
            logger.info('outbox relay waiting for another', {
              ...(heldSince === undefined
                ? {}
                : { heldSince: heldSince.toISOString() }),
            }),
          cancel: stopping,
          lost: () => new Error('the outbox lease was lost'),
        });
        // Only what a majority has: a failover could undo a newer write
        // after its event was published. The writes wait for a majority too,
        // whatever the app's client does: otherwise the next pass still reads
        // a deleted row, and publishes it again.
        const rows = db.collection<Row>(outboxCollection, {
          readConcern: { level: 'majority' },
          readPreference: 'primary',
          writeConcern: { w: 'majority' },
        });
        await lock.run(async (hold) => {
          logger.info('outbox relay active');
          await this.#relay(rows, {
            signal: AbortSignal.any([hold.signal, stopping]),
            held: () => hold.held() && !stopping.aborted,
          });
          if (!hold.held()) logger.warn('outbox relay lost its lease');
        });
      } catch (error) {
        // The wait for the lease ends with the reason it was cancelled.
        if (error !== stopping.reason) {
          logger.error('outbox relay', { error: nameOf(error) });
        }
      }
      await sleep(recoverMs, stopping);
    }
  }

  async #relay(rows: Collection<Row>, hold: Hold): Promise<void> {
    while (hold.held()) {
      // Two lists, and each ends at its first failure. Rows that failed
      // before are then apart from the new ones, however many there are, and
      // an outage costs two failed calls a pass. New rows that all fail are
      // the price: each pass gets past one of them.
      const fresh = await this.#publishAll(
        rows,
        { retryAt: { $exists: false } },
        { createdAt: 1, position: 1 },
        hold,
      );
      const retried = await this.#publishAll(
        rows,
        { retryAt: { $lte: new Date().toISOString() } },
        { retryAt: 1 },
        hold,
      );
      if (!fresh && !retried) {
        await sleep(this.options.pollMs ?? 500, hold.signal);
      }
    }
  }

  /** Publishes rows until one fails. Returns whether there may be more to do now. */
  async #publishAll(
    rows: Collection<Row>,
    filter: Filter<Row>,
    sort: Sort,
    hold: Hold,
  ): Promise<boolean> {
    let published = 0;
    // Read as they are published: a row can be as large as a document.
    for await (const row of rows.find(filter, { sort, limit: passSize })) {
      if (!hold.held() || !(await this.#publish(rows, row))) return false;
      published += 1;
    }
    return published === passSize;
  }

  /** Publishes one row and deletes it. On a failure, sets when to try again. */
  async #publish(rows: Collection<Row>, row: Row): Promise<boolean> {
    const { _id: id, token, payload, createdAt } = row;
    try {
      const message = { id, token, payload: JSON.parse(payload), createdAt };
      await within(publishMs, this.options.publish(message));
    } catch (error) {
      const attempts = (row.attempts ?? 0) + 1;
      this.options.logger.error('outbox publish', {
        id,
        token,
        attempts,
        error: nameOf(error),
      });
      const retryAt = new Date(Date.now() + backoff(attempts)).toISOString();
      await rows.updateOne({ _id: id }, { $set: { attempts, retryAt } });
      return false;
    }
    await rows.deleteOne({ _id: id });
    return true;
  }
}
