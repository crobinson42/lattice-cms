import { MemoryLogger } from '@hexok/logger';
import { catalog } from '@ts-pf/docs';
import { all, createToolkit } from '@ts-pf/mcp';
import { createLocalClient } from '@ts-pf/server';
import { FetchHandler } from '@ts-pf/server-http';
import type { UseCase } from 'hexok';
import { describe, expect, expectTypeOf, it } from 'vitest';
import { z } from 'zod';
import {
  AppUseCase,
  actor,
  allowAll,
  callContext,
} from './fixtures/context.js';
import {
  type Action,
  type CallContext,
  collection,
  type Doc,
  framework,
  MemoryStore,
  many,
  type Repo,
  ref,
  unscoped,
} from './index.js';

const read = () => true;

const People = collection('people', {
  schema: z.object({ name: z.string() }),
  relations: { tags: many('tags', { through: 'person_tags' }) },
});
const Tags = collection('tags', { schema: z.object({ name: z.string() }) });
// Nothing exposed, and no methods: only the server uses it.
const Emails = collection('emails', {
  schema: z.object({
    address: z.string(),
    personId: ref('people', { onDelete: 'cascade' }),
  }),
});
// Nothing exposed but a method.
const Files = collection('files', {
  schema: z.object({ name: z.string(), emailId: ref('emails').optional() }),
});
const Orders = collection('orders', {
  schema: z.object({
    personId: ref('people'),
    fileId: ref('files'),
    emailId: ref('emails'),
  }),
});

class OpenFile extends AppUseCase('files.open', {
  collection: Files,
  input: z.object({ id: z.string() }),
  output: z.object({ name: z.string().nullable() }),
  summary: 'Open a file by its id.',
  effect: 'read',
}) {
  constructor(private readonly deps: { files: Repo<typeof Files> }) {
    super();
  }

  async execute(
    ctx: UseCase.Ctx<typeof AppUseCase>,
    input: { id: string },
  ): Promise<{ name: string | null }> {
    const scope = await ctx.access.scope(Files, 'open');
    const file = await this.deps.files.get(input.id, scope);
    return { name: file?.name ?? null };
  }
}

/** Adds a tag through its repo: tags expose no generated create. */
class AddTag extends AppUseCase('tags.add', {
  collection: Tags,
  input: z.object({ name: z.string() }),
  output: z.object({ id: z.string() }),
  summary: 'Add a tag.',
  effect: 'write',
}) {
  constructor(private readonly deps: { tags: Repo<typeof Tags> }) {
    super();
  }

  async execute(
    ctx: UseCase.Ctx<typeof AppUseCase>,
    input: { name: string },
  ): Promise<{ id: string }> {
    // The create rule, though tags list no create (0066).
    const scope = await ctx.access.scope(Tags, 'create', input);
    const tag = await this.deps.tags.insert(input, scope);
    return { id: tag.id };
  }
}

class CreatePerson extends AppUseCase('people.create', {
  collection: People,
}) {
  async execute(
    _ctx: UseCase.Ctx<typeof AppUseCase>,
    _input: { name: string },
  ): Promise<Doc<typeof People>> {
    throw new Error('not called');
  }
}

class ListTags extends AppUseCase('people.tags.list', { collection: People }) {
  async execute(
    _ctx: UseCase.Ctx<typeof AppUseCase>,
    _input: z.output<typeof People.relations.tags.list.input>,
  ): Promise<z.output<typeof People.relations.tags.list.output>> {
    throw new Error('not called');
  }
}

class SetTags extends AppUseCase('people.tags.set', { collection: People }) {
  async execute(
    _ctx: UseCase.Ctx<typeof AppUseCase>,
    _input: z.output<typeof People.relations.tags.set.input>,
  ): Promise<z.output<typeof People.relations.tags.set.output>> {
    throw new Error('not called');
  }
}

const definition = framework({ family: AppUseCase })
  .collection(People, {
    access: { read, delete: () => true },
    operations: ['delete', 'get'],
  })
  .collection(Tags, { access: allowAll })
  .collection(Emails, { access: { read }, operations: [] })
  .collection(Files, {
    access: { read, open: () => true },
    operations: [],
    methods: { open: OpenFile },
  })
  .collection(Orders, { access: { read }, operations: ['get'] });

