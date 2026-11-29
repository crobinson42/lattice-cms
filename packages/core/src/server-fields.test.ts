import { NoopLogger } from '@hexok/logger';
import { asResult } from '@ts-pf/client';
import type { InferContractInputs } from '@ts-pf/contract';
import { catalog } from '@ts-pf/docs';
import { createLocalClient } from '@ts-pf/server';
import type { UseCase } from 'hexok';
import { describe, expect, expectTypeOf, it } from 'vitest';
import { z } from 'zod';
import type { AnyCollection } from './collection.js';
import { noSubscribers } from './fixtures/events.js';
import {
  type CreateInput,
  collection,
  type Doc,
  family,
  framework,
  MemoryStore,
  type Repo,
  type Transaction,
  tenancy,
  type UpdateInput,
  unscoped,
} from './index.js';

// Fields only the server writes (0049): create and update input leave them
// out, and an override of create, beforeChange, a default or a repo write
// sets them.

const Family = family({
  actor: z.object({
    userId: z.string(),
    organizationId: z.string(),
    support: z.boolean().optional(),
  }),
  actorId: (actor) => actor.userId,
  tenantOf: {
    organizationId: (actor) =>
      actor.support === true ? tenancy.bypass : actor.organizationId,
  },
});
type Ctx = UseCase.Ctx<typeof Family>;

/**
 * One field per way to set one: `number` by the create override, `search`
 * by the hook, `status` by its default and `closedAt` by a repo write.
 */
const Tickets = collection('tickets', {
  schema: z
    .object({
      title: z.string().min(1),
      priority: z.int().default(1),
      number: z.int(),
      search: z.string(),
      status: z.enum(['draft', 'closed']).default('draft'),
      closedAt: z.string().optional(),
    })
    .refine((ticket) => ticket.priority <= ticket.number + 10, {
      path: ['priority'],
      error: 'Too urgent',
    }),
  tenant: 'organizationId',
  indexes: [{ fields: { organizationId: 1, number: 1 }, unique: true }],
  serverFields: ['number', 'search', 'status', 'closedAt'],
}).hooks({
  // Rebuilt from the client's fields, as a hook may: the rest are kept.
  beforeChange: ({ data }) => ({
    title: data.title,
    priority: data.priority,
    search: data.title.toLowerCase(),
  }),
});

type Tickets = typeof Tickets;

class CreateTicket extends Family('tickets.create', { collection: Tickets }) {
  constructor(
    private readonly deps: {
      transaction: Transaction<
        { tickets: Repo<Tickets> },
        {
          tickets: {
            create: (
              ctx: Ctx,
              input: CreateInput<Tickets>,
              server: { number: number },
            ) => Promise<Doc<Tickets>>;
          };
        }
      >;
      seen: unknown[];
    },
  ) {
    super();
  }

  async execute(ctx: Ctx, input: CreateInput<Tickets>): Promise<Doc<Tickets>> {
    this.deps.seen.push(input);
    const data = Tickets.clientInput.parse(input);
    const scope = await ctx.access.scope(Tickets, 'create', data);
    return this.deps.transaction(async ({ repos: { tickets }, generated }) => {
      const number = await tickets.next('number', scope);
      return generated.tickets.create(ctx, data, { number });
    });
  }
}

const open = {
  read: () => true,
  create: () => true,
  update: () => true,
  delete: () => true,
};

function setup() {
  const store = new MemoryStore();
  const published: object[] = [];
  // What create's access function and the override were given.
  const asked: unknown[] = [];
  const seen: unknown[] = [];
  const definition = framework({ family: Family }).collection(Tickets, {
    access: {
      ...open,
      create: ({ data }) => {
        expectTypeOf(data).toEqualTypeOf<{
          title: string;
          priority: number;
        }>();
        asked.push(data);
        return true;
      },
    },
    overrides: { create: CreateTicket },
  });
  const built = definition.build({
    store,
    events: {
      async publish(event: object) {
        published.push(event);
      },
    },
    overrides: ({ transaction }) => ({
      tickets: { create: new CreateTicket({ transaction, seen }) },
    }),
  });
  const as = (organizationId: string) =>
    createLocalClient(built.app, {
      context: {
        actor: { userId: 'u1', organizationId },
        logger: new NoopLogger(),
      },
    });
  const { contract } = definition;
  return { ...built, contract, store, published, asked, seen, as };
}

