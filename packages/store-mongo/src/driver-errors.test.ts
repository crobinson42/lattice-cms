import { type AddressInfo, connect, createServer, type Socket } from 'node:net';
import { inspect } from 'node:util';
import {
  collection,
  family,
  framework,
  LatticeError,
  unscoped,
} from '@latticecms/core';
import {
  ClientSession,
  Collection,
  type Db,
  MongoClient,
  MongoOperationTimeoutError,
  MongoServerError,
} from 'mongodb';
import {
  afterAll,
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';
import { z } from 'zod';
import { MongoStore } from './index.js';
import { databases } from './test/databases.js';

const dbs = databases();
const client = new MongoClient(dbs.url);
afterAll(async () => {
  await client.close();
  await dbs.close();
});

const secret = 'made-up-secret';
let database: string;
let db: Db;
let store: MongoStore;

beforeEach(async () => {
  database = dbs.fresh();
  db = client.db(database);
  store = new MongoStore({ url: dbs.url, database });
  await store.start();
});

afterEach(async () => {
  vi.restoreAllMocks();
  await store.stop();
  await dbs.drop(database);
});

async function thrownBy(call: () => Promise<unknown>): Promise<unknown> {
  let result: unknown;
  try {
    result = await call();
  } catch (error) {
    return error;
  }
  throw new Error(`expected an error, got ${inspect(result)}`);
}

/** All an error holds: its message, stack, cause and every property, hidden or not. */
function everything(error: unknown): string {
  return inspect(error, {
    depth: null,
    showHidden: true,
    getters: true,
    maxStringLength: null,
  });
}

/**
 * A connection to `url`'s server that can stop passing requests on. A real
 * timeout by a held lock would slow every other test file's writes, since
 * they share the server.
 */
async function proxy(url: string) {
  const { hostname, port } = new URL(url);
  const sockets = new Set<Socket>();
  let stalled = false;
  const server = createServer((from) => {
    const to = connect(Number(port), hostname);
    from.on('data', (data) => {
      if (!stalled) to.write(data);
    });
    to.on('data', (data) => from.write(data));
    for (const [socket, other] of [
      [from, to],
      [to, from],
    ] as const) {
      sockets.add(socket);
      socket.on('error', () => {});
      socket.on('close', () => other.destroy());
    }
  });
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => resolve());
  });
  const address = server.address() as AddressInfo;
  return {
    // Direct, or the driver would connect to the replica set's own address.
    url: `mongodb://127.0.0.1:${address.port}/?directConnection=true`,
    stall: (value: boolean) => {
      stalled = value;
    },
    close: async () => {
      for (const socket of sockets) socket.destroy();
      await new Promise((resolve) => server.close(resolve));
    },
  };
}

/** A server error that quotes `secret` in its message and its response. */
function quoting(code: number, ...errorLabels: string[]): MongoServerError {
  return new MongoServerError({
    message: `failed on "${secret}"`,
    code,
    errorLabels,
    errInfo: { value: secret },
  });
}

/** Checks the store's error, and that the driver's error had the secret to lose. */
function expectClean(
  error: unknown,
  original: unknown,
  call: string,
  driverError: string,
  code?: number,
) {
  expect(everything(original)).toContain(secret);
  expect(everything(error)).not.toContain(secret);
  expect(error).toBeInstanceOf(Error);
  expect(error).not.toHaveProperty('cause');
  expect(error).not.toHaveProperty('errorResponse');
  expect(error).toMatchObject({
    name: 'MongoStoreCallError',
    message: `MongoStore: ${call} failed with ${driverError}${code === undefined ? '' : ` (${code})`}. The driver's message is left out, because it can quote stored or queried values.`,
    driverError,
    code,
  });
  const { stack } = error as Error;
  expect(stack).toMatch(/^MongoStoreCallError: MongoStore: /);
}

