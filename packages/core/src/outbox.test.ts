import { createLocalClient } from '@ts-pf/server';
import { Event, EventCatalog, type EventInstance, type UseCase } from 'hexok';
import { describe, expect, expectTypeOf, it } from 'vitest';
import { z } from 'zod';
import { AppUseCase, allowAll, callContext } from './fixtures/context.js';
import {
  type CollectionStore,
  collection,
  type Doc,
  framework,
  MemoryStore,
  many,
  type Outbox,
  outbox,
  type Repo,
  ref,
  type Transaction,
  type UpdateInput,
  unscoped,
} from './index.js';
import { type OutboxRow, outboxCollection } from './store/index.js';
import type { Index, StoredDoc } from './store.js';

const Tags = collection('tags', { schema: z.object({ name: z.string() }) });
const Companies = collection('companies', {
  schema: z.object({ name: z.string() }),
  relations: { tags: many('tags', { through: 'company_tags' }) },
});
const Deals = collection('deals', {
  schema: z.object({
    title: z.string(),
    companyId: ref('companies', { onDelete: 'cascade' }),
  }),
});
const Notes = collection('notes', {
  schema: z.object({
    text: z.string(),
    companyId: ref('companies', { onDelete: 'nullify' }).optional(),
  }),
});
const CompanyTags = Companies.relations.tags.through;

/** An app's own event. Its payload may be anything, so a test can break it. */
class CompanyRenamedEvent extends Event(
  'company.renamed',
  z.object({ detail: z.unknown() }),
) {}

/** An event the app's catalog leaves out. */
class StrayEvent extends Event('stray', z.object({})) {}

const companyEvents = {
  companiesCreated: Companies.events.created,
  companiesUpdated: Companies.events.updated,
  companiesDeleted: Companies.events.deleted,
  companyTagsCreated: CompanyTags.events.created,
  companyTagsUpdated: CompanyTags.events.updated,
  companyTagsDeleted: CompanyTags.events.deleted,
  tagsCreated: Tags.events.created,
  tagsUpdated: Tags.events.updated,
  tagsDeleted: Tags.events.deleted,
};

class DomainEvents extends EventCatalog('domain-events', {
  ...companyEvents,
  dealsCreated: Deals.events.created,
  dealsUpdated: Deals.events.updated,
  dealsDeleted: Deals.events.deleted,
  notesCreated: Notes.events.created,
  notesUpdated: Notes.events.updated,
  notesDeleted: Notes.events.deleted,
  companyRenamed: CompanyRenamedEvent,
}) {}

/** A catalog without the events of deals and notes. */
class CompanyEvents extends EventCatalog('company-events', companyEvents) {}

type Ctx = UseCase.Ctx<typeof AppUseCase>;

/**
 * Replaces companies.update: its own event, the generated update, then its
 * own event again. `detail` is what both carry.
 */
class UpdateCompany extends AppUseCase('companies.update', {
  collection: Companies,
}) {
  constructor(
    private readonly deps: {
      // Only the operation and the event it uses.
      transaction: Transaction<
        Record<never, never>,
        {
          companies: {
            update: (
              ctx: Ctx,
              input: UpdateInput<typeof Companies>,
            ) => Promise<Doc<typeof Companies>>;
          };
        },
        CompanyRenamedEvent
      >;
      detail: () => unknown;
    },
  ) {
    super();
  }

  async execute(
    ctx: Ctx,
    input: UpdateInput<typeof Companies>,
  ): Promise<Doc<typeof Companies>> {
    return this.deps.transaction(async ({ generated, events }) => {
      const detail = this.deps.detail();
      await events.publish(new CompanyRenamedEvent({ detail }));
      const company = await generated.companies.update(ctx, input);
      await events.publish(new CompanyRenamedEvent({ detail }));
      if (company.name === 'refused') throw new Error('refused');
      return company;
    });
  }
}

/** A store that counts its root transactions, and records its indexes. */
class CountingStore extends MemoryStore {
  transactions = 0;
  readonly indexed: [string, readonly Index[]][] = [];

  override async transaction<T>(
    work: (store: CollectionStore) => Promise<T>,
  ): Promise<T> {
    this.transactions += 1;
    return super.transaction(work);
  }

  override async ensure(collection: string, indexes: readonly Index[]) {
    this.indexed.push([collection, indexes]);
    return super.ensure(collection, indexes);
  }
}

