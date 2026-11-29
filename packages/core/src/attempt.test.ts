import { Event, EventCatalog, type UseCase } from 'hexok';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { AppUseCase, allowAll, callContext } from './fixtures/context.js';
import {
  type CollectionStore,
  collection,
  type Doc,
  framework,
  LatticeError,
  MemoryStore,
  many,
  outbox,
  type Repo,
  ref,
  type Transaction,
  unscoped,
} from './index.js';
import { outboxCollection } from './store/index.js';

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
const Invoices = collection('invoices', {
  schema: z.object({
    companyId: ref('companies', { onDelete: 'restrict' }),
  }),
});
const CompanyTags = Companies.relations.tags.through;

class NotedEvent extends Event('noted', z.object({ text: z.string() })) {}

class DomainEvents extends EventCatalog('domain-events', {
  tagsCreated: Tags.events.created,
  tagsUpdated: Tags.events.updated,
  tagsDeleted: Tags.events.deleted,
  companiesCreated: Companies.events.created,
  companiesUpdated: Companies.events.updated,
  companiesDeleted: Companies.events.deleted,
  companyTagsCreated: CompanyTags.events.created,
  companyTagsUpdated: CompanyTags.events.updated,
  companyTagsDeleted: CompanyTags.events.deleted,
  dealsCreated: Deals.events.created,
  dealsUpdated: Deals.events.updated,
  dealsDeleted: Deals.events.deleted,
  invoicesCreated: Invoices.events.created,
  invoicesUpdated: Invoices.events.updated,
  invoicesDeleted: Invoices.events.deleted,
  noted: NotedEvent,
}) {}

type Ctx = UseCase.Ctx<typeof AppUseCase>;
type Links = { id: string; links: { tagsId: string }[] };
type Delete = (
  ctx: Ctx,
  input: { id: string },
) => Promise<Doc<typeof Companies>>;
type DeleteInvoiceBody = (
  ctx: Ctx,
  input: { id: string },
) => Promise<Doc<typeof Invoices>>;
type SetTags = (
  ctx: Ctx,
  input: Links,
) => Promise<{ docs: Doc<typeof CompanyTags>[] }>;
type Wired = Transaction<
  {
    companies: Repo<typeof Companies>;
    deals: Repo<typeof Deals>;
    tags: Repo<typeof Tags>;
  },
  {
    companies: { delete: Delete; tags: { set: SetTags } };
    invoices: { delete: DeleteInvoiceBody };
  },
  NotedEvent
>;

// The overrides only make their generated bodies available to a test.
class DeleteCompany extends AppUseCase('companies.delete', {
  collection: Companies,
}) {
  constructor(private readonly deps: { delete: Delete }) {
    super();
  }
  async execute(ctx: Ctx, input: { id: string }) {
    return this.deps.delete(ctx, input);
  }
}

class DeleteInvoice extends AppUseCase('invoices.delete', {
  collection: Invoices,
}) {
  constructor(private readonly deps: { delete: DeleteInvoiceBody }) {
    super();
  }
  async execute(ctx: Ctx, input: { id: string }) {
    return this.deps.delete(ctx, input);
  }
}

class SetCompanyTags extends AppUseCase('companies.tags.set', {
  collection: Companies,
}) {
  constructor(private readonly deps: { set: SetTags }) {
    super();
  }
  async execute(ctx: Ctx, input: Links) {
    return this.deps.set(ctx, input);
  }
}

/**
 * A store whose transactions can fail a write: `fault` runs before each one,
 * and again once it has landed, where a throw is a lost answer. Like a
 * driver, it runs `work` again for an error marked `retry`.
 */
class FaultyStore extends MemoryStore {
  fault: (when: 'before' | 'after', call: string) => void = () => {};
  attempts = 0;

  override async transaction<T>(
    work: (store: CollectionStore) => Promise<T>,
  ): Promise<T> {
    try {
      return await this.#attempt(work);
    } catch (error) {
      if (!(error instanceof Error && 'retry' in error)) throw error;
      return this.#attempt(work);
    }
  }

  #attempt<T>(work: (store: CollectionStore) => Promise<T>): Promise<T> {
    this.attempts += 1;
    return super.transaction((tx) =>
      work(
        new Proxy(tx, {
          get: (target, key) => {
            const value = Reflect.get(target, key);
            if (typeof value !== 'function') return value;
            if (!['insert', 'update', 'remove'].includes(String(key))) {
              return value.bind(target);
            }
            return async (...args: unknown[]) => {
              const call = `${String(key)} ${args[0]}`;
              this.fault('before', call);
              const result = await value.apply(target, args);
              this.fault('after', call);
              return result;
            };
          },
        }),
      ),
    );
  }
}