function setup() {
  const published: unknown[] = [];
  const built = definition.build({
    store: new MemoryStore(),
    events: {
      async publish(event: object) {
        if ('token' in event) published.push(event.token);
      },
    },
    methods: ({ repos }) => ({
      files: { open: new OpenFile({ files: repos.files }) },
    }),
  });
  const client = createLocalClient(built.app, { context: callContext() });
  return { ...built, client, published };
}

/** Statements the compiler checks and the test never runs. */
function typeOnly(_statements: () => unknown): void {}

describe('operations', () => {
  it('exposes the listed operations, the relation operations they carry, and the methods', () => {
    const { contract } = definition;
    expect(Object.keys(contract)).toEqual([
      'people',
      'tags',
      'files',
      'orders',
    ]);
    expect(Object.keys(contract.people)).toEqual(['get', 'delete', 'tags']);
    expect(Object.keys(contract.people.tags)).toEqual(['list']);
    expect(Object.keys(contract.files)).toEqual(['open']);
    expect(Object.keys(contract.tags)).toHaveLength(7);

    expectTypeOf<Exclude<keyof typeof contract, '~pf'>>().toEqualTypeOf<
      'people' | 'tags' | 'files' | 'orders'
    >();
    expectTypeOf<keyof typeof contract.people>().toEqualTypeOf<
      'get' | 'delete' | 'tags'
    >();
    expectTypeOf<keyof typeof contract.people.tags>().toEqualTypeOf<'list'>();
    expectTypeOf<keyof typeof contract.files>().toEqualTypeOf<'open'>();
    expectTypeOf<keyof typeof contract.tags>().toEqualTypeOf<
      'find' | 'count' | 'countBy' | 'get' | 'create' | 'update' | 'delete'
    >();
  });

  it('exposes a relation with the operation whose access it runs', () => {
    const app = framework({ family: AppUseCase });
    const both = app
      .collection(People, { access: {}, operations: ['update', 'get'] })
      .collection(Tags, { access: {} }).contract.people;
    expect(Object.keys(both.tags)).toEqual(['list', 'set']);
    expectTypeOf<keyof typeof both.tags>().toEqualTypeOf<'list' | 'set'>();

    const updating = app
      .collection(People, { access: {}, operations: ['update'] })
      .collection(Tags, { access: {} }).contract.people;
    expect(Object.keys(updating.tags)).toEqual(['set']);
    expectTypeOf<keyof typeof updating.tags>().toEqualTypeOf<'set'>();

    const neither = app
      .collection(People, { access: {}, operations: ['find', 'delete'] })
      .collection(Tags, { access: {} }).contract.people;
    expect(Object.keys(neither)).toEqual(['find', 'delete']);
    expectTypeOf<keyof typeof neither>().toEqualTypeOf<'find' | 'delete'>();
  });

  it('leaves the rest out of the catalog and the MCP tools', () => {
    const keys = catalog(definition.contract, { prefix: '/rpc' })
      .procedures.map(({ key }) => key)
      .filter((key) => !key.startsWith('tags'));
    expect(keys.sort()).toEqual([
      'files/open',
      'orders/get',
      'people/delete',
      'people/get',
      'people/tags/list',
    ]);
    const tools = Object.keys(all(createToolkit(definition.contract)));
    expect(tools.filter((name) => !name.startsWith('tags'))).toHaveLength(5);
  });

  it('answers as if an unlisted operation did not exist', async () => {
    const { app, client, useCases } = setup();
    const http = new FetchHandler(app);
    const logger = new MemoryLogger();
    let contexts = 0;
    const call = async (path: string) => {
      const result = await http.handle(
        new Request(`http://localhost/rpc/${path}`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ input: {} }),
        }),
        {
          prefix: '/rpc',
          context: (): CallContext<typeof actor> => {
            contexts += 1;
            return { actor, logger };
          },
        },
      );
      if (!result.matched) throw new Error('no route');
      return {
        status: result.response.status,
        body: await result.response.json(),
      };
    };

    const unknown = await call('people/nope');
    expect(unknown.status).toBe(404);
    expect(await call('people/create')).toEqual(unknown);
    expect(await call('people/tags/set')).toEqual(unknown);
    expect(await call('emails/find')).toEqual(unknown);
    expect(contexts).toBe(0);

    expect(client.people).not.toHaveProperty('create');
    expect(client).not.toHaveProperty('emails');
    expect(Object.keys(useCases)).toEqual(Object.keys(definition.contract));
    expect(Object.keys(useCases.people)).toEqual(['get', 'delete', 'tags']);
    expectTypeOf<keyof typeof useCases>().toEqualTypeOf<
      'people' | 'tags' | 'files' | 'orders'
    >();
    typeOnly(() => [
      // @ts-expect-error people does not expose create
      client.people.create,
      // @ts-expect-error people.tags does not expose set
      client.people.tags.set,
      // @ts-expect-error emails exposes nothing
      client.emails,
      // @ts-expect-error people does not expose create
      useCases.people.create,
    ]);
  });

  it('keeps repos, method scopes, populated refs and cascades', async () => {
    const { repos, client, published } = setup();
    const person = await repos.people.insert({ name: 'Ada' }, unscoped);
    const email = await repos.emails.insert(
      { address: 'a@example.com', personId: person.id },
      unscoped,
    );
    const file = await repos.files.insert({ name: 'cv.pdf' }, unscoped);
    const order = await repos.orders.insert(
      { personId: person.id, fileId: file.id, emailId: email.id },
      unscoped,
    );

    expect(await client.files.open({ id: file.id })).toEqual({
      name: 'cv.pdf',
    });
    // No target lists find, and emails has no slice at all: `read` decides.
    const populated = await client.orders.get({
      id: order.id,
      populate: ['personId', 'fileId', 'emailId'],
    });
    expect(populated.personId).toMatchObject({ name: 'Ada' });
    expect(populated.fileId).toMatchObject({ name: 'cv.pdf' });
    expect(populated.emailId).toMatchObject({ address: 'a@example.com' });

    await repos.orders.remove(order.id, unscoped);
    await client.people.delete({ id: person.id });
    expect(await repos.emails.get(email.id, unscoped)).toBeNull();
    expect(published).toEqual(
      expect.arrayContaining(['emails.deleted', 'people.deleted']),
    );
  });

  it('refuses only an override of an operation it hides', () => {
    const app = framework({ family: AppUseCase });
    // Not a relation operation, so no list hides it.
    const tags = { set: SetTags, other: SetTags };
    expect(() =>
      app.collection(People, { access: {}, overrides: { tags } }),
    ).not.toThrow();
  });

  it('refuses at definition what JavaScript or a cast let through', () => {
    const app = framework({ family: AppUseCase });
    expect(() =>
      app.collection(Tags, {
        access: {},
        // @ts-expect-error "list" is not a generated operation
        operations: ['list'],
      }),
    ).toThrow('"tags" lists "list", which is not a generated operation');
    expect(() =>
      // @ts-expect-error people overrides "create", which its operations do not expose
      app.collection(People, {
        access: {},
        operations: ['get'],
        overrides: { create: CreatePerson },
      }),
    ).toThrow('people overrides "create", which its operations do not expose');
    expect(() =>
      // @ts-expect-error people overrides "tags.set", which its operations do not expose
      app.collection(People, {
        access: {},
        operations: ['get'],
        overrides: { tags: { set: SetTags } },
      }),
    ).toThrow(
      'people overrides "tags.set", which its operations do not expose',
    );
    expect(() =>
      // @ts-expect-error people overrides "tags.list", which its operations do not expose
      app.collection(People, {
        access: {},
        operations: ['update'],
        overrides: { tags: { list: ListTags } },
      }),
    ).toThrow(
      'people overrides "tags.list", which its operations do not expose',
    );
  });
});

