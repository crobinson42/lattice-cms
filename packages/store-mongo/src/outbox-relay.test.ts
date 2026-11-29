import { MemoryLogger } from '@hexok/logger';
import { type OutboxRow, outboxCollection } from '@latticecms/core/store';
import { MongoClient } from 'mongodb';
import {
  afterAll,
  afterEach,
  beforeEach,
  describe,
  expect,
  inject,
  it,
  vi,
} from 'vitest';
import {
  MongoStore,
  type OutboxMessage,
  OutboxRelay,
  type OutboxRelayOptions,
} from './index.js';
import { databases } from './test/databases.js';

const dbs = databases();
const client = new MongoClient(dbs.url);
afterAll(async () => {
  await client.close();
  await dbs.close();
});

type Row = Omit<OutboxRow, 'id'> & { _id: string };
type Lease = { _id: string; token: string; acquiredAt: Date; expiresAt: Date };

let database: string;
let store: MongoStore;
let logger: MemoryLogger;
let relays: OutboxRelay[];

beforeEach(async () => {
  database = dbs.fresh();
  logger = new MemoryLogger();
  relays = [];
  store = new MongoStore({ url: dbs.url, database });
  await store.start();
});

afterEach(async () => {
  vi.restoreAllMocks();
  await Promise.all(relays.map((relay) => relay.stop()));
  await store.stop();
  await dbs.drop(database);
});

const rows = () => client.db(database).collection<Row>(outboxCollection);
const leases = () => client.db(database).collection<Lease>('_outbox_lock');

/** Stores rows as core does, oldest first, with these ids. */
async function seed(...ids: string[]) {
  const createdAt = new Date().toISOString();
  await rows().insertMany(
    ids.map((id, position) => ({
      _id: id,
      token: 'things.created',
      payload: JSON.stringify({ id }),
      createdAt,
      position,
    })),
  );
}

function relay(
  publish: OutboxRelayOptions['publish'],
  options: Partial<OutboxRelayOptions> = {},
) {
  const made = new OutboxRelay({
    store,
    publish,
    logger,
    pollMs: 20,
    ...options,
  });
  relays.push(made);
  return made;
}

/** A `publish` that records ids, and fails for the ones in `failing`. */
function recorder(failing = new Set<string>()) {
  const tried: string[] = [];
  const sent: string[] = [];
  return {
    tried,
    sent,
    failing,
    publish: async ({ id }: OutboxMessage) => {
      tried.push(id);
      if (failing.has(id)) throw new TypeError(`secret ${id}`);
      sent.push(id);
    },
  };
}

/** Waits until `check` passes. */
const eventually = (check: () => void | Promise<void>, timeout = 10_000) =>
  vi.waitFor(check, { timeout, interval: 20 });

const drained = () =>
  eventually(async () => expect(await rows().countDocuments()).toBe(0));

/** A promise a test settles. */
function gate() {
  let open = () => {};
  const opened = new Promise<void>((resolve) => {
    open = resolve;
  });
  return { open, opened };
}

