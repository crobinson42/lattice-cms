import { NoopLogger } from '@hexok/logger';
import {
  type CollectionStore,
  type CreateInput,
  collection,
  type Doc,
  family,
  framework,
  MemoryStore,
  outbox,
  ref,
  type Transaction,
  unscoped,
} from '@latticecms/core';
import { type OutboxRow, outboxCollection } from '@latticecms/core/store';
import { Event, EventCatalog, type UseCase } from 'hexok';
import { MongoClient } from 'mongodb';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { MongoStore } from './index.js';
import { databases } from './test/databases.js';

const dbs = databases();
const client = new MongoClient(dbs.url);
afterAll(async () => {
  await client.close();
  await dbs.close();
});

const AppUseCase = family({
  actor: z.object({ userId: z.string() }),
  actorId: (actor) => actor.userId,
});
const all = {
  read: () => true,
  create: () => true,
  update: () => true,
  delete: () => true,
};

const Companies = collection('companies', {
  schema: z.object({ name: z.string() }),
});
const Projects = collection('projects', {
  schema: z.object({ companyId: ref('companies', { onDelete: 'cascade' }) }),
});
class NotedEvent extends Event(
  'noted',
  z.object({ attempt: z.number(), extra: z.unknown() }),
) {}
class DomainEvents extends EventCatalog('domain-events', {
  companiesCreated: Companies.events.created,
  companiesUpdated: Companies.events.updated,
  companiesDeleted: Companies.events.deleted,
  projectsCreated: Projects.events.created,
  projectsUpdated: Projects.events.updated,
  projectsDeleted: Projects.events.deleted,
  noted: NotedEvent,
}) {}

type Create = (
  ctx: UseCase.Ctx<typeof AppUseCase>,
  input: CreateInput<typeof Companies>,
) => Promise<Doc<typeof Companies>>;

/** Creates a company twice, and forgets to await the second. */
class CreateTwo extends AppUseCase('companies.create', {
  collection: Companies,
}) {
  constructor(
    private readonly deps: {
      transaction: Transaction<
        Record<never, never>,
        { companies: { create: Create } }
      >;
    },
  ) {
    super();
  }

  async execute(...[ctx, input]: Parameters<Create>): ReturnType<Create> {
    return this.deps.transaction(async ({ generated }) => {
      const company = await generated.companies.create(ctx, input);
      generated.companies.create(ctx, { name: 'late' }).catch(() => {});
      await new Promise((resolve) => setTimeout(resolve, 100));
      return company;
    });
  }
}

/** Its transactions insert "late" at once, and answer 300 ms later. */
class LateStore extends MongoStore {
  override async transaction<T>(
    work: (store: CollectionStore) => Promise<T>,
  ): Promise<T> {
    return super.transaction((tx) => {
      const insert = tx.insert.bind(tx);
      tx.insert = async (collection, doc) => {
        await insert(collection, doc);
        if (doc.name === 'late') {
          await new Promise((resolve) => setTimeout(resolve, 300));
        }
      };
      return work(tx);
    });
  }
}

let database: string;
let store: MongoStore;

beforeEach(async () => {
  database = dbs.fresh();
  store = new MongoStore({ url: dbs.url, database });
  await store.start();
});

afterEach(async () => {
  await store.stop();
  await dbs.drop(database);
});

async function setup() {
  const built = framework({ family: AppUseCase })
    .collection(Companies, { access: all })
    .collection(Projects, { access: all })
    .build({ store, events: outbox(DomainEvents) });
  await built.ensure();
  const ctx = () =>
    built.context({ actor: { userId: 'u1' }, logger: new NoopLogger() });
  return { ...built, ctx };
}

function rows() {
  return client
    .db(database)
    .collection<OutboxRow>(outboxCollection)
    .find()
    .sort({ createdAt: 1, position: 1 })
    .toArray();
}

async function tokens() {
  return (await rows()).map((row) => row.token);
}