/** What a client with no types could send: every server field too. */
const forged = {
  title: 'Printer',
  number: 99,
  search: 'forged',
  status: 'closed' as const,
  closedAt: 'now',
};

describe('create', () => {
  it('sets each field its own way: an override, the hook and a default', async () => {
    const { as, published } = setup();
    const ticket = await as('o1').tickets.create({ title: 'Printer' });
    expect(ticket).toMatchObject({
      title: 'Printer',
      priority: 1,
      number: 1,
      search: 'printer',
      status: 'draft',
    });
    expect(ticket).not.toHaveProperty('closedAt');
    expect(published).toMatchObject([{ payload: { doc: ticket } }]);
  });

  it('drops the ones a client sends, for access, the hook and the store', async () => {
    const { as, asked, seen, context, useCases } = setup();
    const ticket = await as('o1').tickets.create(forged);
    expect(asked).toEqual([{ title: 'Printer', priority: 1 }]);
    expect(ticket).toMatchObject({
      number: 1,
      search: 'printer',
      status: 'draft',
    });
    expect(ticket).not.toHaveProperty('closedAt');

    // ts-pf parsed what the override received. A direct caller's input
    // reaches it as it was sent, so it must not be spread into the server
    // values: they are an argument of their own.
    expect(seen).toEqual([{ title: 'Printer', priority: 1 }]);
    const direct = await useCases.tickets.create.execute(
      context({
        actor: { userId: 'u1', organizationId: 'o1' },
        logger: new NoopLogger(),
      }),
      forged,
    );
    expect(direct).toMatchObject({ number: 2, status: 'draft' });
    expect(direct).not.toHaveProperty('closedAt');
    expect(seen[1]).toEqual(forged);
  });

  it('asks access once, with parsed data, when the caller is direct', async () => {
    const { context, useCases, asked, seen } = setup();
    const created = await useCases.tickets.create.execute(
      context({
        actor: { userId: 'u1', organizationId: 'o1' },
        logger: new NoopLogger(),
      }),
      forged,
    );
    // The override gets the raw object, and access never does.
    expect(seen).toEqual([forged]);
    expect(asked).toEqual([{ title: 'Printer', priority: 1 }]);
    expect(created).toMatchObject({ number: 1, status: 'draft' });
    expect(created.closedAt).toBeUndefined();
  });

  it('stores what access approved, when a second parse would change it', async () => {
    const Files = collection('files', {
      schema: z.object({
        // Takes one mark off, so each parse gives another value.
        path: z.string().overwrite((path) => path.replace(/^[-~]/, '')),
        code: z.string().default('a'),
      }),
      serverFields: ['code'],
    });
    type Files = typeof Files;
    class CreateFile extends Family('files.create', { collection: Files }) {
      constructor(
        private readonly create: (
          ctx: Ctx,
          input: CreateInput<Files>,
        ) => Promise<Doc<Files>>,
      ) {
        super();
      }
      async execute(ctx: Ctx, input: CreateInput<Files>): Promise<Doc<Files>> {
        return this.create(ctx, { path: input.path.replace('home', '~~') });
      }
    }
    const asked: string[] = [];
    const { app } = framework({ family: Family })
      .collection(Files, {
        access: {
          ...open,
          create: ({ data }) => {
            asked.push(data.path);
            return !data.path.startsWith('~');
          },
        },
        overrides: { create: CreateFile },
      })
      .build({
        store: new MemoryStore(),
        events: noSubscribers,
        overrides: ({ generated }) => ({
          files: { create: new CreateFile(generated.files.create) },
        }),
      });
    const client = createLocalClient(app, {
      context: {
        actor: { userId: 'u1', organizationId: 'o1' },
        logger: new NoopLogger(),
      },
    });
    const file = await client.files.create({ path: '----x' });
    expect(file).toMatchObject({ path: asked.at(-1), code: 'a' });
    expect(file.path).toBe('--x');
    // Create's body parses the override's `~~` to `~`, which access refuses.
    expect(await asResult(client.files.create({ path: 'home' }))).toMatchObject(
      { ok: false, error: { code: 'FORBIDDEN' } },
    );
    expect(asked.at(-1)).toBe('~');
  });

  it('runs an object-level refinement on the whole document, as VALIDATION', async () => {
    const { as, repos, published } = setup();
    const refused = await asResult(
      as('o1').tickets.create({ title: 'Printer', priority: 12 }),
    );
    expect(refused).toMatchObject({
      ok: false,
      error: {
        code: 'VALIDATION',
        data: { issues: [{ path: ['priority'], message: 'Too urgent' }] },
      },
    });
    expect(published).toEqual([]);
    // The transaction gave the number back.
    const scope = tenancy.scope(Tickets, 'o1');
    expect(await repos.tickets.next('number', scope)).toBe(1);
  });

  it('numbers each tenant apart, with no two the same', async () => {
    const { as } = setup();
    const create = (organizationId: string) =>
      as(organizationId).tickets.create({ title: 'Printer' });
    const tickets = await Promise.all([
      create('o1'),
      create('o2'),
      create('o1'),
      create('o1'),
      create('o2'),
    ]);
    const numbers = (organizationId: string) =>
      tickets
        .filter((ticket) => ticket.organizationId === organizationId)
        .map((ticket) => ticket.number)
        .sort();
    expect(numbers('o1')).toEqual([1, 2, 3]);
    expect(numbers('o2')).toEqual([1, 2]);
  });
});