describe('OutboxRelay', () => {
  it('publishes each stored event in order, then deletes it', async () => {
    const messages: OutboxMessage[] = [];
    await seed('b', 'a', 'c');
    const [first] = await rows().find({ _id: 'b' }).toArray();

    await relay(async (message) => messages.push(message)).start();
    await drained();

    expect(messages.map(({ id }) => id)).toEqual(['b', 'a', 'c']);
    expect(messages[0]).toEqual({
      id: 'b',
      token: 'things.created',
      payload: { id: 'b' },
      createdAt: first?.createdAt,
    });

    await seed('later');
    await drained();
    expect(messages.at(-1)?.id).toBe('later');
  });

  it('works through a backlog without waiting between passes', async () => {
    const { sent, publish } = recorder();
    const ids = Array.from({ length: 101 }, (_, index) => `e${index}`);
    await seed(...ids);
    // Two passes: a wait between them would outlast the test.
    await relay(publish, { pollMs: 60_000 }).start();
    await drained();
    expect(sent).toEqual(ids);
  }, 15_000);

  it('publishes an event once when the app’s client writes with w: 1', async () => {
    const { sent, publish } = recorder();
    const ids = Array.from({ length: 30 }, (_, index) => `e${index}`);
    await seed(...ids);
    const fast = new MongoStore({
      url: dbs.url,
      database,
      client: { writeConcern: { w: 1 } },
    });
    await fast.start();
    const running = relay(publish, { store: fast, pollMs: 1 });
    try {
      await running.start();
      await drained();
      // A pass that read a deleted row would have published it again by now.
      await new Promise((resolve) => setTimeout(resolve, 200));
      expect(sent).toEqual(ids);
    } finally {
      await running.stop();
      await fast.stop();
    }
  }, 15_000);

  it('keeps the event until publish resolves, and stop() waits for it', async () => {
    const { open, opened } = gate();
    const started: string[] = [];
    await seed('a', 'b');
    const running = relay(async ({ id }) => {
      started.push(id);
      await opened;
    });
    await running.start();
    await eventually(() => expect(started).toEqual(['a']));

    let stopped = false;
    const stopping = running.stop().then(() => {
      stopped = true;
    });
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(stopped).toBe(false);
    expect(await rows().countDocuments()).toBe(2);
    expect(await leases().countDocuments()).toBe(1);

    open();
    await stopping;
    // The one in progress finished, and no other started.
    expect(started).toEqual(['a']);
    expect((await rows().find().toArray()).map((row) => row._id)).toEqual([
      'b',
    ]);
    expect(await leases().countDocuments()).toBe(0);
  });

  it('publishes an event again, with its id, when its row was not deleted', async () => {
    const messages: OutboxMessage[] = [];
    await seed('a');
    const [row] = await rows().find().toArray();
    // The first publish succeeds, and then the delete cannot: as a crash
    // between the two leaves it.
    const other = new MongoStore({ url: dbs.url, database });
    await other.start();
    await relay(
      async (message) => {
        messages.push(message);
        if (messages.length === 1) await other.stop();
      },
      { store: other },
    ).start();
    await eventually(() =>
      expect(logger.records.map(({ message }) => message)).toContain(
        'outbox relay',
      ),
    );
    expect(await rows().find().toArray()).toEqual([row]);
    // Its own client is closed, so it left its lease to expire.
    await leases().deleteMany({});

    await relay(async (message) => messages.push(message)).start();
    await drained();
    expect(messages).toHaveLength(2);
    expect(messages[1]).toEqual(messages[0]);
  });
});

describe('an event that fails to publish', () => {
  it('does not hold up the others, waits longer each time, and is published once it can be', async () => {
    const { tried, sent, failing, publish } = recorder(new Set(['bad']));
    await seed('bad', 'good');
    await relay(publish).start();

    await eventually(() => expect(sent).toEqual(['good']));
    expect(tried).toEqual(['bad', 'good']);
    const waits = async (attempts: number) => {
      let retryAt = '';
      await eventually(async () => {
        const row = await rows().findOne({ _id: 'bad' });
        expect(row?.attempts).toBe(attempts);
        retryAt = row?.retryAt ?? '';
      });
      return Date.parse(retryAt) - Date.now();
    };
    const first = await waits(1);
    const second = await waits(2);
    expect(first).toBeLessThanOrEqual(1000);
    expect(second).toBeGreaterThan(1000);
    expect(second).toBeLessThanOrEqual(2000);

    // After many failures it waits a minute, and no longer.
    await rows().updateOne(
      { _id: 'bad' },
      { $set: { attempts: 5000, retryAt: new Date(0).toISOString() } },
    );
    const last = await waits(5001);
    expect(last).toBeGreaterThan(50_000);
    expect(last).toBeLessThanOrEqual(60_000);

    failing.clear();
    await rows().updateOne(
      { _id: 'bad' },
      { $set: { retryAt: new Date(0).toISOString() } },
    );
    await drained();
    expect(sent).toEqual(['good', 'bad']);
  });

  it('is one whose publish has not settled after 10 seconds, which ends a stop() too', async () => {
    const started: string[] = [];
    await seed('stuck', 'good');
    const running = relay(({ id }) => {
      started.push(id);
      return new Promise(() => {});
    });
    await running.start();
    await eventually(() => expect(started).toEqual(['stuck']));
    const asked = Date.now();
    await running.stop();
    expect(Date.now() - asked).toBeLessThan(11_000);

    expect(started).toEqual(['stuck']);
    expect(await rows().findOne({ _id: 'stuck' })).toMatchObject({
      attempts: 1,
      retryAt: expect.any(String),
    });
    expect(await leases().countDocuments()).toBe(0);
    expect(logger.records.at(-1)).toMatchObject({
      message: 'outbox publish',
      fields: { id: 'stuck', error: 'TimeoutError' },
    });
  }, 20_000);

  it('logs the id, token, attempts and error name, and nothing a payload could be in', async () => {
    const { publish } = recorder(new Set(['bad']));
    await seed('bad');
    await relay(publish).start();
    await eventually(() =>
      expect(logger.records).toContainEqual(
        expect.objectContaining({
          level: 'error',
          message: 'outbox publish',
          fields: {
            id: 'bad',
            token: 'things.created',
            attempts: 1,
            error: 'TypeError',
          },
        }),
      ),
    );
    expect(JSON.stringify(logger.records)).not.toContain('secret');
  });

  it('does not stop new events, however many others are due again', async () => {
    const bad = Array.from({ length: 150 }, (_, index) => `bad${index}`);
    const { sent, publish } = recorder(new Set(bad));
    await seed(...bad);
    // Each has failed before, is older than the new one, and is due.
    await rows().updateMany(
      {},
      { $set: { attempts: 1, retryAt: new Date(0).toISOString() } },
    );
    await seed('good');
    await relay(publish).start();
    // Past each of the others first, it would take at least 3 s.
    await eventually(() => expect(sent).toEqual(['good']), 2000);
  });

  it('ends each list, so an outage costs two failed calls a pass', async () => {
    const due = ['due1', 'due2', 'due3'];
    const fresh = ['new1', 'new2', 'new3'];
    const { tried, publish } = recorder(new Set([...due, ...fresh]));
    await seed(...due);
    await rows().updateMany(
      {},
      { $set: { attempts: 1, retryAt: new Date(0).toISOString() } },
    );
    await seed(...fresh);
    // One pass.
    await relay(publish, { pollMs: 60_000 }).start();
    await eventually(() => expect(tried).toHaveLength(2));
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect(tried).toEqual(['new1', expect.stringContaining('due')]);
  });

  it('is one whose publish throws before it returns a promise, or whose payload is not JSON', async () => {
    await seed('thrown', 'broken', 'good');
    await rows().updateOne({ _id: 'broken' }, { $set: { payload: '{' } });
    const sent: string[] = [];
    await relay(({ id }) => {
      if (id === 'thrown') throw new Error('not a promise');
      sent.push(id);
      return Promise.resolve();
    }).start();
    await eventually(async () => {
      expect(sent).toEqual(['good']);
      expect(await rows().countDocuments({ attempts: { $gte: 1 } })).toBe(2);
    });
  });
});