describe('an outbox on MongoStore', () => {
  it('commits generated writes with their rows', async () => {
    const { useCases, repos, ctx } = await setup();
    const company = await useCases.companies.create.execute(ctx(), {
      name: 'Acme',
    });
    await repos.projects.insert({ companyId: company.id }, unscoped);
    expect(await tokens()).toEqual(['companies.created']);

    await useCases.companies.delete.execute(ctx(), { id: company.id });

    expect(await repos.projects.count({}, unscoped)).toBe(0);
    expect(await tokens()).toEqual([
      'companies.created',
      'projects.deleted',
      'companies.deleted',
    ]);
  });

  it('rolls a generated write back when its row cannot be stored', async () => {
    const { useCases, repos, ctx } = await setup();
    // The server refuses each row, after the write it belongs to.
    await client.db(database).command({
      collMod: outboxCollection,
      validator: { never: true },
    });

    await expect(
      useCases.companies.create.execute(ctx(), { name: 'Acme' }),
    ).rejects.toThrow();

    expect(await repos.companies.count({}, unscoped)).toBe(0);
    expect(await rows()).toEqual([]);
  });

  it('rolls back a transaction’s write and rows together', async () => {
    const { repos, transaction } = await setup();
    await expect(
      transaction(async ({ repos: { companies }, events }) => {
        await companies.insert({ name: 'Acme' }, unscoped);
        await events.publish(new NotedEvent({ attempt: 1, extra: null }));
        throw new Error('refused');
      }),
    ).rejects.toThrow('refused');
    expect(await repos.companies.count({}, unscoped)).toBe(0);
    expect(await rows()).toEqual([]);
  });

  it('stores only the committed attempt’s events when the driver retries', async () => {
    const { repos, transaction } = await setup();
    const { id } = await repos.companies.insert({ name: 'a' }, unscoped);
    let attempt = 0;

    await transaction(async ({ repos: { companies }, events }) => {
      attempt += 1;
      // The first attempt reads, then loses the document to another write.
      await companies.get(id, unscoped);
      if (attempt === 1) {
        await repos.companies.update(id, { name: 'other' }, unscoped);
      }
      await events.publish(new NotedEvent({ attempt, extra: null }));
      await companies.update(id, { name: 'mine' }, unscoped);
    });

    expect(attempt).toBe(2);
    expect((await repos.companies.get(id, unscoped))?.name).toBe('mine');
    expect((await rows()).map((row) => JSON.parse(row.payload))).toEqual([
      { attempt: 2, extra: null },
    ]);
  });

  it('rolls back when work ends while a generated write is still running', async () => {
    await store.stop();
    store = new LateStore({ url: dbs.url, database });
    await store.start();
    const built = framework({ family: AppUseCase })
      .collection(Companies, {
        access: all,
        overrides: { create: CreateTwo },
      })
      .build({
        store,
        events: outbox(DomainEvents),
        overrides: ({ transaction }) => ({
          companies: { create: new CreateTwo({ transaction }) },
        }),
      });
    await built.ensure();
    const ctx = built.context({
      actor: { userId: 'u1' },
      logger: new NoopLogger(),
    });

    const outcome = await built.useCases.companies.create
      .execute(ctx, { name: 'a' })
      .then(() => 'committed', String);

    // The server had both inserts when the work ended.
    expect({
      outcome,
      companies: await built.repos.companies.count({}, unscoped),
      events: await tokens(),
    }).toEqual({
      outcome: expect.stringContaining('a call outlived its transaction'),
      companies: 0,
      events: [],
    });
  });

  it('stores one row for each of many updates of one document', async () => {
    const { useCases, repos, ctx } = await setup();
    const { id } = await repos.companies.insert({ name: 'a' }, unscoped);
    const names = ['b', 'c', 'd', 'e', 'f'];

    await Promise.all(
      names.map((name) =>
        useCases.companies.update.execute(ctx(), { id, name }),
      ),
    );

    const stored = (await rows()).map(
      (row) => JSON.parse(row.payload).doc.name,
    );
    expect(stored.sort()).toEqual(names);
  });

  it('keeps the payload a queue would carry, with a nested undefined left out', async () => {
    const { transaction } = await setup();
    const payload = { attempt: 1, extra: { a: undefined, b: [1, 'two'] } };
    await transaction(({ events }) => events.publish(new NotedEvent(payload)));
    expect((await rows())[0]?.payload).toBe(JSON.stringify(payload));
    expect((await rows())[0]?.payload).not.toContain('null');
  });

  it('has the index a relay reads by', async () => {
    await setup();
    const indexes = await client
      .db(database)
      .collection(outboxCollection)
      .indexes();
    expect(indexes.map((index) => index.key)).toContainEqual({
      retryAt: 1,
      createdAt: 1,
      position: 1,
    });
    // A MemoryStore takes the same call.
    await framework({ family: AppUseCase })
      .collection(Companies, { access: all })
      .build({ store: new MemoryStore(), events: outbox(DomainEvents) })
      .ensure();
  });
});