describe('update', () => {
  it('drops the ones a client sends, and keeps the stored ones the hook leaves out', async () => {
    const { as, repos } = setup();
    const client = as('o1');
    const { id } = await client.tickets.create({ title: 'Printer' });
    await repos.tickets.update(
      id,
      { status: 'closed', closedAt: 'today' },
      unscoped,
    );
    const updated = await client.tickets.update({
      ...forged,
      id,
      title: 'Scanner',
    });
    expect(updated).toMatchObject({
      title: 'Scanner',
      number: 1,
      search: 'scanner',
      status: 'closed',
      closedAt: 'today',
    });
  });

  it('cannot clear an optional one with null', async () => {
    const { as, repos } = setup();
    const client = as('o1');
    const { id } = await client.tickets.create({ title: 'Printer' });
    await repos.tickets.update(id, { closedAt: 'today' }, unscoped);
    const patch = { id, title: 'Printer', closedAt: null };
    expect(await client.tickets.update(patch)).toMatchObject({
      closedAt: 'today',
    });
  });

  it('clears a stored null, which no client can send', async () => {
    const { as, store } = setup();
    const client = as('o1');
    const { id } = await client.tickets.create({ title: 'Printer' });
    await store.update('tickets', id, { closedAt: null });
    await client.tickets.update({ id, title: 'Scanner' });
    const stored = await store.get('tickets', id);
    expect(stored).toMatchObject({ title: 'Scanner', number: 1 });
    expect(stored).not.toHaveProperty('closedAt');
  });

  it('is a plain error when a stored document has no value for one', async () => {
    const { as, repos, store } = setup();
    const { id } = await repos.tickets.insert(
      { title: 'Printer', number: 1, search: '' },
      tenancy.scope(Tickets, 'o1'),
    );
    await store.update('tickets', id, { number: undefined });
    await expect(as('o1').tickets.update({ id, title: 'B' })).rejects.toThrow(
      'tickets.number is a server field, and its value is missing. Fix the stored document with a migration or a repo write.',
    );
  });
});