describe('a failed call', () => {
  it('names the index when ensure() meets duplicates', async () => {
    const users = db.collection('users');
    await users.insertMany([{ email: secret }, { email: secret }]);

    expectClean(
      await thrownBy(() =>
        store.ensure('users', [
          { fields: { email: 1, createdAt: -1 }, unique: true },
        ]),
      ),
      await thrownBy(() =>
        users.createIndex({ email: 1, createdAt: -1 }, { unique: true }),
      ),
      'createIndexes users (email, createdAt)',
      'MongoServerError',
      11000,
    );
  });

  it('drops a stored value from the message', async () => {
    const users = db.collection<{ _id: string; profile: string }>('users');
    await users.insertOne({ _id: 'u1', profile: secret });

    expectClean(
      await thrownBy(() => store.update('users', 'u1', { 'profile.x': 1 })),
      await thrownBy(() =>
        users.findOneAndUpdate({ _id: 'u1' }, { $set: { 'profile.x': 1 } }),
      ),
      'findAndModify users',
      'MongoServerError',
      28,
    );
  });

  it('drops a value that is only in errorResponse', async () => {
    await db.createCollection('users', {
      validator: { email: { $not: { $eq: secret } } },
    });

    const original = await thrownBy(() =>
      db.collection('users').insertOne({ email: secret }),
    );
    expect(String(original)).not.toContain(secret);
    expectClean(
      await thrownBy(() => store.insert('users', { id: 'u1', email: secret })),
      original,
      'insert users',
      'MongoServerError',
      121,
    );
  });

  it('says what 171 means, and drops the arrays’ values', async () => {
    await store.ensure('users', [{ fields: { a: 1, b: 1 } }]);
    const error = await thrownBy(() =>
      store.insert('users', { id: 'u1', a: [secret], b: [secret] }),
    );
    expect(error).toMatchObject({
      name: 'MongoStoreCallError',
      message: expect.stringContaining(
        'insert users failed with MongoServerError (171, cannot index parallel arrays). ',
      ),
      code: 171,
    });
    expect(everything(error)).not.toContain(secret);
  });

  it('drops a counter’s tenant', async () => {
    await db.createCollection('_sequences', { validator: { never: true } });
    expectClean(
      await thrownBy(() => store.next('tickets.number', secret)),
      await thrownBy(() =>
        db
          .collection<{ _id: string }>('_sequences')
          .findOneAndUpdate(
            { _id: secret },
            { $inc: { value: 1 } },
            { upsert: true },
          ),
      ),
      'findAndModify _sequences',
      'MongoServerError',
      121,
    );
  });

  it('drops a BSON error’s message, which quotes a key', async () => {
    const doc = { [`${secret}\0`]: 1 };
    expectClean(
      await thrownBy(() => store.insert('users', { id: 'u1', ...doc })),
      await thrownBy(() => db.collection('users').insertOne({ ...doc })),
      'insert users',
      'BSONError',
    );
  });

  it('drops a name and a code that a document’s own error has', async () => {
    const thrown = Object.assign(new Error(secret), {
      name: `N-${secret}`,
      code: `C-${secret}`,
    });
    const value = {
      toBSON() {
        throw thrown;
      },
    };
    const error = await thrownBy(() =>
      store.insert('users', { id: 'u1', value }),
    );
    expect(error).toMatchObject({ driverError: 'Error', code: undefined });
    expect(everything(error)).not.toContain(secret);
  });

  it.each([
    [quoting('C' as never), 'MongoServerError', undefined],
    [Object.assign(new Error(secret), { code: 8000 }), 'Error', undefined],
    [new TypeError(secret), 'TypeError', undefined],
    [new RangeError(secret), 'RangeError', undefined],
  ])(
    'keeps only a known name and a driver’s number code: %#',
    async (thrown, driverError, code) => {
      vi.spyOn(Collection.prototype, 'insertOne').mockRejectedValue(thrown);
      const error = await thrownBy(() => store.insert('users', { id: 'u1' }));
      expect(error).toMatchObject({ driverError, code });
      expect(everything(error)).not.toContain(secret);
    },
  );

  it('gives a caller no way to the driver’s error', async () => {
    vi.spyOn(Collection.prototype, 'insertOne').mockRejectedValue(
      new MongoServerError({ message: secret }),
    );
    const error = await thrownBy(() => store.insert('users', { id: 'u1' }));
    const type = (error as Error).constructor;
    expect(Reflect.ownKeys(type).sort()).toEqual([
      'length',
      'name',
      'prototype',
    ]);
    expect(Reflect.ownKeys(type.prototype).sort()).toEqual([
      'constructor',
      'name',
    ]);
  });

  // No server error that quotes an update's guard is easy to cause, so the
  // driver's method is replaced here.
  it('drops an update’s guard, and keeps the labels', async () => {
    const original = quoting(291, 'RetryableWriteError');
    vi.spyOn(Collection.prototype, 'findOneAndUpdate').mockRejectedValueOnce(
      original,
    );
    const error = await thrownBy(() =>
      store.update('users', 'u1', { name: 'n' }, { hash: { eq: secret } }),
    );
    expectClean(
      error,
      original,
      'findAndModify users',
      'MongoServerError',
      291,
    );
    expect(error).toMatchObject({ errorLabels: ['RetryableWriteError'] });
  });

  it('cleans each other call', async () => {
    const original = quoting(291);
    const query = { collection: 'users', sort: [], optional: [], limit: 1 };
    const aggregate = { toArray: () => Promise.reject(original) };
    const calls: [string, () => Promise<unknown>][] = [
      ['find users', () => store.get('users', 'u1')],
      ['findAndModify users', () => store.update('users', 'u1', {})],
      ['aggregate users', () => store.count('users', { a: { eq: secret } })],
      ['findAndModify users', () => store.remove('users', 'u1')],
      [
        'aggregate users',
        () => store.countBy({ collection: 'users', field: 'a', limit: 1 }),
      ],
      ['find users', () => store.getMany('users', ['u1'])],
      ['find users', () => store.find(query)],
    ];
    const proto = Collection.prototype;
    vi.spyOn(proto, 'findOne').mockRejectedValue(original);
    vi.spyOn(proto, 'countDocuments').mockRejectedValue(original);
    vi.spyOn(proto, 'findOneAndDelete').mockRejectedValue(original);
    vi.spyOn(proto, 'aggregate').mockReturnValue(aggregate as never);
    vi.spyOn(proto, 'find').mockImplementation(() => {
      throw original;
    });
    for (const [call, run] of calls) {
      expectClean(await thrownBy(run), original, call, 'MongoServerError', 291);
    }
  });

  it('cleans a timeout', async () => {
    const link = await proxy(dbs.url);
    const timed = new MongoStore({
      url: link.url,
      database,
      // A retry would wait for a new connection, which is stalled too.
      client: { socketTimeoutMS: 1000, retryWrites: false },
    });
    try {
      // Not through `timed`: creating a collection can take a while.
      await store.insert('users', { id: 'u1', name: 'n' });
      await timed.start();
      link.stall(true);
      const error = await thrownBy(() =>
        timed.update('users', 'u1', { name: secret }),
      );
      expect(error).toMatchObject({
        name: 'MongoStoreCallError',
        driverError: 'MongoNetworkTimeoutError',
      });
      expect(error).not.toHaveProperty('cause');
      expect(everything(error)).not.toContain(secret);
    } finally {
      link.stall(false);
      await timed.stop();
      await link.close();
    }
  });

  it('leaves Lattice’s own errors as they are', async () => {
    await store.insert('users', { id: 'u1' });
    const conflict = await thrownBy(() => store.insert('users', { id: 'u1' }));
    expect(LatticeError.is(conflict) && conflict.code).toBe('CONFLICT');

    expect(
      await thrownBy(() =>
        store.count('users', { name: { like: 'x' } } as never),
      ),
    ).toMatchObject({
      name: 'Error',
      message: 'MongoStore: unknown operator "like"',
    });

    const query = { collection: 'users', optional: [], limit: 1 };
    const cursor = await thrownBy(() =>
      store.find({ ...query, sort: ['id'], after: 'bad' }),
    );
    expect(LatticeError.is(cursor) && cursor.code).toBe('VALIDATION');
  });
});