/** A store whose transactions run `work` twice, as MongoDB may. */
class RetryingStore extends MemoryStore {
  override async transaction<T>(
    work: (store: CollectionStore) => Promise<T>,
  ): Promise<T> {
    await super
      .transaction(async (tx) => {
        await work(tx);
        throw new Error('transient');
      })
      .catch(() => {});
    return super.transaction(work);
  }
}

/** A store whose transactions cannot insert an outbox row past the first. */
class FullOutbox extends MemoryStore {
  override async transaction<T>(
    work: (store: CollectionStore) => Promise<T>,
  ): Promise<T> {
    return super.transaction((tx) => {
      let rows = 0;
      return work(
        new Proxy(tx, {
          get(target, key) {
            const value = Reflect.get(target, key);
            if (typeof value !== 'function') return value;
            return (...args: unknown[]) => {
              if (key === 'insert' && args[0] === outboxCollection) {
                rows += 1;
                if (rows > 1 || full.now) throw new Error('outbox is full');
              }
              return value.apply(target, args);
            };
          },
        }),
      );
    });
  }
}

/** Whether even the first row of a `FullOutbox` transaction fails. */
const full = { now: false };

function setup(
  store: CollectionStore = new MemoryStore(),
  detail: () => unknown = () => 'detail',
) {
  const built = framework({ family: AppUseCase })
    .collection(Tags, { access: allowAll })
    .collection(Companies, {
      access: allowAll,
      overrides: { update: UpdateCompany },
    })
    .collection(Deals, { access: allowAll })
    .collection(Notes, { access: allowAll })
    .build({
      store,
      events: outbox(DomainEvents),
      overrides: ({ transaction }) => ({
        companies: { update: new UpdateCompany({ transaction, detail }) },
      }),
    });
  return {
    ...built,
    store,
    local: createLocalClient(built.app, { context: callContext() }),
  };
}

const outlived = 'a call outlived its transaction';

/** An app, a company, and the transaction its override has, for a test to misuse. */
async function withGenerated(kind: 'outbox' | 'publisher') {
  type Wired = ConstructorParameters<typeof UpdateCompany>[0]['transaction'];
  const store = new MemoryStore();
  const published: object[] = [];
  const wired: Wired[] = [];
  const { repos } = framework({ family: AppUseCase })
    .collection(Tags, { access: allowAll })
    .collection(Companies, {
      access: allowAll,
      overrides: { update: UpdateCompany },
    })
    .build({
      store,
      events:
        kind === 'outbox'
          ? outbox(DomainEvents)
          : {
              publish: async (event: object) => {
                published.push(event);
              },
            },
      overrides: ({ transaction }) => {
        wired.push(transaction);
        const update = new UpdateCompany({ transaction, detail: () => 1 });
        return { companies: { update } };
      },
    });
  const [transaction] = wired;
  if (transaction === undefined) throw new Error('the override was not wired');
  const { id } = await repos.companies.insert({ name: 'Acme' }, unscoped);
  return { store, repos, transaction, ctx: callContext(), id, published };
}

/** The stored rows, in the order a relay reads them. */
async function rowsOf(store: CollectionStore) {
  const { docs } = await store.find({
    collection: outboxCollection,
    sort: ['createdAt', 'position'],
    optional: [],
    limit: 100,
  });
  return docs as (StoredDoc & OutboxRow)[];
}

async function tokensOf(store: CollectionStore) {
  return (await rowsOf(store)).map((row) => row.token);
}

/** Removes the rows so far, so a test sees only the next ones. */
async function clear(store: CollectionStore) {
  for (const row of await rowsOf(store)) {
    await store.remove(outboxCollection, row.id);
  }
}

