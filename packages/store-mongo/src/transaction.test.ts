import { NoopLogger } from '@hexok/logger';
import {
  collection,
  type Doc,
  family,
  framework,
  type Repo,
  ref,
  type Transaction,
  tenancy,
  unscoped,
} from '@latticecms/core';
import type { UseCase } from 'hexok';
import { MongoError } from 'mongodb';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { MongoStore } from './index.js';
import { databases } from './test/databases.js';

const dbs = databases();
afterAll(() => dbs.close());

const AppUseCase = family({
  actor: z.object({ userId: z.string(), organizationId: z.string() }),
  actorId: (actor) => actor.userId,
  tenantOf: {
    organizationId: (actor) => actor.organizationId,
  },
});
type AppCtx = UseCase.Ctx<typeof AppUseCase>;

const tenant = 'organizationId';
const Companies = collection('companies', {
  schema: z.object({ name: z.string() }),
  tenant,
});
const Projects = collection('projects', {
  schema: z.object({ companyId: ref('companies', { onDelete: 'cascade' }) }),
  tenant,
});
const Logs = collection('logs', {
  schema: z.object({ message: z.string() }),
  tenant,
});
const all = {
  read: () => true,
  create: () => true,
  update: () => true,
  delete: () => true,
};

/**
 * Replaces companies.delete: the generated delete, which cascades in a
 * store transaction of its own, and a log row, as one unit. A name of
 * "keep" refuses after both are written.
 */
class DeleteCompany extends AppUseCase('companies.delete', {
  collection: Companies,
}) {
  constructor(
    private readonly deps: {
      transaction: Transaction<
        { logs: Repo<typeof Logs> },
        {
          companies: {
            delete: (
              ctx: AppCtx,
              input: { id: string },
            ) => Promise<Doc<typeof Companies>>;
          };
        }
      >;
    },
  ) {
    super();
  }

  async execute(
    ctx: AppCtx,
    input: { id: string },
  ): Promise<Doc<typeof Companies>> {
    return this.deps.transaction(async ({ repos: { logs }, generated }) => {
      const company = await generated.companies.delete(ctx, input);
      await logs.insert(
        { message: `deleted ${company.name}` },
        tenancy.scope(Logs, company.organizationId),
      );
      if (company.name === 'keep') throw new Error('kept');
      return company;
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

function setup() {
  const published: string[] = [];
  const built = framework({ family: AppUseCase })
    .collection(Companies, {
      access: all,
      overrides: { delete: DeleteCompany },
    })
    .collection(Projects, { access: all })
    .collection(Logs, { access: all })
    .build({
      store,
      events: {
        async publish(event: object) {
          if ('token' in event && typeof event.token === 'string')
            published.push(event.token);
        },
      },
      overrides: ({ transaction }) => ({
        companies: { delete: new DeleteCompany({ transaction }) },
      }),
    });
  const ctx = () =>
    built.context({
      actor: { userId: 'u1', organizationId: 'A' },
      logger: new NoopLogger(),
    });
  return { ...built, published, ctx };
}

async function seed(repos: ReturnType<typeof setup>['repos'], name: string) {
  const company = await repos.companies.insert(
    { name },
    tenancy.scope(Companies, 'A'),
  );
  const project = await repos.projects.insert(
    { companyId: company.id },
    tenancy.scope(Projects, 'A'),
  );
  return { company, project };
}

describe('a transaction whose client reads from secondaries', () => {
  it('reads from the primary', async () => {
    await store.stop();
    store = new MongoStore({
      url: dbs.url,
      database,
      client: { readPreference: 'secondaryPreferred' },
    });
    await store.start();
    const { repos, transaction } = setup();
    const { company } = await seed(repos, 'Acme');
    const scope = tenancy.scope(Companies, 'A');
    const read = await transaction(async ({ repos: { companies } }) => {
      await companies.update(company.id, { name: 'Beta' }, scope);
      return [
        (await companies.get(company.id, scope))?.name,
        (await companies.find({}, scope)).docs.map(({ name }) => name),
        await companies.count({}, scope),
      ];
    });
    expect(read).toEqual(['Beta', ['Beta'], 1]);
  });
});

describe('a MongoStore transaction that reuses a unique key', () => {
  const m1 = { id: 'm1', organizationId: 'o', userId: 'u' };
  const m2 = { ...m1, id: 'm2' };
  const m3 = { ...m1, id: 'm3' };
  const rows = () => store.getMany('members', ['m1', 'm2', 'm3']);

  beforeEach(async () => {
    await store.ensure('members', [
      { fields: { organizationId: 1, userId: 1 }, unique: true },
    ]);
    await store.insert('members', m1);
  });

  it('inserts a new row with the key of one it removed', async () => {
    await store.transaction(async (tx) => {
      expect(await tx.remove('members', 'm1')).toEqual(m1);
      await tx.insert('members', m2);
    });

    expect(await rows()).toEqual([m2]);
  });

  it('gives the key back to the old row on a rollback', async () => {
    await expect(
      store.transaction(async (tx) => {
        await tx.remove('members', 'm1');
        await tx.insert('members', m2);
        throw new Error('failed');
      }),
    ).rejects.toThrow('failed');

    expect(await rows()).toEqual([m1]);
    await expect(store.insert('members', m2)).rejects.toMatchObject({
      code: 'CONFLICT',
    });
  });

  it('is CONFLICT without the remove', async () => {
    await expect(
      store.transaction((tx) => tx.insert('members', m2)),
    ).rejects.toMatchObject({
      code: 'CONFLICT',
      data: {
        collection: 'members',
        id: 'm2',
        fields: ['organizationId', 'userId'],
      },
    });

    expect(await rows()).toEqual([m1]);
  });

  // The labelled error makes the driver run work again. It is not a conflict
  // with another transaction.
  it('starts from the old row when the driver runs work again', async () => {
    const removed: unknown[] = [];

    await store.transaction(async (tx) => {
      removed.push(await tx.remove('members', 'm1'));
      await tx.insert('members', removed.length === 1 ? m2 : m3);
      if (removed.length === 1) {
        const error = new MongoError('again');
        error.addErrorLabel('TransientTransactionError');
        throw error;
      }
    });

    expect(removed).toEqual([m1, m1]);
    expect(await rows()).toEqual([m3]);
  });
});

describe('an override’s transaction on MongoStore', () => {
  it('commits the generated delete, its cascade and a repo write together, then publishes', async () => {
    const { useCases, repos, published, ctx } = setup();
    const { company, project } = await seed(repos, 'Acme');

    await useCases.companies.delete.execute(ctx(), { id: company.id });

    expect(await repos.companies.get(company.id, unscoped)).toBeNull();
    expect(await repos.projects.get(project.id, unscoped)).toBeNull();
    expect(
      (await repos.logs.find({}, unscoped)).docs.map(({ message }) => message),
    ).toEqual(['deleted Acme']);
    expect(published).toEqual(['projects.deleted', 'companies.deleted']);
  });

  it('rolls back the generated delete and its cascade with the work, and publishes nothing', async () => {
    const { useCases, repos, published, ctx } = setup();
    const { company, project } = await seed(repos, 'keep');

    await expect(
      useCases.companies.delete.execute(ctx(), { id: company.id }),
    ).rejects.toThrow('kept');

    expect(await repos.companies.get(company.id, unscoped)).not.toBeNull();
    expect(await repos.projects.get(project.id, unscoped)).not.toBeNull();
    expect((await repos.logs.find({}, unscoped)).docs).toEqual([]);
    expect(published).toEqual([]);
  });
});