describe('reads', () => {
  it('filters, sorts and counts by them', async () => {
    const { as } = setup();
    const client = as('o1');
    for (const title of ['A', 'B', 'C']) await client.tickets.create({ title });
    const page = await client.tickets.find({
      where: { number: { gte: 2 } },
      sort: ['-number'],
    });
    expect(page.docs.map((ticket) => ticket.number)).toEqual([3, 2]);
    expect(
      (await client.tickets.countBy({ field: 'status' })).groups,
    ).toMatchObject([{ key: 'draft', count: 3 }]);
  });
});

describe('a collection without an override', () => {
  const Memos = collection('memos', {
    schema: z.object({
      title: z.string(),
      slug: z.string(),
      views: z.int().default(0),
    }),
    serverFields: ['slug', 'views'],
  });
  const build = (Memo: typeof Memos) => {
    const built = framework({ family: Family })
      .collection(Memo, { access: open })
      .build({ store: new MemoryStore(), events: noSubscribers });
    const client = createLocalClient(built.app, {
      context: {
        actor: { userId: 'u1', organizationId: 'o1' },
        logger: new NoopLogger(),
      },
    });
    return { ...built, client };
  };

  it('takes them from the hook and a default', async () => {
    const { client } = build(
      Memos.hooks({
        beforeChange: ({ data, operation }) =>
          operation === 'create'
            ? { ...data, slug: data.title.toLowerCase() }
            : data,
      }),
    );
    const memo = await client.memos.create({ title: 'Hello' });
    expect(memo).toMatchObject({ title: 'Hello', slug: 'hello', views: 0 });
    expect(
      await client.memos.update({ id: memo.id, title: 'Bye' }),
    ).toMatchObject({ title: 'Bye', slug: 'hello' });
  });

  it('is a plain error when the hook leaves a required one out', async () => {
    const { client, repos } = build(
      Memos.hooks({ beforeChange: ({ data }) => data }),
    );
    await expect(client.memos.create({ title: 'A' })).rejects.toThrow(
      'memos.slug is a server field, and its value is missing',
    );
    expect(await repos.memos.count({}, unscoped)).toBe(0);
  });

  it('does not build when nothing can set a required one', () => {
    expect(() =>
      framework({ family: Family }).collection(Memos, { access: open }),
    ).toThrow(
      'memos exposes create, and nothing sets its server field "slug"; override create, set it in beforeChange, or give it a default',
    );
    expect(() =>
      framework({ family: Family }).collection(Memos, {
        access: { read: () => true },
        operations: ['get'],
      }),
    ).not.toThrow();
  });

  it('keeps the hook’s argument and a default on a repo insert', async () => {
    const { repos } = build(Memos.hooks({ beforeChange: ({ data }) => data }));
    expect(
      await repos.memos.insert({ title: 'A', slug: 'a' }, unscoped),
    ).toMatchObject({ slug: 'a', views: 0 });
    // @ts-expect-error a trusted write needs the required ones
    await expect(repos.memos.insert({ title: 'A' }, unscoped)).rejects.toThrow(
      'Validation failed',
    );
  });
});