describe('testing access and masking without find', () => {
  const Staff = collection('staff', {
    schema: z.object({
      name: z.string(),
      listed: z.boolean(),
      salary: z.number(),
    }),
    maskable: ['salary'],
  });

  class Search extends AppUseCase('staff.search', {
    collection: Staff,
    input: z.object({}),
    output: z.object({ docs: z.array(Staff.clientOutput) }),
    summary: 'Search the listed staff.',
    effect: 'read',
  }) {
    constructor(private readonly staff: Repo<typeof Staff>) {
      super();
    }

    async execute(
      ctx: UseCase.Ctx<typeof AppUseCase>,
    ): Promise<{ docs: Doc<typeof Staff>[] }> {
      const scope = await ctx.access.scope(Staff, 'search');
      const { docs } = await this.staff.find({ sort: ['name'] }, scope);
      return { docs };
    }
  }

  const { app, repos, context } = framework({ family: AppUseCase })
    .collection(Staff, {
      access: {
        read: () => ({ listed: { eq: true } }),
        // Not read's rule, so a test of one says nothing about the other.
        search: ({ actor: { userId } }) => ({
          and: [{ listed: { eq: true } }, { name: { ne: userId } }],
        }),
      },
      fields: {
        salary: { read: ({ actor: { roles } }) => roles.includes('payroll') },
      },
      operations: ['get'],
      methods: { search: Search },
    })
    .build({
      store: new MemoryStore(),
      events: { async publish(_event: object) {} },
      methods: ({ repos: { staff } }) => ({
        staff: { search: new Search(staff) },
      }),
    });

  it('reads the repo under each action’s scope, and masks through a procedure', async () => {
    const logger = new MemoryLogger();
    const add = (name: string, listed: boolean) =>
      repos.staff.insert({ name, listed, salary: 10 }, unscoped);
    const ada = await add('Ada', true);
    await add('u1', true);
    await add('Zoe', false);

    const visible = async (action: string) => {
      const ctx = context({ actor, logger });
      const scope = await ctx.access.scope(Staff, action);
      const { docs } = await repos.staff.find({ sort: ['name'] }, scope);
      return docs.map(({ name }) => name);
    };
    expect(await visible('read')).toEqual(['Ada', 'u1']);
    expect(await visible('search')).toEqual(['Ada']);

    // The repo returns whole documents: only a procedure masks.
    const asCaller = (roles: string[]) =>
      createLocalClient(app, {
        context: { actor: { ...actor, roles }, logger },
      });
    const clerk = asCaller([]);
    const payroll = asCaller(['payroll']);
    expect(await clerk.staff.get({ id: ada.id })).not.toHaveProperty('salary');
    expect((await clerk.staff.search({})).docs).toEqual([
      expect.not.objectContaining({ salary: 10 }),
    ]);
    expect(await payroll.staff.get({ id: ada.id })).toMatchObject({
      salary: 10,
    });
    expect((await payroll.staff.search({})).docs).toMatchObject([
      { name: 'Ada', salary: 10 },
    ]);
  });
});

