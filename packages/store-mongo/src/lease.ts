import type { Db } from 'mongodb';

/** A lock that `work` was given, and may have lost since. */
export type Hold = {
  /** Aborts when the lock is lost. */
  readonly signal: AbortSignal;
  /**
   * Whether the lock is still held, by the clocks. A timer aborts `signal`,
   * so after the process was suspended, `signal` can be behind. Ask this
   * before each step that needs the lock.
   */
  held(): boolean;
};

/**
 * The lock migrations and the outbox relay run under. An internal seam: the
 * lease below can be replaced by another lock, such as a hexok one, without
 * touching either (0027).
 */
export type Lock = {
  /** Waits for the lock, runs `work` while holding it, and releases it. */
  run<T>(work: (hold: Hold) => Promise<T>): Promise<T>;
};

/** The lease document: who holds the lock, and until when by the server's clock. */
type Lease = {
  _id: string;
  token: string;
  acquiredAt: Date;
  expiresAt: Date;
};

export type LeaseOptions = {
  /** Where the lease is kept: its collection, and its document's id. */
  readonly collection: string;
  readonly id: string;
  /** How long a lease lives without a renewal. It is renewed every third. */
  readonly ttlMs: number;
  /** Called once, when the lock is held by another process and the run waits. */
  readonly onWait: (heldSince: Date | undefined) => void;
  /** How long to wait for another process's lease, and what `run` then throws. */
  readonly deadline?: { readonly waitMs: number; readonly error: () => Error };
  /** Ends the wait when it aborts: `run` throws its reason. It does not end `work`. */
  readonly cancel?: AbortSignal;
  /** The reason the hold's signal aborts with when the lease is lost. */
  readonly lost: () => Error;
};

/** Resolves after `ms`, or at once when `signal` aborts or already has. */
export function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal?.aborted) return resolve();
    const timer = setTimeout(done, ms);
    function done() {
      clearTimeout(timer);
      signal?.removeEventListener('abort', done);
      resolve();
    }
    signal?.addEventListener('abort', done, { once: true });
  });
}

/** A moment, by the wall clock and by the one that is never set. */
type Moment = { readonly wall: number; readonly steady: number };

const now = (): Moment => ({ wall: Date.now(), steady: performance.now() });

/**
 * How long ago `moment` was: the longer of what the two clocks say. The wall
 * clock can be set back, and the steady one can stop while the host sleeps.
 */
const since = ({ wall, steady }: Moment): number =>
  Math.max(Date.now() - wall, performance.now() - steady);

/**
 * A lease in a collection of the store's database. Taken atomically with
 * the server's clock (`$$NOW`), so the clocks of the processes that share it
 * need not agree; renewed every third of its TTL; released by its random
 * token, so a process never releases another's lease. A lease whose holder
 * died expires and is taken over.
 */
export function leaseLock(db: Db, options: LeaseOptions): Lock {
  // Whatever the app's client does, a failover must not undo a lease write:
  // two processes would then hold the lock.
  const leases = db.collection<Lease>(options.collection, {
    writeConcern: { w: 'majority' },
  });
  const { id: leaseId, ttlMs, deadline, cancel } = options;
  // A lease is good until the TTL after it was last asked for or renewed, by
  // when that was sent. A process stops a margin before that, so it stops
  // before another can take the lock, even when a renewal never answers.
  const safeMs = ttlMs - Math.min(1000, ttlMs / 4);

  async function acquire(token: string): Promise<boolean> {
    // One atomic update, on the server's clock: it takes the lease only
    // when it has expired, or does not exist yet (a missing expiresAt
    // compares below any date). Otherwise it leaves the holder's fields as
    // they are. The returned token says who holds it.
    const expired = { $lt: ['$expiresAt', '$$NOW'] };
    const lease = await leases.findOneAndUpdate(
      { _id: leaseId },
      [
        {
          $set: {
            token: { $cond: [expired, token, '$token'] },
            acquiredAt: { $cond: [expired, '$$NOW', '$acquiredAt'] },
            expiresAt: {
              $cond: [expired, { $add: ['$$NOW', ttlMs] }, '$expiresAt'],
            },
          },
        },
      ],
      { upsert: true, returnDocument: 'after' },
    );
    return lease?.token === token;
  }

  async function renew(token: string): Promise<boolean> {
    const result = await leases.updateOne({ _id: leaseId, token }, [
      { $set: { expiresAt: { $add: ['$$NOW', ttlMs] } } },
    ]);
    return result.matchedCount === 1;
  }

  /** Best effort: a lease that could not be released expires. */
  async function release(token: string): Promise<void> {
    await leases.deleteOne({ _id: leaseId, token }).catch(() => {});
  }

  /** Takes the lease, and returns its token and when it asked for it. */
  async function wait(): Promise<{ token: string; asked: Moment }> {
    const started = now();
    const waitMs = deadline?.waitMs ?? Number.POSITIVE_INFINITY;
    const poll = Math.min(1000, ttlMs / 3);
    let waited = false;
    for (;;) {
      cancel?.throwIfAborted();
      // A token for each time it asks. With the token of a late answer whose
      // release failed, that old lease would pass for a new one.
      const token = crypto.randomUUID();
      const asked = now();
      const acquired = await acquire(token).catch(async (error: unknown) => {
        // It may have taken the lease, and only its answer was lost.
        await release(token);
        throw error;
      });
      if (acquired) {
        if (since(asked) < safeMs) return { token, asked };
        // The answer came too late: another process may hold the lease by
        // now.
        await release(token);
      } else if (!waited) {
        waited = true;
        const held = await leases.findOne({ _id: leaseId });
        options.onWait(held?.acquiredAt);
      }
      const left = waitMs - since(started);
      if (deadline !== undefined && left <= 0) throw deadline.error();
      await sleep(Math.min(poll, left), cancel);
    }
  }

  return {
    async run(work) {
      const { token, asked } = await wait();
      let sent = asked;
      const lost = new AbortController();
      const stopped = new AbortController();
      const held = () => {
        if (!lost.signal.aborted && since(sent) >= safeMs) {
          lost.abort(options.lost());
        }
        return !lost.signal.aborted;
      };
      const keep = (async () => {
        while (held()) {
          // From when it was sent, as its end is: a slow answer leaves less
          // time to renew.
          await sleep(Math.max(0, ttlMs / 3 - since(sent)), stopped.signal);
          if (stopped.signal.aborted) return;
          const at = now();
          const renewed = await Promise.race([
            renew(token).catch(() => false),
            sleep(Math.max(0, safeMs - since(sent)), stopped.signal).then(
              () => false,
            ),
          ]);
          if (stopped.signal.aborted) return;
          // Once lost, it stays lost, whatever a late renewal says.
          if (!held()) return;
          if (!renewed) {
            lost.abort(options.lost());
            return;
          }
          sent = at;
        }
      })();
      try {
        return await work({ signal: lost.signal, held });
      } finally {
        stopped.abort();
        await keep;
        await release(token);
      }
    },
  };
}
