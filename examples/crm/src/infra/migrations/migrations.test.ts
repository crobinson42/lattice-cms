import { MemoryLogger, NoopLogger } from '@hexok/logger';
import { MongoStore, migrate } from '@latticecms/store-mongo';
import { MongoClient } from 'mongodb';
import {
  afterAll,
  afterEach,
  beforeEach,
  describe,
  expect,
  inject,
  it,
} from 'vitest';
import { createApp } from '../../servers/app.js';
import { MemoryDomainEventPublisher } from '../events/memory-domain-events.js';
import { migrations } from './index.js';

describe('the migrations', () => {
  const url = inject('mongoUrl');
  const client = new MongoClient(url);
  let database: string;
  let store: MongoStore;

  beforeEach(async () => {
    database = `crm_${crypto.randomUUID().replaceAll('-', '')}`;
    store = new MongoStore({ url, database });
    await store.start();
  });

  afterEach(async () => {
    await store.stop();
    await client.db(database).dropDatabase();
  });

  afterAll(() => client.close());

  it('backfill archived on old deals, so reads see them, and a second run changes nothing', async () => {
    // A deal written before `archived` existed.
    // Mongo's own document type: the stored shape, `_id` a string.
    type Stored = { _id: string } & Record<string, unknown>;
    await client.db(database).collection<Stored>('deals').insertOne({
      _id: 'old',
      title: 'Old',
      companyId: 'c1',
      amount: 1,
      stage: 'lead',
      organizationId: 'o1',
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:00:00.000Z',
    });
    const crm = createApp({ store, events: new MemoryDomainEventPublisher() });
    const ctx = () =>
      crm.context({
        actor: { userId: 'u1', organizationId: 'o1', role: 'manager' },
        logger: new NoopLogger(),
      });
    expect((await crm.useCases.deals.find.execute(ctx(), {})).docs).toEqual([]);

    const logger = new MemoryLogger();
    const first = await migrate(store, migrations, { logger });
    // The record is what keeps it from running twice; `up` is safe anyway.
    const migration = migrations[0];
    await migration?.up({
      db: client.db(database),
      signal: new AbortController().signal,
      logger,
    });

    expect(first.ran.map(({ name }) => name)).toEqual([
      'backfill-deal-archived',
      'backfill-membership-name',
      'number-deals',
    ]);
    expect(
      logger.records
        .filter((record) => record.message === 'deals backfilled')
        .map((record) => record.fields.modifiedCount),
    ).toEqual([1, 0]);
    expect((await migrate(store, migrations, { logger })).ran).toEqual([]);
    const { docs } = await crm.useCases.deals.find.execute(ctx(), {});
    expect(docs).toMatchObject([{ id: 'old', archived: false }]);
  });

  it('number each organization’s old deals, oldest first, and create goes on from there', async () => {
    type Stored = { _id: string } & Record<string, unknown>;
    const old = (_id: string, organizationId: string, day: number) => ({
      _id,
      title: _id,
      companyId: 'c1',
      amount: 1,
      stage: 'lead',
      archived: false,
      organizationId,
      createdAt: `2026-01-0${day}T00:00:00.000Z`,
      updatedAt: `2026-01-0${day}T00:00:00.000Z`,
    });
    await client
      .db(database)
      .collection<Stored>('deals')
      .insertMany([old('b', 'o1', 2), old('a', 'o1', 1), old('c', 'o2', 3)]);
    const crm = createApp({ store, events: new MemoryDomainEventPublisher() });

    const logger = new MemoryLogger();
    await migrate(store, migrations, { logger });
    // The record is what keeps it from running twice; `up` is safe anyway.
    await migrations[2]?.up({
      db: client.db(database),
      signal: new AbortController().signal,
      logger,
    });
    expect(
      logger.records
        .filter((record) => record.message === 'deals numbered')
        .map((record) => record.fields.numbered),
    ).toEqual([3, 0]);
    // Every deal has a number, so the unique index can be created.
    await crm.ensure();

    const ctx = (organizationId: string) =>
      crm.context({
        actor: { userId: 'u1', organizationId, role: 'manager' },
        logger: new NoopLogger(),
      });
    const numbers = async (organizationId: string) => {
      const { docs } = await crm.useCases.deals.find.execute(
        ctx(organizationId),
        { sort: ['number'] },
      );
      return docs.map(({ title, number }) => ({ title, number }));
    };
    for (const organizationId of ['o1', 'o2']) {
      await crm.useCases.deals.create.execute(ctx(organizationId), {
        title: 'new',
        companyId: 'c1',
        amount: 1,
      });
    }
    expect(await numbers('o1')).toEqual([
      { title: 'a', number: 1 },
      { title: 'b', number: 2 },
      { title: 'new', number: 3 },
    ]);
    expect(await numbers('o2')).toEqual([
      { title: 'c', number: 1 },
      { title: 'new', number: 2 },
    ]);
  });

  it('never change a deal’s number when two runs overlap', async () => {
    type Stored = { _id: string } & Record<string, unknown>;
    const deals = client.db(database).collection<Stored>('deals');
    const ids = Array.from({ length: 20 }, (_, index) => `d${index}`);
    await deals.insertMany(
      ids.map((_id) => ({
        _id,
        organizationId: 'o1',
        createdAt: '2026-01-01T00:00:00.000Z',
      })),
    );
    const logger = new MemoryLogger();
    const run = () =>
      migrations[2]?.up({
        db: client.db(database),
        signal: new AbortController().signal,
        logger,
      });
    await Promise.all([run(), run()]);

    // Each deal was numbered by one run, and no write replaced a number.
    const numbered = logger.records
      .filter((record) => record.message === 'deals numbered')
      .map((record) => Number(record.fields.numbered));
    expect(numbered).toHaveLength(2);
    expect(numbered.reduce((sum, count) => sum + count, 0)).toBe(ids.length);
    const stored = await deals.find().toArray();
    expect(new Set(stored.map(({ number }) => number)).size).toBe(ids.length);
  });

  it('backfill a name from the user id on old memberships, keep a given one, and a second run changes nothing', async () => {
    type Stored = { _id: string } & Record<string, unknown>;
    const stamps = {
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:00:00.000Z',
    };
    await client
      .db(database)
      .collection<Stored>('memberships')
      .insertMany([
        // Written before `name` existed.
        {
          _id: 'old',
          userId: 'ann',
          organizationId: 'o1',
          role: 'manager',
          ...stamps,
        },
        {
          _id: 'new',
          userId: 'ben',
          organizationId: 'o1',
          role: 'member',
          name: 'Ben',
          ...stamps,
        },
      ]);
    const crm = createApp({ store, events: new MemoryDomainEventPublisher() });

    const logger = new MemoryLogger();
    await migrate(store, migrations, { logger });
    // The record is what keeps it from running twice; `up` is safe anyway.
    await migrations[1]?.up({
      db: client.db(database),
      signal: new AbortController().signal,
      logger,
    });

    expect(
      logger.records
        .filter((record) => record.message === 'memberships backfilled')
        .map((record) => record.fields.modifiedCount),
    ).toEqual([1, 0]);
    const { docs } = await crm.useCases.memberships.find.execute(
      crm.context({
        actor: { userId: 'u1', organizationId: 'o1', role: 'member' },
        logger: new NoopLogger(),
      }),
      { sort: ['userId'] },
    );
    expect(docs.map(({ userId, name }) => ({ userId, name }))).toEqual([
      { userId: 'ann', name: 'ann' },
      { userId: 'ben', name: 'Ben' },
    ]);
  });
});