describe('the server values of a generated create', () => {
  it('are refused when they are not server fields', async () => {
    class CreateMemo extends Family('memos.create', { collection: Memos }) {
      constructor(
        private readonly deps: {
          create: (
            ctx: Ctx,
            input: CreateInput<typeof Memos>,
            server: { slug: string },
          ) => Promise<Doc<typeof Memos>>;
        },
      ) {
        super();
      }
      async execute(
        ctx: Ctx,
        input: CreateInput<typeof Memos>,
      ): Promise<Doc<typeof Memos>> {
        const server = { slug: 'a', title: 'Not a server field' };
        return this.deps.create(ctx, input, server);
      }
    }
    const { context, useCases } = framework({ family: Family })
      .collection(Memos, { access: open, overrides: { create: CreateMemo } })
      .build({
        store: new MemoryStore(),
        events: noSubscribers,
        overrides: ({ generated }) => {
          expectTypeOf(generated.memos.create)
            .parameter(2)
            .toEqualTypeOf<{ readonly slug?: string } | undefined>();
          return {
            memos: {
              create: new CreateMemo({ create: generated.memos.create }),
            },
          };
        },
      });
    await expect(
      useCases.memos.create.execute(
        context({
          actor: { userId: 'u1', organizationId: 'o1' },
          logger: new NoopLogger(),
        }),
        { title: 'A' },
      ),
    ).rejects.toThrow(
      'memos.create was given "title" as a server value, which is not one of its serverFields',
    );
  });

  const Memos = collection('memos', {
    schema: z.object({ title: z.string(), slug: z.string() }),
    serverFields: ['slug'],
  });

  it('are not an argument without serverFields', () => {
    const Plain = collection('plain', { schema: z.object({ a: z.string() }) });
    class CreatePlain extends Family('plain.create', { collection: Plain }) {
      async execute(): Promise<Doc<typeof Plain>> {
        throw new Error('not called');
      }
    }
    framework({ family: Family })
      .collection(Plain, { access: open, overrides: { create: CreatePlain } })
      .build({
        store: new MemoryStore(),
        events: noSubscribers,
        overrides: ({ generated }) => {
          expectTypeOf(generated.plain.create).parameters.toEqualTypeOf<
            [ctx: Ctx, input: { a: string }]
          >();
          return { plain: { create: new CreatePlain() } };
        },
      });
  });
});

describe('Repo.next', () => {
  const Labels = collection('labels', {
    schema: z.object({ name: z.string(), rank: z.int() }),
    serverFields: ['rank'],
  });

  it('counts a global collection once, under any scope', async () => {
    const { repos } = framework({ family: Family })
      .collection(Labels, { access: { read: () => true }, operations: [] })
      .build({ store: new MemoryStore(), events: noSubscribers });
    expect(await repos.labels.next('rank', unscoped)).toBe(1);
    expect(await repos.labels.next('rank', unscoped)).toBe(2);
    await expect(
      // @ts-expect-error name is not a server field
      repos.labels.next('name', unscoped),
    ).rejects.toThrow(
      '"name" is not in the serverFields of labels, so it has no sequence',
    );
  });

  it('needs a scope with a tenant on a tenanted collection, for it', async () => {
    const { repos } = setup();
    await expect(
      // @ts-expect-error a tenanted collection counts for one tenant
      repos.tickets.next('number', unscoped),
    ).rejects.toThrow(
      '"tickets" is tenanted, so next needs a scope with a tenant, such as tenancy.scope()',
    );
    await expect(
      // @ts-expect-error another collection's scope
      repos.tickets.next('number', tenancy.scope(OtherTickets, 'o1')),
    ).rejects.toThrow('other_tickets');
  });

  const OtherTickets = collection('other_tickets', {
    schema: z.object({ title: z.string() }),
    tenant: 'organizationId',
  });

  it('is refused under a bypass scope, which has no tenant', async () => {
    const scopes: unknown[] = [];
    class NextTicket extends Family('tickets.reserve', {
      collection: Tickets,
      input: z.object({}),
      output: z.object({ number: z.int() }),
      summary: 'Reserve a number.',
      effect: 'write',
    }) {
      constructor(private readonly tickets: Repo<Tickets>) {
        super();
      }
      async execute(ctx: Ctx, _input: object) {
        const scope = await ctx.access.scope(Tickets, 'reserve');
        scopes.push(scope);
        return { number: await this.tickets.next('number', scope) };
      }
    }
    const { context, useCases } = framework({ family: Family })
      .collection(Tickets, {
        access: { read: () => true, reserve: () => true },
        operations: ['get'],
        methods: { reserve: NextTicket },
      })
      .build({
        store: new MemoryStore(),
        events: noSubscribers,
        methods: ({ repos }) => ({
          tickets: { reserve: new NextTicket(repos.tickets) },
        }),
      });
    const actor = { userId: 'u1', organizationId: 'o1' };
    const logger = new NoopLogger();
    expect(
      await useCases.tickets.reserve.execute(context({ actor, logger }), {}),
    ).toEqual({
      number: 1,
    });
    await expect(
      useCases.tickets.reserve.execute(
        context({ actor: { ...actor, support: true }, logger }),
        {},
      ),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });
    expect(scopes).toHaveLength(2);
  });
});