describe('the relay’s lease', () => {
  it('lets one relay publish, and the next take over when it stops', async () => {
    const a = recorder();
    const b = recorder();
    const first = relay(a.publish);
    await first.start();
    await eventually(async () =>
      expect(await leases().countDocuments()).toBe(1),
    );
    await relay(b.publish).start();
    await seed('one', 'two');
    await drained();
    expect(a.sent).toEqual(['one', 'two']);
    expect(b.sent).toEqual([]);

    await first.stop();
    await seed('three');
    await drained();
    expect(a.sent).toHaveLength(2);
    expect(b.sent).toEqual(['three']);
  });

  it('is taken over when the relay that held it died', async () => {
    const { sent, publish } = recorder();
    await seed('a');
    await leases().insertOne({
      _id: 'relay',
      token: 'dead',
      acquiredAt: new Date(),
      expiresAt: new Date(Date.now() + 2000),
    });
    await relay(publish).start();
    await eventually(() =>
      expect(logger.records.map(({ message }) => message)).toContain(
        'outbox relay waiting for another',
      ),
    );
    expect(sent).toEqual([]);
    await drained();
    expect(sent).toEqual(['a']);
  });

  it('does not hold up a stop() that comes while it waits', async () => {
    await leases().insertOne({
      _id: 'relay',
      token: 'other',
      acquiredAt: new Date(),
      expiresAt: new Date(Date.now() + 60_000),
    });
    const waiting = relay(async () => {});
    await waiting.start();
    await eventually(() => expect(logger.records).not.toEqual([]));
    const asked = Date.now();
    await waiting.stop();
    expect(Date.now() - asked).toBeLessThan(900);
    // The other's lease is untouched, and a cancelled wait is no error.
    expect((await leases().findOne())?.token).toBe('other');
    expect(logger.records.filter(({ level }) => level === 'error')).toEqual([]);
  });

  it('starts no publish once its time is over, before any timer says so', async () => {
    const log: string[] = [];
    await seed('a', 'b');
    await relay(async ({ id }) => {
      log.push(id, ...logger.records.map(({ message }) => message));
      logger.records.length = 0;
      // As after the process was suspended: the clock is ahead, and the
      // timers have not run.
      const now = Date.now();
      if (id === 'a') vi.spyOn(Date, 'now').mockReturnValue(now + 60_000);
    }).start();
    await drained();
    expect(log).toEqual([
      'a',
      'outbox relay active',
      'b',
      'outbox relay lost its lease',
      'outbox relay active',
    ]);
  });

  it('starts no publish once it is lost, and leaves the new holder’s lease', async () => {
    const started: string[] = [];
    await seed('a', 'b', 'c', 'd', 'e', 'f', 'g', 'h');
    // Longer in all than the third of the lease a renewal takes to find it
    // gone, so it is lost while one of them is being published.
    const running = relay(async ({ id }) => {
      started.push(id);
      await new Promise((resolve) => setTimeout(resolve, 3000));
    });
    await running.start();
    await eventually(() => expect(started).toEqual(['a']));
    await leases().updateOne(
      { _id: 'relay' },
      {
        $set: { token: 'other', expiresAt: new Date(Date.now() + 120_000) },
      },
    );
    await eventually(
      () =>
        expect(logger.records.map(({ message }) => message)).toContain(
          'outbox relay lost its lease',
        ),
      20_000,
    );
    const before = started.length;
    expect(before).toBeLessThan(8);
    // Longer than its wait before it tries for the lease again.
    await new Promise((resolve) => setTimeout(resolve, 1500));
    expect(started).toHaveLength(before);
    expect((await leases().findOne())?.token).toBe('other');
    // The publish in progress finished, so its row is gone too.
    expect(await rows().countDocuments()).toBe(8 - before);
  }, 30_000);
});