/** An app with two tags, and a company that has the first one. */
async function setup(kind: 'outbox' | 'publisher') {
  const store = new FaultyStore();
  const published: string[] = [];
  const wired: Wired[] = [];
  const { repos } = framework({ family: AppUseCase })
    .collection(Tags, { access: allowAll })
    .collection(Companies, {
      access: allowAll,
      overrides: { delete: DeleteCompany, tags: { set: SetCompanyTags } },
    })
    .collection(Deals, { access: allowAll })
    .collection(Invoices, {
      access: allowAll,
      overrides: { delete: DeleteInvoice },
    })
    .build({
      store,
      events:
        kind === 'outbox'
          ? outbox(DomainEvents)
          : {
              publish: async (event: object) => {
                published.push((event as { token: string }).token);
              },
            },
      overrides: ({ transaction, generated: { companies, invoices } }) => {
        wired.push(transaction);
        return {
          companies: {
            delete: new DeleteCompany({ delete: companies.delete }),
            tags: { set: new SetCompanyTags({ set: companies.tags.set }) },
          },
          invoices: { delete: new DeleteInvoice({ delete: invoices.delete }) },
        };
      },
    });
  const [transaction] = wired;
  if (transaction === undefined) throw new Error('the override was not wired');
  const { id } = await repos.companies.insert({ name: 'Acme' }, unscoped);
  const a = await repos.tags.insert({ name: 'a' }, unscoped);
  const b = await repos.tags.insert({ name: 'b' }, unscoped);
  const ctx = callContext();
  await transaction(({ generated }) =>
    generated.companies.tags.set(ctx, { id, links: [{ tagsId: a.id }] }),
  );
  const stored = await store.find({
    collection: outboxCollection,
    sort: ['createdAt', 'position'],
    optional: [],
    limit: 100,
  });
  for (const row of stored.docs) await store.remove(outboxCollection, row.id);
  published.length = 0;
  store.attempts = 0;

  /** The tokens of what was stored or published since. */
  const tokens = async () => {
    const { docs } = await store.find({
      collection: outboxCollection,
      sort: ['createdAt', 'position'],
      optional: [],
      limit: 100,
    });
    return [...docs.map((row) => row.token), ...published];
  };
  const linked = async () => {
    const { docs } = await store.find({
      collection: CompanyTags.slug,
      sort: [],
      optional: [],
      limit: 100,
    });
    return docs.map((link) => link.tagsId);
  };
  return { store, repos, transaction, ctx, id, a, b, tokens, linked };
}

const outlived = 'a call outlived its transaction';
const note = () => new NotedEvent({ text: 'noted' });