describe('a server field', () => {
  it('reaches the hook with the override’s value, and undefined removes it', async () => {
    const Jobs = collection('jobs', {
      schema: z.object({
        title: z.string(),
        code: z.string(),
        note: z.string().optional(),
        state: z.string().default('new'),
      }),
      serverFields: ['code', 'note', 'state'],
    });
    type Jobs = typeof Jobs;
    const seen: unknown[] = [];
    const Hooked = Jobs.hooks({
      beforeChange: ({ data, operation }) => {
        seen.push({ ...data });
        return operation === 'create'
          ? { ...data, code: `${data.code}!` }
          : { ...data, note: undefined };
      },
    });
    class CreateJob extends Family('jobs.create', { collection: Hooked }) {
      constructor(
        private readonly create: (
          ctx: Ctx,
          input: CreateInput<Jobs>,
          server: { code: string; note: string; state?: undefined },
        ) => Promise<Doc<Jobs>>,
      ) {
        super();
      }
      async execute(ctx: Ctx, input: CreateInput<Jobs>): Promise<Doc<Jobs>> {
        const server = { code: 'a', note: 'b', state: undefined };
        return this.create(ctx, input, server);
      }
    }
    const { app } = framework({ family: Family })
      .collection(Hooked, { access: open, overrides: { create: CreateJob } })
      .build({
        store: new MemoryStore(),
        events: noSubscribers,
        overrides: ({ generated }) => ({
          jobs: { create: new CreateJob(generated.jobs.create) },
        }),
      });
    const client = createLocalClient(app, {
      context: {
        actor: { userId: 'u1', organizationId: 'o1' },
        logger: new NoopLogger(),
      },
    });
    const job = await client.jobs.create({ title: 'A' });
    // Before defaults, so an undefined value is as good as none.
    expect(seen).toEqual([{ title: 'A', code: 'a', note: 'b' }]);
    expect(job).toMatchObject({ code: 'a!', note: 'b', state: 'new' });
    const updated = await client.jobs.update({ id: job.id, title: 'B' });
    expect(updated).toMatchObject({ code: 'a!', state: 'new' });
    expect(updated.note).toBeUndefined();
  });

  it('stays when the hook deletes it from its data', async () => {
    const Codes = collection('codes', {
      schema: z.object({ name: z.string(), code: z.string().default('a') }),
      serverFields: ['code'],
    }).hooks({
      beforeChange: ({ data }) => {
        Reflect.deleteProperty(data, 'code');
        return data;
      },
    });
    const { app } = framework({ family: Family })
      .collection(Codes, { access: open })
      .build({ store: new MemoryStore(), events: noSubscribers });
    const client = createLocalClient(app, {
      context: {
        actor: { userId: 'u1', organizationId: 'o1' },
        logger: new NoopLogger(),
      },
    });
    const { id } = await client.codes.create({ name: 'A' });
    expect(await client.codes.update({ id, name: 'B' })).toMatchObject({
      name: 'B',
      code: 'a',
    });
  });

  it('with an invalid value is a plain error that does not show the value', async () => {
    const Keys = collection('keys', {
      schema: z.object({ name: z.string(), hash: z.string().min(20) }),
      serverFields: ['hash'],
    }).hooks({ beforeChange: ({ data }) => ({ ...data, hash: 'secret' }) });
    const { app } = framework({ family: Family })
      .collection(Keys, { access: open })
      .build({ store: new MemoryStore(), events: noSubscribers });
    const error = await createLocalClient(app, {
      context: {
        actor: { userId: 'u1', organizationId: 'o1' },
        logger: new NoopLogger(),
      },
    })
      .keys.create({ name: 'A' })
      .catch((thrown: unknown) => thrown);
    expect(String(error)).toContain(
      'keys.hash is a server field, and its value is invalid',
    );
    expect(String(error)).not.toContain('secret');
  });

  it('may be maskable too, so only some callers read it', async () => {
    const Notes = collection('notes', {
      schema: z.object({ text: z.string(), score: z.int().default(5) }),
      maskable: ['score'],
      serverFields: ['score'],
    });
    const { app, context, repos, useCases } = framework({ family: Family })
      .collection(Notes, {
        access: open,
        fields: { score: { read: ({ actor }) => actor.support === true } },
      })
      .build({ store: new MemoryStore(), events: noSubscribers });
    const as = (support: boolean) =>
      createLocalClient(app, {
        context: {
          actor: { userId: 'u1', organizationId: 'o1', support },
          logger: new NoopLogger(),
        },
      });
    const note = await as(false).notes.create({ text: 'A' });
    expect(note).not.toHaveProperty('score');
    expect(await as(true).notes.get({ id: note.id })).toMatchObject({
      score: 5,
    });
    // A client's is dropped before the guard. A direct call's is refused as
    // any withheld field is: an override of update would get the raw patch.
    const patch = { id: note.id, text: 'B', score: 9 };
    expect(await as(false).notes.update(patch)).toMatchObject({ text: 'B' });
    await expect(
      useCases.notes.update.execute(
        context({
          actor: { userId: 'u1', organizationId: 'o1' },
          logger: new NoopLogger(),
        }),
        { ...patch, text: 'C' },
      ),
    ).rejects.toMatchObject({ code: 'VALIDATION' });
    expect(await repos.notes.get(note.id, unscoped)).toMatchObject({
      text: 'B',
      score: 5,
    });
  });
});