describe('the relay’s lifecycle', () => {
  it('refuses to start before its store, and starts once the store has', async () => {
    const { sent, publish } = recorder();
    const other = new MongoStore({ url: dbs.url, database });
    const early = relay(publish, { store: other });
    await expect(early.start()).rejects.toMatchObject({ code: 'NotStarted' });
    await early.stop();

    await other.start();
    await seed('a');
    await early.start();
    await drained();
    expect(sent).toEqual(['a']);
    await early.stop();
    await other.stop();
  });

  it('starts once, stops more than once, and starts again', async () => {
    const { sent, publish } = recorder();
    const running = relay(publish);
    await running.start();
    await running.start();
    await seed('a');
    await drained();

    const stopping = running.stop();
    // This start waits for the stop, then runs.
    const again = running.start();
    await Promise.all([stopping, again]);
    await seed('b');
    await drained();
    expect(sent).toEqual(['a', 'b']);

    await Promise.all([running.stop(), running.stop()]);
    await seed('c');
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect(sent).toEqual(['a', 'b']);
  });

  it('stays stopped when a stop() follows a start() that is still waiting', async () => {
    const { sent, publish } = recorder();
    const running = relay(publish);
    await running.start();
    await Promise.all([running.stop(), running.start(), running.stop()]);
    await seed('a');
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(sent).toEqual([]);

    // The last call decides.
    await running.start();
    await Promise.all([
      running.stop(),
      running.start(),
      running.stop(),
      running.start(),
    ]);
    await drained();
    expect(sent).toEqual(['a']);
  });

  it('recovers when its store stops and starts again', async () => {
    const { sent, publish } = recorder();
    await relay(publish).start();
    await seed('a');
    await drained();

    await store.stop();
    await eventually(() =>
      expect(logger.records).toContainEqual(
        expect.objectContaining({ level: 'error', message: 'outbox relay' }),
      ),
    );
    await seed('b');
    // It could not release the lease, so this stands in for it expiring.
    await leases().deleteMany({});
    await store.start();

    await drained();
    expect(sent).toEqual(['a', 'b']);
  });

  it('works on a standalone server, and warns that it has no transactions', async () => {
    const url = inject('standaloneUrl');
    const alone = new MongoStore({ url, database });
    const direct = new MongoClient(url);
    const { sent, publish } = recorder();
    const running = relay(publish, { store: alone });
    try {
      await alone.start();
      await alone.insert(outboxCollection, {
        id: 'a',
        token: 'things.created',
        payload: '{}',
        createdAt: new Date().toISOString(),
        position: 0,
      });
      await running.start();
      await eventually(() => expect(sent).toEqual(['a']));
      expect(logger.records[0]).toMatchObject({
        level: 'warn',
        message: expect.stringContaining('has no transactions'),
      });
    } finally {
      await running.stop();
      await alone.stop();
      await direct.db(database).dropDatabase();
      await direct.close();
    }
  });

  it('does not warn on a replica set', async () => {
    await relay(async () => {}).start();
    await eventually(() => expect(logger.records).not.toEqual([]));
    expect(logger.records.filter(({ level }) => level === 'warn')).toEqual([]);
  });
});