describe('outbox', () => {
  it('stores one row per generated write, with the payload as JSON', async () => {
    const { local, store } = setup();

    const tag = await local.tags.create({ name: 'a' });
    const [row, ...rest] = await rowsOf(store);

    expect(rest).toEqual([]);
    expect(row).toEqual({
      id: expect.stringMatching(/^[0-9a-f-]{36}$/),
      token: 'tags.created',
      payload: JSON.stringify({ doc: tag, actorId: 'u1' }),
      createdAt: expect.any(String),
      position: 0,
    });

    await clear(store);
    const updated = await local.tags.update({ id: tag.id, name: 'b' });
    const [change] = await rowsOf(store);
    expect(change?.token).toBe('tags.updated');
    expect(JSON.parse(change?.payload ?? '')).toEqual({
      doc: updated,
      previous: tag,
      actorId: 'u1',
    });

    await clear(store);
    await local.tags.delete({ id: tag.id });
    expect(await tokensOf(store)).toEqual(['tags.deleted']);
  });

  it('stores a cascade’s events in order, with one time', async () => {
    const { local, store } = setup();
    const company = await local.companies.create({ name: 'c' });
    await local.deals.create({ title: 'd', companyId: company.id });
    await local.notes.create({ text: 'n', companyId: company.id });
    await clear(store);

    await local.companies.delete({ id: company.id });

    const rows = await rowsOf(store);
    expect(rows.map(({ token, position }) => [token, position])).toEqual([
      ['notes.updated', 0],
      ['deals.deleted', 1],
      ['companies.deleted', 2],
    ]);
    expect(new Set(rows.map((row) => row.createdAt)).size).toBe(1);
    expect(new Set(rows.map((row) => row.id)).size).toBe(3);
  });

  it('stores a relation set’s events in order', async () => {
    const { local, store } = setup();
    const company = await local.companies.create({ name: 'c' });
    const a = await local.tags.create({ name: 'a' });
    const b = await local.tags.create({ name: 'b' });
    await local.companies.tags.set({
      id: company.id,
      links: [{ tagsId: a.id }],
    });
    await clear(store);

    await local.companies.tags.set({
      id: company.id,
      links: [{ tagsId: b.id }],
    });

    expect(await tokensOf(store)).toEqual([
      'company_tags.deleted',
      'company_tags.created',
    ]);
  });

  it('stores nothing for a write that is refused', async () => {
    const { local, store } = setup();
    await expect(
      local.tags.update({ id: 'none', name: 'b' }),
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
    await expect(local.tags.delete({ id: 'none' })).rejects.toMatchObject({
      code: 'NOT_FOUND',
    });
    await expect(local.companies.delete({ id: 'none' })).rejects.toMatchObject({
      code: 'NOT_FOUND',
    });
    expect(await rowsOf(store)).toEqual([]);
  });

  it('rolls back the write when a row cannot be stored', async () => {
    const { local, store, repos } = setup(new FullOutbox());
    const company = await local.companies.create({ name: 'c' });
    await local.deals.create({ title: 'd', companyId: company.id });
    await clear(store);

    // The cascade owes two events, and the second row fails.
    await expect(local.companies.delete({ id: company.id })).rejects.toThrow(
      'outbox is full',
    );
    expect(await repos.companies.get(company.id, unscoped)).not.toBeNull();
    expect(await repos.deals.count({}, unscoped)).toBe(1);
    expect(await rowsOf(store)).toEqual([]);

    full.now = true;
    try {
      await expect(local.tags.create({ name: 'a' })).rejects.toThrow(
        'outbox is full',
      );
      await expect(
        local.deals.update({
          id: (await repos.deals.find({}, unscoped)).docs[0]?.id ?? '',
          title: 'e',
        }),
      ).rejects.toThrow('outbox is full');
    } finally {
      full.now = false;
    }
    expect(await repos.tags.count({}, unscoped)).toBe(0);
    expect((await repos.deals.find({}, unscoped)).docs[0]?.title).toBe('d');
    expect(await rowsOf(store)).toEqual([]);
  });

  it('runs a generated write in one transaction, and only the write again on a retry', async () => {
    const counting = new CountingStore();
    const { local } = setup(counting);
    await local.tags.create({ name: 'a' });
    expect(counting.transactions).toBe(1);
    await local.tags.find({});
    expect(counting.transactions).toBe(1);

    let hooks = 0;
    const Hooked = collection('hooked', {
      schema: z.object({ name: z.string() }),
    }).hooks({
      beforeChange: ({ data }) => {
        hooks += 1;
        return data;
      },
    });
    class HookedEvents extends EventCatalog('hooked-events', Hooked.events) {}
    const store = new RetryingStore();
    const { app } = framework({ family: AppUseCase })
      .collection(Hooked, { access: allowAll })
      .build({ store, events: outbox(HookedEvents) });
    const doc = await createLocalClient(app, {
      context: callContext(),
    }).hooked.create({ name: 'a' });

    expect(hooks).toBe(1);
    const rows = await rowsOf(store);
    expect(rows.map((row) => row.token)).toEqual(['hooked.created']);
    expect(JSON.parse(rows[0]?.payload ?? '').doc).toEqual(doc);
  });
});

describe('a transaction with an outbox', () => {
  it('stores the app’s events and the generated ones in call order', async () => {
    const { local, store } = setup();
    const company = await local.companies.create({ name: 'c' });
    await clear(store);

    await local.companies.update({ id: company.id, name: 'd' });

    const rows = await rowsOf(store);
    expect(rows.map(({ token, position }) => [token, position])).toEqual([
      ['company.renamed', 0],
      ['companies.updated', 1],
      ['company.renamed', 2],
    ]);
  });

  it('keeps only the last attempt’s events when the store runs the work again', async () => {
    let attempt = 0;
    const { local, store } = setup(new RetryingStore(), () => {
      attempt += 1;
      return attempt;
    });
    const company = await local.companies.create({ name: 'c' });
    await clear(store);

    await local.companies.update({ id: company.id, name: 'd' });

    const rows = await rowsOf(store);
    expect(rows.map((row) => row.token)).toEqual([
      'company.renamed',
      'companies.updated',
      'company.renamed',
    ]);
    expect(JSON.parse(rows[0]?.payload ?? '')).toEqual({ detail: 2 });
  });

  it('stores nothing when the work throws', async () => {
    const { local, store, repos } = setup();
    const company = await local.companies.create({ name: 'c' });
    await clear(store);

    await expect(
      local.companies.update({ id: company.id, name: 'refused' }),
    ).rejects.toThrow();

    expect(await rowsOf(store)).toEqual([]);
    expect((await repos.companies.get(company.id, unscoped))?.name).toBe('c');
  });

  it('stores an event from build()’s own transaction, with the repo’s write', async () => {
    const { store, repos, transaction } = setup();
    await transaction(async ({ repos: { tags }, events }) => {
      await tags.insert({ name: 'a' }, unscoped);
      await events.publish(new CompanyRenamedEvent({ detail: 1 }));
    });
    expect(await repos.tags.count({}, unscoped)).toBe(1);
    expect(await tokensOf(store)).toEqual(['company.renamed']);
  });

  it('rolls back for an event outside the catalog', async () => {
    const { store, repos, transaction } = setup();
    await expect(
      transaction(async ({ repos: { tags }, events }) => {
        await tags.insert({ name: 'a' }, unscoped);
        // @ts-expect-error the catalog has no StrayEvent
        await events.publish(new StrayEvent({}));
      }),
    ).rejects.toThrow('"stray" is not in catalog "domain-events"');
    expect(await repos.tags.count({}, unscoped)).toBe(0);
    expect(await rowsOf(store)).toEqual([]);
  });

  const circular: Record<string, unknown> = {};
  circular.self = circular;
  it.each([
    ['a BigInt', { detail: 1n }],
    ['a cycle', { detail: circular }],
    ['nothing JSON can hold', undefined],
  ])('rolls back for a payload that is %s', async (_name, payload) => {
    const { store, repos, transaction } = setup();
    await expect(
      transaction(async ({ repos: { tags }, events }) => {
        await tags.insert({ name: 'a' }, unscoped);
        await events.publish(
          new CompanyRenamedEvent(payload as { detail: unknown }),
        );
      }),
    ).rejects.toThrow(
      'Lattice: the payload of "company.renamed" cannot be stored as JSON',
    );
    expect(await repos.tags.count({}, unscoped)).toBe(0);
    expect(await rowsOf(store)).toEqual([]);
  });

  it('leaves out a nested undefined, as a queue does', async () => {
    const { store, transaction } = setup();
    await transaction(({ events }) =>
      events.publish(new CompanyRenamedEvent({ detail: { a: undefined } })),
    );
    expect((await rowsOf(store))[0]?.payload).toBe('{"detail":{}}');
  });

  it('refuses an event published after the work ended, committed or not', async () => {
    const { store, transaction } = setup();
    const late = 'an event was published after its transaction ended';
    const committed = await transaction(async ({ events }) => ({ events }));
    await expect(
      committed.events.publish(new CompanyRenamedEvent({ detail: 1 })),
    ).rejects.toThrow(late);

    const failed: (() => Promise<void>)[] = [];
    await expect(
      transaction(async ({ events }) => {
        failed.push(() =>
          events.publish(new CompanyRenamedEvent({ detail: 1 })),
        );
        throw new Error('refused');
      }),
    ).rejects.toThrow('refused');
    await expect(failed[0]?.()).rejects.toThrow(late);
    expect(await rowsOf(store)).toEqual([]);
  });

  it.each(['outbox', 'publisher'] as const)(
    'rolls back when work leaves a generated write running, with the %s',
    async (kind) => {
      const { store, repos, transaction, ctx, id, published } =
        await withGenerated(kind);
      let update: Promise<unknown> | undefined;
      await expect(
        transaction(async ({ generated, events }) => {
          await events.publish(new CompanyRenamedEvent({ detail: 1 }));
          update = generated.companies.update(ctx, { id, name: 'late' });
        }),
      ).rejects.toThrow(outlived);

      // It had settled before the transaction did, so it wrote inside it.
      await expect(update).resolves.toMatchObject({ name: 'late' });
      expect((await repos.companies.get(id, unscoped))?.name).toBe('Acme');
      expect(await rowsOf(store)).toEqual([]);
      expect(published).toEqual([]);
    },
  );

  it('rejects with the error of work that leaves a generated write running', async () => {
    const { store, repos, transaction, ctx, id } =
      await withGenerated('outbox');
    let settled = false;
    await expect(
      transaction(async ({ generated }) => {
        generated.companies.update(ctx, { id, name: 'late' }).finally(() => {
          settled = true;
        });
        throw new Error('refused');
      }),
    ).rejects.toThrow('refused');
    expect(settled).toBe(true);
    expect((await repos.companies.get(id, unscoped))?.name).toBe('Acme');
    expect(await rowsOf(store)).toEqual([]);
  });

  it('refuses a generated write that starts after the work ended', async () => {
    const { store, repos, transaction, ctx, id } =
      await withGenerated('outbox');
    const generated = await transaction(async (tx) => ({ ...tx.generated }));
    await expect(
      generated.companies.update(ctx, { id, name: 'late' }),
    ).rejects.toThrow(outlived);
    expect((await repos.companies.get(id, unscoped))?.name).toBe('Acme');
    expect(await rowsOf(store)).toEqual([]);
  });
});

describe('a transaction with a publisher', () => {
  it('publishes the app’s events in order after the commit, and stores no rows', async () => {
    const log: string[] = [];
    const store = new CountingStore();
    const { transaction, repos, ensure } = framework({ family: AppUseCase })
      .collection(Tags, { access: allowAll })
      .build({
        store,
        events: {
          publish: async (event: object) => {
            const { token } = event as { token: string };
            log.push(`${token} ${await repos.tags.count({}, unscoped)}`);
          },
        },
      });

    await transaction(async ({ repos: { tags }, events }) => {
      await events.publish(new CompanyRenamedEvent({ detail: 1 }));
      await events.publish(new StrayEvent({}));
      log.push('work');
      await tags.insert({ name: 'a' }, unscoped);
    });

    expect(log).toEqual(['work', 'company.renamed 1', 'stray 1']);
    expect(await rowsOf(store)).toEqual([]);

    await expect(
      transaction(async ({ events }) => {
        await events.publish(new StrayEvent({}));
        throw new Error('refused');
      }),
    ).rejects.toThrow('refused');
    expect(log).toHaveLength(3);

    await ensure();
    expect(store.indexed).toEqual([]);
  });

  it('gives a generated create and update no transaction', async () => {
    const store = new CountingStore();
    const { app } = framework({ family: AppUseCase })
      .collection(Tags, { access: allowAll })
      .build({ store, events: { publish: async (_event: object) => {} } });
    const local = createLocalClient(app, { context: callContext() });
    const tag = await local.tags.create({ name: 'a' });
    await local.tags.update({ id: tag.id, name: 'b' });
    await local.tags.delete({ id: tag.id });
    expect(store.transactions).toBe(0);
  });
});

describe('ensure', () => {
  it('creates the outbox’s index when the app has one', async () => {
    const store = new CountingStore();
    await setup(store).ensure();
    expect(store.indexed[0]).toEqual([
      '_outbox',
      [{ fields: { retryAt: 1, createdAt: 1, position: 1 } }],
    ]);
  });
});

describe('a slug that starts with "_"', () => {
  it('is refused, for a collection and for a join collection', () => {
    const message = 'which Lattice keeps for its own collections';
    const schema = z.object({ name: z.string() });
    expect(() =>
      framework({ family: AppUseCase }).collection(
        // @ts-expect-error "_outbox" starts with "_"
        collection('_outbox', { schema }),
        { access: allowAll },
      ),
    ).toThrow(`Lattice: "_outbox" starts with "_", ${message}`);
    expect(() =>
      framework({ family: AppUseCase }).collection(
        collection('people', {
          schema,
          relations: { tags: many('tags', { through: '_sequences' }) },
        }),
        { access: allowAll },
      ),
    ).toThrow(`Lattice: "_sequences" starts with "_", ${message}`);
  });
});

describe('a slug that ends with "_versions" (0067)', () => {
  it('is refused, for a collection and for a join collection', () => {
    const message = "which Lattice keeps for a collection's versions";
    const schema = z.object({ name: z.string() });
    expect(() =>
      framework({ family: AppUseCase }).collection(
        // @ts-expect-error "deals_versions" ends with "_versions"
        collection('deals_versions', { schema }),
        { access: allowAll },
      ),
    ).toThrow(`Lattice: "deals_versions" ends with "_versions", ${message}`);
    expect(() =>
      framework({ family: AppUseCase }).collection(
        collection('people', {
          schema,
          relations: { tags: many('tags', { through: 'tag_versions' }) },
        }),
        { access: allowAll },
      ),
    ).toThrow(`Lattice: "tag_versions" ends with "_versions", ${message}`);
    // Only the suffix: a slug that has "versions" elsewhere is fine.
    framework({ family: AppUseCase }).collection(
      collection('versions_log', { schema }),
      { access: allowAll },
    );
  });
});

describe('the types of events', () => {
  type All = EventInstance<typeof DomainEvents>;
  const app = framework({ family: AppUseCase })
    .collection(Tags, { access: allowAll })
    .collection(Deals, { access: allowAll })
    .collection(Companies, { access: allowAll });
  const store = new MemoryStore();
  /** Statements the compiler checks and the test never runs. */
  function typeOnly(_statements: () => unknown): void {}

  it('give a transaction what the catalog or the publisher takes', () => {
    typeOnly(() => {
      const stored = app.build({ store, events: outbox(DomainEvents) });
      type Work = Parameters<typeof stored.transaction>[0];
      expectTypeOf<
        Parameters<Parameters<Work>[0]['events']['publish']>[0]
      >().toEqualTypeOf<All>();

      const published = app.build({
        store,
        events: { publish: async (_event: All) => {} },
      });
      expectTypeOf(published.transaction).toEqualTypeOf(stored.transaction);
    });
    expectTypeOf(outbox(DomainEvents)).toEqualTypeOf<
      Outbox<typeof DomainEvents>
    >();
  });

  it('refuse a catalog that lacks a collection’s events, alone or in a union', () => {
    typeOnly(() => {
      app.build({
        store,
        // @ts-expect-error the catalog has no deals events
        events: outbox(CompanyEvents),
      });
      const complete = { publish: async (_event: All) => {} };
      const ports: {
        good: typeof complete | Outbox<typeof DomainEvents>;
        badOutbox: typeof complete | Outbox<typeof CompanyEvents>;
        badPublisher:
          | {
              publish(
                event: EventInstance<typeof CompanyEvents>,
              ): Promise<void>;
            }
          | Outbox<typeof DomainEvents>;
      } = {
        good: complete,
        badOutbox: complete,
        badPublisher: outbox(DomainEvents),
      };
      app.build({ store, events: ports.good });
      // @ts-expect-error the outbox's catalog has no deals events
      app.build({ store, events: ports.badOutbox });
      // @ts-expect-error the publisher takes no deals events
      app.build({ store, events: ports.badPublisher });
    });
  });

  it('let a use case name only what it uses, and refuse what it was not given', () => {
    typeOnly(() => {
      const { transaction } = app.build({
        store,
        events: outbox(DomainEvents),
      });
      const fits: Transaction<
        { tags: Repo<typeof Tags> },
        Record<never, never>,
        CompanyRenamedEvent
      > = transaction;
      // A use case that names no events cannot publish one.
      const none: Transaction<{ tags: Repo<typeof Tags> }> = transaction;
      const refused = none(({ events }) =>
        // @ts-expect-error it names no events
        events.publish(new CompanyRenamedEvent({ detail: 1 })),
      );
      // @ts-expect-error the catalog has no StrayEvent
      const stray: Transaction<
        Record<never, never>,
        Record<never, never>,
        CompanyRenamedEvent | StrayEvent
      > = transaction;
      return [fits, refused, stray];
    });
  });
});