describe('access is not exposure (0066)', () => {
  it('a write left out of operations keeps its access rule, which a method’s scope runs', async () => {
    const built = framework({ family: AppUseCase })
      .collection(Tags, {
        access: {
          read,
          create: ({ actor: caller }) => caller.roles.includes('admin'),
          add: () => true,
        },
        operations: ['find'],
        methods: { add: AddTag },
      })
      .build({
        store: new MemoryStore(),
        events: { async publish(_event: object) {} },
        methods: ({ repos }) => ({ tags: { add: new AddTag(repos) } }),
      });
    expect(Object.keys(built.app.tags).sort()).toEqual(['add', 'find']);
    const as = (roles: string[]) =>
      createLocalClient(built.app, {
        context: { ...callContext(), actor: { userId: 'u1', roles } },
      });
    await expect(as([]).tags.add({ name: 'x' })).rejects.toMatchObject({
      code: 'FORBIDDEN',
    });
    const { id } = await as(['admin']).tags.add({ name: 'x' });
    expect(await as([]).tags.find({})).toMatchObject({
      docs: [{ id, name: 'x' }],
    });
  });
});

describe('type errors', () => {
  it('takes an access function for an unlisted write; read is always a key', () => {
    const app = framework({ family: AppUseCase });
    typeOnly(() => [
      // Access is not exposure (0066): a method's scope reads it.
      app.collection(Tags, {
        access: { read, update: () => true },
        operations: ['find'],
      }),
      app.collection(Tags, { access: { create: () => true }, operations: [] }),
      app.collection(Tags, { access: { read }, operations: ['create'] }),
      app.collection(Tags, { access: { read }, operations: [] }),
    ]);
  });

  it('types a shared list of literals, and one spread from it', () => {
    const reads = ['find', 'get'] as const satisfies readonly Action[];
    const Notes = collection('notes', {
      schema: z.object({ title: z.string() }),
    });
    const app = framework({ family: AppUseCase })
      .collection(Tags, { access: { read }, operations: reads })
      .collection(Notes, {
        access: { read, update: () => true },
        operations: [...reads, 'update'],
      });

    expectTypeOf<keyof typeof app.contract.tags>().toEqualTypeOf<
      'find' | 'get'
    >();
    expectTypeOf<keyof typeof app.contract.notes>().toEqualTypeOf<
      'find' | 'get' | 'update'
    >();
    // The README's exposure test.
    const exposed = Object.fromEntries(
      Object.entries(app.contract).map(([slug, slice]) => [
        slug,
        Object.keys(slice).sort(),
      ]),
    );
    expect(exposed).toEqual({
      notes: ['find', 'get', 'update'],
      tags: ['find', 'get'],
    });
    const plain = ['find', 'get'];
    typeOnly(() =>
      framework({ family: AppUseCase }).collection(Tags, {
        access: { read },
        // @ts-expect-error a plain const list is a string[]
        operations: plain,
      }),
    );
    const wide: readonly Action[] = ['find', 'get'];
    const short = Math.random() > 0.5;
    const optional: readonly ['find', 'get'?] = ['find'];
    typeOnly(() => [
      // @ts-expect-error operations must be one literal list
      framework({ family: AppUseCase }).collection(Tags, {
        access: { read },
        operations: wide,
      }),
      // @ts-expect-error operations must be one literal list
      framework({ family: AppUseCase }).collection(Tags, {
        access: { read },
        operations: short ? ['find'] : ['find', 'get'],
      }),
      // @ts-expect-error operations must be one literal list
      framework({ family: AppUseCase }).collection(Tags, {
        access: { read },
        operations: ['find', ...(short ? (['get'] as const) : [])],
      }),
      framework({ family: AppUseCase }).collection(Tags, {
        access: { read },
        // @ts-expect-error an optional element may be undefined, not an Action
        operations: optional,
      }),
    ]);
  });

  it('keeps the actor’s type in access functions beside a list', () => {
    typeOnly(() =>
      framework({ family: AppUseCase }).collection(Tags, {
        access: {
          read: ({ actor: caller }) => {
            expectTypeOf(caller.userId).toEqualTypeOf<string>();
            return { name: { eq: caller.userId } };
          },
        },
        operations: ['find'],
      }),
    );
  });

  it('takes an access object shared by collections, or spread, whatever the list', () => {
    const app = framework({ family: AppUseCase });
    typeOnly(() => [
      app.collection(Tags, { access: allowAll, operations: ['find', 'get'] }),
      app.collection(Tags, {
        access: { ...allowAll },
        operations: ['find', 'get'],
      }),
    ]);
  });

  it('a generic helper’s call beside a list and a method', () => {
    const app = framework({ family: AppUseCase });
    type Caller = { userId: string; roles: string[] };
    const allow =
      <W = never>(rule: (caller: Caller) => boolean | W) =>
      ({ actor: caller }: { readonly actor: Caller }) =>
        rule(caller);
    const methods = { open: OpenFile };
    typeOnly(() => [
      app.collection(Files, {
        access: { read: allow(() => true), open: allow(() => true) },
        operations: ['get'],
        methods,
      }),
      app.collection(Files, {
        access: { create: allow(() => true), open: allow(() => true) },
        operations: ['get'],
        methods,
      }),
      // @ts-expect-error files.open has no access function; it is always FORBIDDEN
      app.collection(Files, {
        access: { read: allow(() => true) },
        operations: ['get'],
        methods,
      }),
    ]);
  });

  it('takes an override of a listed operation, and of one a relation gets from it', () => {
    typeOnly(() => [
      framework({ family: AppUseCase }).collection(People, {
        access: { create: () => true },
        operations: ['create'],
        overrides: { create: CreatePerson },
      }),
      framework({ family: AppUseCase }).collection(People, {
        access: {},
        operations: ['update'],
        overrides: { tags: { set: SetTags } },
      }),
    ]);
  });
});
