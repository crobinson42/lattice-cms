import { type Db, MongoClient } from 'mongodb';
import {
  afterAll,
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';
import { type Hold, type LeaseOptions, leaseLock, sleep } from './lease.js';
import { databases } from './test/databases.js';

const dbs = databases();
const client = new MongoClient(dbs.url);
afterAll(async () => {
  await client.close();
  await dbs.close();
});

let database: string;
beforeEach(() => {
  database = dbs.fresh();
});
afterEach(async () => {
  vi.restoreAllMocks();
  await dbs.drop(database);
});

/** Long enough that a slow machine does not change what a test sees. */
const ttlMs = 3000;
/** A lease is safe to use until this long after it was asked for. */
const safeMs = ttlMs - 750;

const locked = (db: Db, options: Partial<LeaseOptions> = {}) =>
  leaseLock(db, {
    collection: 'locks',
    id: 'one',
    ttlMs,
    onWait: () => {},
    lost: () => new Error('lost'),
    ...options,
  });

const leases = () => client.db(database).collection('locks');

type Method = 'findOneAndUpdate' | 'updateOne' | 'deleteOne';

/** The database, with each call of its collections made by `around`. */
function around(
  wrap: (method: string, call: () => Promise<unknown>) => Promise<unknown>,
): Db {
  return new Proxy(client.db(database), {
    get(target, key) {
      if (key !== 'collection') return Reflect.get(target, key, target);
      return (...args: Parameters<Db['collection']>) =>
        new Proxy(target.collection(...args), {
          get(inner, name) {
            const value = Reflect.get(inner, name, inner);
            if (typeof value !== 'function') return value;
            return (...input: unknown[]) =>
              wrap(String(name), () => value.apply(inner, input));
          },
        });
    },
  });
}

/**
 * The database, where the nth call of `method` answers `delays[n]` ms late.
 * The server has done the work by then: only the answer is slow.
 */
function slow(method: Method, delays: number[]): Db {
  let call = 0;
  return around(async (name, run) => {
    const answer = await run();
    if (name === method) await sleep(delays[call++] ?? 0);
    return answer;
  });
}

/** The database, where calls of `method` are done, but their answers are lost. */
function lossy(method: Method): Db {
  return around(async (name, run) => {
    const answer = await run();
    if (name === method) throw new Error('no answer');
    return answer;
  });
}

describe('leaseLock', () => {
  it('does not work on a lease whose answer came too late to be safe', async () => {
    // One holder at a time, for as long as each works.
    const working = new Set<string>();
    const held: string[] = [];
    let overlapped = false;
    const work = (name: string, ms: number) => async (hold: Hold) => {
      overlapped ||= working.size > 0;
      held.push(name);
      working.add(name);
      await sleep(ms, hold.signal);
      working.delete(name);
    };

    const late = locked(slow('findOneAndUpdate', [ttlMs + 500])).run(
      work('late', 100),
    );
    await sleep(500);
    const other = locked(client.db(database)).run(work('other', 1500));
    await Promise.all([late, other]);

    expect(overlapped).toBe(false);
    expect(held).toEqual(['other', 'late']);
    expect(await leases().countDocuments()).toBe(0);
  }, 15_000);

  it('leaves no lease when it gives up after a late answer', async () => {
    const run = locked(slow('findOneAndUpdate', [safeMs + 100]), {
      deadline: { waitMs: 1000, error: () => new Error('gave up') },
    }).run(async () => 'worked');
    await expect(run).rejects.toThrow('gave up');
    expect(await leases().countDocuments()).toBe(0);
  }, 15_000);

  it('is lost in time when a late answer is followed by renewals that never come', async () => {
    const asked = Date.now();
    let acquired = false;
    const hung = around(async (name, run) => {
      if (name === 'updateOne') return new Promise(() => {});
      const answer = await run();
      if (name === 'findOneAndUpdate' && !acquired) {
        acquired = true;
        await sleep(safeMs - 250);
      }
      return answer;
    });
    await locked(hung).run(({ signal }) => sleep(10_000, signal));
    // The lease ends on the server a margin after this.
    expect(Date.now() - asked).toBeLessThan(ttlMs - 250);
  }, 15_000);

  it('counts a renewal from when it was asked for', async () => {
    const asked = Date.now();
    // The first renewal, after 1 s, answers 1 s late. The next takes too long.
    const db = slow('updateOne', [1000, 60_000]);
    await locked(db).run(({ signal }) => sleep(10_000, signal));
    const lasted = Date.now() - asked;
    expect(lasted).toBeGreaterThan(ttlMs);
    expect(lasted).toBeLessThan(ttlMs / 3 + ttlMs - 250);
  }, 15_000);

  it('is held by the clock, before any timer says otherwise', async () => {
    await locked(client.db(database)).run(async ({ signal, held }) => {
      expect(held()).toBe(true);
      const now = Date.now();
      vi.spyOn(Date, 'now').mockReturnValue(now + safeMs);
      expect(signal.aborted).toBe(false);
      expect(held()).toBe(false);
      expect(signal.aborted).toBe(true);
      // Once lost, it stays lost.
      vi.restoreAllMocks();
      expect(held()).toBe(false);
    });
  });

  it('is not used longer when the wall clock is set back', async () => {
    const real = Date.now.bind(Date);
    const started = performance.now();
    let acquired = false;
    const db = around(async (name, run) => {
      if (name === 'updateOne') return new Promise(() => {});
      const answer = await run();
      if (name === 'findOneAndUpdate' && !acquired) {
        acquired = true;
        vi.spyOn(Date, 'now').mockImplementation(() => real() - 3_600_000);
      }
      return answer;
    });
    await locked(db).run(({ signal }) => sleep(10_000, signal));
    expect(performance.now() - started).toBeLessThan(ttlMs - 250);
  }, 15_000);

  it('leaves no lease when the answer to taking it was lost', async () => {
    const run = locked(lossy('findOneAndUpdate')).run(async () => 'worked');
    await expect(run).rejects.toThrow('no answer');
    expect(await leases().countDocuments()).toBe(0);
  });

  it('keeps what work did when it cannot release the lease', async () => {
    const db = lossy('deleteOne');
    const done = locked(db).run(async () => 'worked');
    await expect(done).resolves.toBe('worked');
    const failed = locked(db).run(async () => {
      throw new Error('its own error');
    });
    await expect(failed).rejects.toThrow('its own error');
  });

  it('releases without waiting for a renewal, which cannot bring the lease back', async () => {
    let renewing = () => {};
    const started = new Promise<void>((resolve) => {
      renewing = resolve;
    });
    let late: Promise<unknown> | undefined;
    const db = around(async (name, run) => {
      if (name !== 'updateOne') return run();
      renewing();
      late = sleep(500).then(run);
      return late;
    });
    await locked(db).run(() => started);
    expect(await leases().countDocuments()).toBe(0);
    expect(await late).toMatchObject({ matchedCount: 0 });
    expect(await leases().countDocuments()).toBe(0);
  }, 15_000);

  it('writes with a majority, whatever the client does', async () => {
    const monitored = new MongoClient(dbs.url, {
      writeConcern: { w: 1 },
      monitorCommands: true,
    });
    const sent: unknown[][] = [];
    monitored.on('commandStarted', ({ commandName, command }) => {
      if (['findAndModify', 'update', 'delete'].includes(commandName)) {
        sent.push([commandName, command.writeConcern]);
      }
    });
    try {
      await locked(monitored.db(database)).run(() => sleep(ttlMs / 2));
    } finally {
      await monitored.close();
    }
    expect(sent).toEqual([
      ['findAndModify', { w: 'majority' }],
      ['update', { w: 'majority' }],
      ['delete', { w: 'majority' }],
    ]);
  }, 15_000);
});