describe.each(['outbox', 'publisher'] as const)(
  'a transaction with the %s',
  (kind) => {
    it('cannot commit a cascade that failed part way, even when work catches it', async () => {
      const { store, repos, transaction, ctx, id, tokens } = await setup(kind);
      await repos.deals.insert({ title: 'd', companyId: id }, unscoped);
      // A row from before timestamps: its event cannot be built once the row
      // is gone, so no write fails.
      await store.insert('deals', { id: 'z', title: 'old', companyId: id });

      let caught: unknown;
      const failed = await transaction(async ({ generated, events }) => {
        await generated.companies.delete(ctx, { id }).catch((error) => {
          caught = error;
        });
        await events.publish(note());
      }).catch((error) => error);

      expect(caught).toBeInstanceOf(Error);
      expect(failed).toBe(caught);
      expect(await repos.deals.count({}, unscoped)).toBe(2);
      expect(await tokens()).toEqual([]);
    });

    it('cannot commit a relation set that was refused part way', async () => {
      const { store, transaction, ctx, id, a, b, tokens, linked } =
        await setup(kind);
      const conflict = LatticeError.CONFLICT({
        collection: CompanyTags.slug,
        id: 'x',
        fields: ['tagsId'],
      });
      store.fault = (when, call) => {
        if (when === 'before' && call === 'insert company_tags') throw conflict;
      };

      await expect(
        transaction(async ({ generated }) => {
          await generated.companies.tags
            .set(ctx, { id, links: [{ tagsId: b.id }] })
            .catch(() => {});
        }),
      ).rejects.toBe(conflict);

      expect(await linked()).toEqual([a.id]);
      expect(await tokens()).toEqual([]);
    });

    it('cannot commit a generated write whose answer was lost', async () => {
      const { store, repos, transaction, ctx, id, tokens } = await setup(kind);
      const lost = new Error('connection lost');
      store.fault = (when, call) => {
        if (when === 'after' && call === 'remove companies') throw lost;
      };
      await expect(
        transaction(async ({ generated }) => {
          await generated.companies.delete(ctx, { id }).catch(() => {});
        }),
      ).rejects.toBe(lost);
      expect(await repos.companies.get(id, unscoped)).not.toBeNull();
      expect(await tokens()).toEqual([]);
    });

    it('cannot commit a repo’s write whose answer was lost', async () => {
      const { store, repos, transaction, tokens } = await setup(kind);
      const lost = new Error('connection lost');
      store.fault = (when, call) => {
        if (when === 'after' && call === 'insert tags') throw lost;
      };
      await expect(
        transaction(async ({ repos: { tags }, events }) => {
          try {
            await tags.insert({ name: 'c' }, unscoped);
            await events.publish(note());
          } catch {}
        }),
      ).rejects.toBe(lost);
      expect(await repos.tags.count({}, unscoped)).toBe(2);
      expect(await tokens()).toEqual([]);
    });

    it('lets the store run work again for an error that work caught', async () => {
      const { store, repos, transaction, tokens } = await setup(kind);
      const lost = Object.assign(new Error('connection lost'), { retry: true });
      store.fault = (when) => {
        if (when === 'after' && store.attempts === 1) throw lost;
      };
      await transaction(async ({ repos: { tags }, events }) => {
        await events.publish(note());
        await tags.insert({ name: 'c' }, unscoped).catch(() => {});
      });
      expect(store.attempts).toBe(2);
      expect(await repos.tags.count({}, unscoped)).toBe(3);
      expect(await tokens()).toEqual(['noted']);
    });

    it('commits after work catches a refusal that wrote nothing', async () => {
      const { store, repos, transaction, ctx, id, tokens } = await setup(kind);
      const conflict = LatticeError.CONFLICT({
        collection: 'tags',
        id: 'x',
        fields: ['name'],
      });
      store.fault = (when, call) => {
        if (when === 'before' && call === 'insert tags') throw conflict;
      };
      await store.insert('invoices', {
        id: 'i',
        companyId: id,
        createdAt: 'x',
        updatedAt: 'x',
      });

      const codes: unknown[] = [];
      const code = (error: unknown) => {
        codes.push(LatticeError.is(error) ? error.code : error);
      };
      await transaction(async ({ repos: { companies, tags }, ...tx }) => {
        const { delete: remove } = tx.generated.companies;
        await remove(ctx, { id }).catch(code);
        await remove(ctx, { id: 'none' }).catch(code);
        // Nothing refers to an invoice, so its one store call is the remove.
        await tx.generated.invoices.delete(ctx, { id: 'none' }).catch(code);
        await tags.insert({ name: 'c' }, unscoped).catch(code);
        await companies.update(id, { name: 'Renamed' }, unscoped);
        await tx.events.publish(note());
      });

      expect(codes).toEqual([
        'REFERENCED',
        'NOT_FOUND',
        'NOT_FOUND',
        'CONFLICT',
      ]);
      expect((await repos.companies.get(id, unscoped))?.name).toBe('Renamed');
      expect(await tokens()).toEqual(['noted']);
    });

    it('rolls back when work leaves a repo’s write running', async () => {
      const { repos, transaction, tokens } = await setup(kind);
      let insert: Promise<unknown> | undefined;
      await expect(
        transaction(async ({ repos: { tags }, events }) => {
          await events.publish(note());
          insert = tags.insert({ name: 'c' }, unscoped);
        }),
      ).rejects.toThrow(outlived);
      // It had settled before the transaction did, so it wrote inside it.
      await expect(insert).resolves.toMatchObject({ name: 'c' });
      expect(await repos.tags.count({}, unscoped)).toBe(2);
      expect(await tokens()).toEqual([]);
    });

    it('rolls back when work leaves a relation set running', async () => {
      const { transaction, ctx, id, a, b, tokens, linked } = await setup(kind);
      let set: Promise<unknown> | undefined;
      await expect(
        transaction(async ({ generated }) => {
          set = generated.companies.tags.set(ctx, {
            id,
            links: [{ tagsId: b.id }],
          });
        }),
      ).rejects.toThrow(outlived);
      await expect(set).resolves.toMatchObject({ docs: [{ tagsId: b.id }] });
      expect(await linked()).toEqual([a.id]);
      expect(await tokens()).toEqual([]);
    });

    it('refuses a repo’s call after the work ended, read or write', async () => {
      const { repos, transaction } = await setup(kind);
      const { tags } = await transaction(async (tx) => tx.repos);
      await expect(tags.insert({ name: 'c' }, unscoped)).rejects.toThrow(
        outlived,
      );
      await expect(tags.count({}, unscoped)).rejects.toThrow(outlived);
      expect(await repos.tags.count({}, unscoped)).toBe(2);
    });
  },
);
