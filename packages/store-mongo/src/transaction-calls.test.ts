import { NoopLogger } from '@hexok/logger';
import {
  collection,
  family,
  framework,
  many,
  type Transaction,
  unscoped,
} from '@latticecms/core';
import type { CollectionStore } from '@latticecms/core/store';
import type { UseCase } from 'hexok';
import { Decimal128, MongoError } from 'mongodb';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { MongoStore } from './index.js';
import { connectionOf } from './mongo-store.js';
import { databases } from './test/databases.js';

const dbs = databases();
afterAll(() => dbs.close());

let database: string;
let store: MongoStore;

beforeEach(async () => {
  database = dbs.fresh();
  store = new MongoStore({
    url: dbs.url,
    database,
    client: { monitorCommands: true },
  });
  await store.start();
  // Opens connections. A call that waits for a new one could hide an overlap.
  await Promise.all(Array.from({ length: 10 }, () => store.count('notes')));
});

afterEach(async () => {
  await store.stop();
  await dbs.drop(database);
});

/**
 * The commands sent in a transaction, and the most that ran at once: the
 * driver does not support more than one.
 */
function watched() {
  const { client } = connectionOf(store);
  const running = new Set<number>();
  const seen = { commands: [] as string[], most: 0 };
  client.on('commandStarted', ({ requestId, commandName, command }) => {
    if (command.txnNumber === undefined || command.autocommit !== false) return;
    running.add(requestId);
    seen.commands.push(commandName);
    seen.most = Math.max(seen.most, running.size);
  });
  client.on('commandSucceeded', ({ requestId }) => running.delete(requestId));
  client.on('commandFailed', ({ requestId }) => running.delete(requestId));
  return seen;
}

const note = (id: string) => ({
  id,
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
});

const ids = async (of: CollectionStore) =>
  (
    await of.find({
      collection: 'notes',
      sort: ['id'],
      optional: [],
      limit: 50,
    })
  ).docs.map(({ id }) => id);

const titled = (title: string) => ({ title: { eq: title } });

/** Each operation with arguments, which change as soon as it is called. */
const changed: [
  name: string,
  call: (tx: CollectionStore) => Promise<unknown>,
  result: unknown,
][] = [
  [
    'find',
    async (tx) => {
      const where = titled('a');
      const query = {
        collection: 'notes',
        where,
        sort: ['id'],
        optional: [],
        limit: 5,
      };
      const made = tx.find(query);
      where.title.eq = 'none';
      Object.assign(query, { collection: 'others', limit: 0 });
      return made;
    },
    { docs: [{ ...note('a'), title: 'a' }], next: null },
  ],
  [
    'find, its sort and optional',
    async (tx) => {
      await tx.insert('notes', note('untitled'));
      const sort = ['title'];
      const optional = ['title'];
      const made = tx.find({ collection: 'notes', sort, optional, limit: 5 });
      sort[0] = '-title';
      optional.pop();
      return (await made).docs.map(({ id }) => id);
    },
    // An optional field's missing values sort last.
    ['a', 'b', 'untitled'],
  ],
  [
    'count',
    (tx) => {
      const where = titled('a');
      const made = tx.count('notes', where);
      where.title.eq = 'none';
      return made;
    },
    1,
  ],
  [
    'countBy',
    (tx) => {
      const where = titled('a');
      const query = { collection: 'notes', field: 'title', where, limit: 5 };
      const made = tx.countBy(query);
      where.title.eq = 'none';
      Object.assign(query, { collection: 'others', field: 'id', limit: 0 });
      return made;
    },
    { groups: [{ key: 'a', count: 1 }], more: false },
  ],
  [
    'get',
    (tx) => {
      const where = titled('a');
      const made = tx.get('notes', 'a', where);
      where.title.eq = 'none';
      return made;
    },
    { ...note('a'), title: 'a' },
  ],
  [
    'getMany',
    (tx) => {
      const wanted = ['a'];
      const where = titled('a');
      const made = tx.getMany('notes', wanted, where);
      wanted[0] = 'b';
      where.title.eq = 'b';
      return made;
    },
    [{ ...note('a'), title: 'a' }],
  ],
  [
    'insert',
    async (tx) => {
      const doc = { ...note('c'), title: 'c' };
      const made = tx.insert('notes', doc);
      Object.assign(doc, { id: 'changed', title: 'changed' });
      await made;
      return tx.get('notes', 'c');
    },
    { ...note('c'), title: 'c' },
  ],
  [
    'update',
    (tx) => {
      const patch = { title: 'new' };
      const where = titled('a');
      const made = tx.update('notes', 'a', patch, where);
      patch.title = 'changed';
      where.title.eq = 'none';
      return made;
    },
    { ...note('a'), title: 'new' },
  ],
  [
    'update, an in list',
    (tx) => {
      const titles = ['none'];
      const where = { title: { in: titles } };
      const made = tx.update('notes', 'a', { title: 'new' }, where);
      titles.push('a');
      return made;
    },
    null,
  ],
  [
    'count, a nin list',
    (tx) => {
      const titles = ['a'];
      const made = tx.count('notes', { title: { nin: titles } });
      titles.push('b');
      return made;
    },
    1,
  ],
  [
    'update, an empty patch',
    (tx) => {
      const where = titled('a');
      const made = tx.update('notes', 'a', {}, where);
      where.title.eq = 'none';
      return made;
    },
    { ...note('a'), title: 'a' },
  ],
  [
    'remove',
    (tx) => {
      const where = titled('a');
      const made = tx.remove('notes', 'a', where);
      where.title.eq = 'none';
      return made;
    },
    { ...note('a'), title: 'a' },
  ],
];