describe('the definition', () => {
  it('refuses a name that is not a field, or is named twice', () => {
    const schema = z.object({ title: z.string() });
    expect(() =>
      // @ts-expect-error not a field
      collection('notes', { schema, serverFields: ['number'] }),
    ).toThrow(
      'serverFields "number" is not a field of notes, or is named twice',
    );
    expect(() =>
      collection('notes', { schema, serverFields: ['title', 'title'] }),
    ).toThrow(
      'serverFields "title" is not a field of notes, or is named twice',
    );
  });

  it('keeps its schema as the client input when there are none', () => {
    const schema = z.object({ title: z.string() });
    const Notes = collection('notes', { schema });
    expect(Notes.clientInput).toBe(schema);
    expectTypeOf(Notes.clientInput).toEqualTypeOf(schema);
    expectTypeOf(Notes).toExtend<AnyCollection>();
    expectTypeOf(Tickets).toExtend<AnyCollection>();
  });
});

describe('the contract and the catalog', () => {
  it('have them in output, and not in input', () => {
    const { contract } = setup();
    type Inputs = InferContractInputs<typeof contract>['tickets'];
    expectTypeOf<Inputs['create']>().toEqualTypeOf<{
      title: string;
      priority?: number | undefined;
    }>();
    expectTypeOf<CreateInput<Tickets>>().toEqualTypeOf<Inputs['create']>();
    expectTypeOf<UpdateInput<Tickets>>().not.toHaveProperty('number');
    expectTypeOf<UpdateInput<Tickets>>().toHaveProperty('priority');
    expectTypeOf<Doc<Tickets>['number']>().toEqualTypeOf<number>();

    const { procedures } = catalog(contract);
    const keysOf = (key: string, side: 'input' | 'output') => {
      const schema = procedures.find((found) => found.key === key)?.[side];
      if (schema?.kind !== 'json') throw new Error(`no JSON ${side}: ${key}`);
      return Object.keys(Object(schema.jsonSchema.properties));
    };
    expect(keysOf('tickets/create', 'input')).toEqual(['title', 'priority']);
    expect(keysOf('tickets/update', 'input').sort()).toEqual([
      'id',
      'priority',
      'title',
    ]);
    expect(keysOf('tickets/get', 'output')).toEqual(
      expect.arrayContaining(['number', 'search', 'status', 'closedAt']),
    );
  });
});
