import { NoopLogger } from '@hexok/logger';
import { collection, family, framework, unscoped } from '@latticecms/core';
import { type Filter, MongoClient } from 'mongodb';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { MongoStore } from './index.js';
import { connectionOf } from './mongo-store.js';
import { databases } from './test/databases.js';

const dbs = databases();
const raw = new MongoClient(dbs.url);
afterAll(async () => {
  await raw.close();
  await dbs.close();
});

const AppUseCase = family({
  actor: z.object({ userId: z.string() }),
  actorId: (actor) => actor.userId,
});

const Contacts = collection('contacts', {
  schema: z.object({
    name: z.string(),
    email: z.string().optional(),
    phone: z.string().nullable().optional(),
  }),
});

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
});

afterEach(async () => {
  await store.stop();
  await dbs.drop(database);
});

describe('update on MongoStore', () => {
  it('unsets a field a patch clears with null, and stores null in a nullable one', async () => {
    const { useCases, context } = framework({ family: AppUseCase })
      .collection(Contacts, {
        access: {
          read: () => true,
          create: () => true,
          update: () => true,
          delete: () => true,
        },
      })
      .build({ store, events: { async publish(_event: object) {} } });
    const ctx = context({
      actor: { userId: 'u' },
      logger: new NoopLogger(),
    });
    const ada = await useCases.contacts.create.execute(ctx, {
      name: 'Ada',
      email: 'ada@x.test',
      phone: '1',
    });

    await useCases.contacts.update.execute(ctx, {
      id: ada.id,
      email: null,
      phone: null,
    });

    const stored = await raw
      .db(database)
      .collection<{ _id: string }>('contacts')
      .findOne({ _id: ada.id });
    expect(stored).not.toHaveProperty('email');
    expect(stored).toMatchObject({ name: 'Ada', phone: null });
  });
});

describe('insert on MongoStore', () => {
  const doc = {
    id: 'c1',
    name: 'Ada',
    email: undefined,
    phone: null,
    // The driver would store an undefined inside a value as null.
    meta: { site: undefined },
    tags: ['a', undefined],
  };
  const row = {
    _id: 'c1',
    name: 'Ada',
    phone: null,
    meta: {},
    tags: ['a', null],
  };
  const stored = () =>
    raw.db(database).collection<{ _id: string }>('contacts').find().toArray();

  it('stores no key for a field set to undefined', async () => {
    await store.insert('contacts', doc);

    expect(await stored()).toStrictEqual([row]);
  });

  it('nor in a transaction', async () => {
    await store.transaction((tx) => tx.insert('contacts', doc));

    expect(await stored()).toStrictEqual([row]);
  });

  // The store's own insert: a repo leaves the key out before it.
  it('so the updated and deleted events of the row parse after JSON', async () => {
    const sent: unknown[] = [];
    const { useCases, context } = framework({ family: AppUseCase })
      .collection(Contacts, {
        access: { read: () => true, update: () => true, delete: () => true },
      })
      .build({
        store,
        events: {
          async publish(event: { readonly payload: unknown }) {
            sent.push(JSON.parse(JSON.stringify(event.payload)));
          },
        },
      });
    const ctx = context({ actor: { userId: 'u' }, logger: new NoopLogger() });
    const now = new Date().toISOString();
    const ada = { id: 'c1', name: 'Ada', createdAt: now, updatedAt: now };
    const bob = { ...ada, id: 'c2', name: 'Bob' };
    await store.insert('contacts', { ...ada, email: undefined });
    await store.insert('contacts', { ...bob, email: undefined });

    await useCases.contacts.update.execute(ctx, { id: 'c1', phone: '1' });
    await useCases.contacts.delete.execute(ctx, { id: 'c2' });

    const { updated, deleted } = Contacts.events;
    expect(updated.parse(sent[0]).payload.previous).toStrictEqual(ada);
    expect(deleted.parse(sent[1]).payload.doc).toStrictEqual(bob);
  });
});

// The changeset that fixed insert gives this filter to clear the nulls that
// older versions stored.
describe('the filter for a field stored as null', () => {
  const rows = [
    { _id: 'null', field: null, other: 1 },
    { _id: 'missing' },
    { _id: 'text', field: 'a' },
    { _id: 'array', field: ['a', null] },
  ];
  const ids = async (filter: Filter<{ _id: string; field?: unknown }>) => {
    const found = await raw
      .db(database)
      .collection<{ _id: string; field?: unknown }>('rows')
      .find(filter, { sort: { _id: 1 } })
      .toArray();
    return found.map(({ _id }) => _id);
  };

  beforeEach(async () => {
    await raw
      .db(database)
      .collection<{ _id: string }>('rows')
      .insertMany(rows.map((each) => ({ ...each })));
  });

  it('matches only a null, and $unset removes only that field', async () => {
    const onlyNull = { $expr: { $eq: [{ $type: '$field' }, 'null'] } };
    expect(await ids(onlyNull)).toEqual(['null']);

    const collection = raw.db(database).collection<{ _id: string }>('rows');
    await collection.updateMany(onlyNull, { $unset: { field: '' } });

    expect(
      await collection.find({}, { sort: { _id: 1 } }).toArray(),
    ).toStrictEqual([
      { _id: 'array', field: ['a', null] },
      { _id: 'missing' },
      { _id: 'null', other: 1 },
      { _id: 'text', field: 'a' },
    ]);
  });

  it('is not { field: null } or { $type: "null" }, which match an array with a null', async () => {
    expect(await ids({ field: null })).toEqual(['array', 'missing', 'null']);
    expect(await ids({ field: { $type: 'null' } })).toEqual(['array', 'null']);
  });
});

// Apps rely on the write itself, not only on its result: see Repo.update in
// docs/architecture.md. The store only reads for a patch with no fields.
describe('a repo update on MongoStore always sends its write', () => {
  it.each([
    ['a row', 'c1', undefined, 'c1'],
    ['no row with the id', 'nope', undefined, undefined],
    ['a row that fails if', 'c1', { name: { eq: 'Bob' } }, undefined],
  ] as const)(
    'with an empty patch, for %s',
    async (_name, id, condition, updated) => {
      const { repos } = framework({ family: AppUseCase })
        .collection(Contacts, { access: {} })
        .build({ store, events: { async publish(_event: object) {} } });
      await repos.contacts.insert({ name: 'Ada' }, unscoped, { id: 'c1' });
      const sent: unknown[] = [];
      connectionOf(store).client.on(
        'commandStarted',
        ({ commandName, command }) => {
          sent.push({ commandName, update: command.update });
        },
      );

      const result = await repos.contacts.update(
        id,
        {},
        unscoped,
        condition === undefined ? {} : { if: condition },
      );

      expect(result?.id).toBe(updated);
      expect(sent).toEqual([
        {
          commandName: 'findAndModify',
          update: { $set: { updatedAt: expect.any(String) } },
        },
      ]);
    },
  );
});