describe('calls made together in a transaction', () => {
  it('run one at a time, in order, from the first one', async () => {
    await store.insert('notes', note('a'));
    const seen = watched();

    const read = await store.transaction((tx) =>
      Promise.all([
        tx.get('notes', 'a'),
        tx.insert('notes', note('b')),
        tx.count('notes'),
        tx.update('notes', 'b', { title: 'changed' }),
        tx.remove('notes', 'a'),
        tx.next('notes.number'),
        ids(tx),
      ]),
    );

    expect(read).toEqual([
      note('a'),
      undefined,
      2,
      { ...note('b'), title: 'changed' },
      note('a'),
      1,
      ['b'],
    ]);
    expect(seen).toEqual({
      commands: [
        'find',
        'insert',
        'aggregate',
        'findAndModify',
        'findAndModify',
        'findAndModify',
        'find',
        'commitTransaction',
      ],
      most: 1,
    });
  });

  it('go on after one fails, and the first failure is the caller’s', async () => {
    await store.insert('notes', note('a'));
    const seen = watched();

    const error = await store
      .transaction((tx) =>
        Promise.all([
          tx.insert('notes', note('a')),
          tx.insert('notes', note('b')),
        ]),
      )
      .catch((caught: unknown) => caught);

    expect(error).toMatchObject({ code: 'CONFLICT' });
    // MongoDB refuses the second insert, so it was sent.
    expect(seen).toEqual({
      commands: ['insert', 'insert', 'abortTransaction'],
      most: 1,
    });
    expect(await ids(store)).toEqual(['a']);
  });

  it('finish before the commit when nothing awaits them', async () => {
    const seen = watched();
    const late: Promise<unknown>[] = [];

    await store.transaction(async (tx) => {
      const made = ['x', 'y', 'z'].map((id) => tx.insert('notes', note(id)));
      // Runs after `work` has returned, while its calls still run.
      late.push(
        Promise.all(made.slice(0, 1))
          .then(() => tx.insert('notes', note('late')))
          .catch((error: unknown) => error),
      );
    });

    expect(await Promise.all(late)).toMatchObject([
      {
        message:
          'MongoStore: this transaction has ended. Await every call inside it.',
      },
    ]);
    expect(seen).toEqual({
      commands: ['insert', 'insert', 'insert', 'commitTransaction'],
      most: 1,
    });
    expect(await ids(store)).toEqual(['x', 'y', 'z']);
  });

  it.each(changed)(
    'use their own arguments: %s',
    async (_name, call, result) => {
      await store.insert('notes', { ...note('a'), title: 'a' });
      await store.insert('notes', { ...note('b'), title: 'b' });

      expect(await store.transaction(call)).toEqual(result);
    },
  );

  it('name the document they were made with in a conflict', async () => {
    await store.insert('notes', note('a'));

    const error = await store
      .transaction((tx) => {
        const doc = note('a');
        const made = tx.insert('notes', doc);
        doc.id = 'changed';
        return made;
      })
      .catch((caught: unknown) => caught);

    expect(error).toMatchObject({ code: 'CONFLICT', data: { id: 'a' } });
  });

  it('leave the values in their arguments to the driver', async () => {
    const price = Decimal128.fromString('1.10');
    const hidden = Object.defineProperty({ a: 1 }, 'toBSON', {
      value: () => ({ via: 1 }),
    });
    const cycle: Record<string, unknown> = {};
    cycle.self = cycle;

    await store.transaction((tx) =>
      tx.insert('notes', { ...note('a'), price, hidden }),
    );
    const error = await store
      .transaction((tx) => tx.insert('notes', { ...note('b'), cycle }))
      .catch((caught: unknown) => caught);

    expect(await store.get('notes', 'a')).toEqual({
      ...note('a'),
      price,
      hidden: { via: 1 },
    });
    expect(error).toMatchObject({ driverError: 'BSONError' });
  });

  it('are refused without values when an argument cannot be read', async () => {
    const doc = {
      ...note('a'),
      get title() {
        throw new Error('hunter2');
      },
    };
    const query = {
      collection: 'notes',
      sort: ['id'],
      optional: [],
      get limit(): number {
        throw new Error('hunter2');
      },
    };

    for (const call of [
      (tx: CollectionStore) => tx.insert('notes', doc),
      (tx: CollectionStore) => tx.find(query),
    ]) {
      const error = await store
        .transaction<unknown>(call)
        .catch((caught: unknown) => caught);

      expect(error).toMatchObject({
        name: 'MongoStoreCallError',
        driverError: 'Error',
      });
      expect(String(error)).not.toContain('hunter2');
    }
  });

  it('keep their turn when one cannot be prepared', async () => {
    const seen = watched();
    const unreadable = {
      ...note('b'),
      get title() {
        throw new Error('hunter2');
      },
    };

    const settled: string[] = [];

    await store.transaction((tx) =>
      Promise.all(
        [note('a'), unreadable, note('c')].map((doc) =>
          tx.insert('notes', doc).then(
            () => settled.push(`${doc.id} inserted`),
            () => settled.push(`${doc.id} refused`),
          ),
        ),
      ),
    );

    expect(settled).toEqual(['a inserted', 'b refused', 'c inserted']);
    expect(seen.commands).toEqual(['insert', 'insert', 'commitTransaction']);
    expect(await ids(store)).toEqual(['a', 'c']);
  });

  it('do not include ensure, which would wait for the transaction', async () => {
    const made: Promise<void>[] = [];
    let attempts = 0;

    await store.transaction(async (tx) => {
      attempts += 1;
      await tx.insert('notes', note('a'));
      made.push(tx.ensure('notes', [{ fields: { title: 1 } }]));
    });
    await Promise.all(made);

    expect(attempts).toBe(1);
    const indexes = await connectionOf(store).db.collection('notes').indexes();
    expect(indexes.map(({ name }) => name)).toEqual(['_id_', 'title_1']);
  });

  it('never run in the next attempt when theirs fails', async () => {
    let attempts = 0;
    const seen = watched();

    await store.transaction(async (tx) => {
      attempts += 1;
      if (attempts === 1) {
        // Three calls nothing waits for, and a failure the driver retries.
        void Promise.allSettled(
          ['x', 'y', 'z'].map((id) => tx.insert('notes', note(id))),
        );
        const error = new MongoError('again');
        error.addErrorLabel('TransientTransactionError');
        throw error;
      }
      await tx.insert('notes', note('kept'));
    });

    expect(attempts).toBe(2);
    expect(seen.most).toBe(1);
    expect(await ids(store)).toEqual(['kept']);
  });

  it('are refused when made after their attempt, while the next one runs', async () => {
    const attempts: CollectionStore[] = [];
    const late: unknown[] = [];
    let ran = false;

    await store.transaction(async (tx) => {
      const [first] = attempts;
      attempts.push(tx);
      if (first === undefined) {
        const error = new MongoError('again');
        error.addErrorLabel('TransientTransactionError');
        throw error;
      }
      await tx.insert('notes', note('kept'));
      const nested = async () => {
        ran = true;
      };
      for (const call of [
        () => first.insert('notes', note('late')),
        // It cannot be prepared, and still hears that the transaction ended.
        () => first.count('notes', JSON.parse('{"title":{"nope":1}}')),
        () => first.transaction(nested),
      ]) {
        late.push(await call().catch((error: unknown) => error));
      }
    });

    const message =
      'MongoStore: this transaction has ended. Await every call inside it.';
    expect(late).toMatchObject([{ message }, { message }, { message }]);
    expect(ran).toBe(false);
    expect(await ids(store)).toEqual(['kept']);
  });
});