describe('a failed transaction', () => {
  const Users = collection('users', { schema: z.object({ name: z.string() }) });
  const AppUseCase = family({
    actor: z.object({ userId: z.string() }),
    actorId: (actor) => actor.userId,
  });
  const build = () =>
    framework({ family: AppUseCase })
      .collection(Users, { access: { read: () => true } })
      .build({ store, events: { publish: async (_event: object) => {} } });

  /** Runs `work` while another write changes its document, the first time only. */
  function conflicting(catches: boolean) {
    const { repos, transaction } = build();
    const seen: unknown[] = [];
    let attempts = 0;
    const run = async () => {
      const { id } = await repos.users.insert({ name: 'old' }, unscoped);
      await transaction(async ({ repos: { users } }) => {
        attempts += 1;
        // Starts the transaction's snapshot.
        await users.get(id, unscoped);
        if (attempts === 1) {
          await repos.users.update(id, { name: 'other' }, unscoped);
        }
        try {
          await users.update(id, { name: 'new' }, unscoped);
        } catch (error) {
          seen.push(error);
          if (!catches) throw error;
        }
      });
      return (await repos.users.get(id, unscoped))?.name;
    };
    return { run, seen, attempts: () => attempts };
  }

  it.each([
    ['throws', false],
    ['catches', true],
  ])('runs again after a write conflict that work %s', async (_, catches) => {
    const { run, seen, attempts } = conflicting(catches);
    expect(await run()).toBe('new');
    expect(attempts()).toBe(2);
    expect(seen).toMatchObject([
      {
        name: 'MongoStoreCallError',
        driverError: 'MongoServerError',
        code: 112,
        errorLabels: ['TransientTransactionError'],
      },
    ]);
  });

  it('gives the caller the error work got, when the driver does not retry', async () => {
    await store.insert('users', { id: 'u1', profile: secret });
    let inside: unknown;
    const error = await thrownBy(() =>
      store.transaction(async (inner) => {
        try {
          await inner.update('users', 'u1', { 'profile.x': 1 });
        } catch (caught) {
          inside = caught;
          throw caught;
        }
      }),
    );
    expect(error).toBe(inside);
    expect(error).toMatchObject({ name: 'MongoStoreCallError', code: 28 });
    expect(everything(error)).not.toContain(secret);
  });

  it('leaves an app’s error as it is, the driver’s class too', async () => {
    // From a client of the app's own, for example.
    for (const own of [new Error('the app’s'), quoting(8000)]) {
      const error = await thrownBy(() =>
        store.transaction(async () => {
          throw own;
        }),
      );
      expect(error).toBe(own);
    }
  });

  it('leaves what is made from the store’s error as it is, and NaN and null', async () => {
    vi.spyOn(Collection.prototype, 'insertOne').mockRejectedValue(
      new MongoServerError({ message: secret }),
    );
    const error = await thrownBy(() => store.insert('users', { id: 'u1' }));
    for (const thrown of [
      Object.create(error as Error),
      new Proxy(error as Error, {}),
      Number.NaN,
      null,
    ]) {
      expect(
        await thrownBy(() =>
          store.transaction(async () => {
            throw thrown;
          }),
        ),
      ).toBe(thrown);
    }
  });

  it('cleans an error from the commit', async () => {
    const unsatisfiable = new MongoStore({
      url: dbs.url,
      database,
      client: { writeConcern: { w: 5 } },
    });
    await unsatisfiable.start();
    try {
      const error = await thrownBy(() =>
        unsatisfiable.transaction((inner) =>
          inner.insert('users', { id: 'u1', name: secret }),
        ),
      );
      expect(error).toMatchObject({
        name: 'MongoStoreCallError',
        message: expect.stringMatching(
          /^MongoStore: transaction failed with Mongo\w+Error \(100\)\./,
        ),
        code: 100,
      });
      expect(everything(error)).not.toContain(secret);
    } finally {
      await unsatisfiable.stop();
    }
  });

  it('cleans a commit error after an earlier attempt’s, and a timeout’s cause', async () => {
    const failed = quoting(251, 'TransientTransactionError');
    const commit = vi.spyOn(ClientSession.prototype, 'commitTransaction');
    for (const original of [
      quoting(8000),
      new MongoOperationTimeoutError('Timed out', { cause: quoting(50) }),
    ]) {
      commit.mockRejectedValueOnce(original);
      let attempts = 0;
      const error = await thrownBy(() =>
        store.transaction(async () => {
          attempts += 1;
          if (attempts === 1) throw failed;
        }),
      );
      expect(attempts).toBe(2);
      expectClean(
        error,
        original,
        'transaction',
        original.name,
        original instanceof MongoServerError ? 8000 : undefined,
      );
    }
  });
});