const AppUseCase = family({
  actor: z.object({ userId: z.string() }),
  actorId: (actor) => actor.userId,
});

const Tags = collection('tags', { schema: z.object({ name: z.string() }) });
const Posts = collection('posts', {
  schema: z.object({ title: z.string() }),
  relations: { tags: many('tags', { through: 'post_tags' }) },
});
type List = typeof Posts.relations.tags.list;

/** Populates both of a link's refs in one transaction. */
class ListTags extends AppUseCase('posts.tags.list', { collection: Posts }) {
  constructor(
    private readonly deps: {
      transaction: Transaction<
        Record<never, never>,
        {
          posts: {
            tags: {
              list: (
                ctx: UseCase.Ctx<typeof AppUseCase>,
                input: z.input<List['input']>,
              ) => Promise<z.output<List['output']>>;
            };
          };
        }
      >;
    },
  ) {
    super();
  }

  async execute(
    ctx: UseCase.Ctx<typeof AppUseCase>,
    { id }: z.output<List['input']>,
  ) {
    return this.deps.transaction(({ generated }) =>
      generated.posts.tags.list(ctx, { id, populate: ['postsId', 'tagsId'] }),
    );
  }
}

describe('a generated read in a transaction', () => {
  it('reads one populated collection at a time', async () => {
    const access = { read: () => true, update: () => true };
    const built = framework({ family: AppUseCase })
      .collection(Tags, { access })
      .collection(Posts, { access, overrides: { tags: { list: ListTags } } })
      .build({
        store,
        events: { publish: async (_event: object) => {} },
        overrides: ({ transaction }) => ({
          posts: { tags: { list: new ListTags({ transaction }) } },
        }),
      });
    const ctx = built.context({
      actor: { userId: 'u1' },
      logger: new NoopLogger(),
    });
    const tag = await built.repos.tags.insert({ name: 'news' }, unscoped);
    const post = await built.repos.posts.insert({ title: 'Hi' }, unscoped);
    await built.useCases.posts.tags.set.execute(ctx, {
      id: post.id,
      links: [{ tagsId: tag.id }],
    });
    const seen = watched();

    const { docs } = await built.useCases.posts.tags.list.execute(
      ctx,
      Posts.relations.tags.list.input.parse({ id: post.id }),
    );

    expect(docs).toMatchObject([
      { postsId: { title: 'Hi' }, tagsId: { name: 'news' } },
    ]);
    expect(seen).toEqual({
      commands: ['find', 'find', 'find', 'find', 'commitTransaction'],
      most: 1,
    });
  });
});
