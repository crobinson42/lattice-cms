import { isPFError } from '@ts-pf/protocol';
import { createLocalClient } from '@ts-pf/server';
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  expectTypeOf,
  it,
  vi,
} from 'vitest';
import { z } from 'zod';
import { operations } from './collection.js';
import { AppUseCase, allowAll, callContext } from './fixtures/context.js';
import { noSubscribers } from './fixtures/events.js';
import { collection, framework, MemoryStore, unscoped } from './index.js';
import type { FindQuery, Patch, StoredDoc } from './store.js';
import type { AnyWhere } from './where.js';

/** Every call the generated use cases make, in order. */
let calls: string[] = [];

const schema = z.object({
  // The refine records each time the input is validated.
  title: z.string().refine(() => {
    calls.push('validate');
    return true;
  }),
  body: z.string().default(''),
  status: z.enum(['draft', 'published']).default('draft'),
  views: z.number().int().default(0),
  pinned: z.boolean().optional(),
});

const Notes = collection('notes', { schema });

type Note = z.output<typeof Notes.output>;

/** A MemoryStore that records each read and write, and the patches it gets. */
class RecordingStore extends MemoryStore {
  patches: Patch[] = [];

  override async find(query: FindQuery) {
    calls.push('read');
    return super.find(query);
  }
  override async get(collection: string, id: string, where?: AnyWhere) {
    calls.push('read');
    return super.get(collection, id, where);
  }
  override async insert(collection: string, doc: StoredDoc) {
    calls.push('write');
    return super.insert(collection, doc);
  }
  override async update(
    collection: string,
    id: string,
    patch: Patch,
    where?: AnyWhere,
  ) {
    calls.push('write');
    this.patches.push(patch);
    return super.update(collection, id, patch, where);
  }
  override async remove(collection: string, id: string, where?: AnyWhere) {
    calls.push('write');
    return super.remove(collection, id, where);
  }
}

function setup(notes = Notes) {
  const store = new RecordingStore();
  const { app } = framework({
    family: AppUseCase,
  })
    .collection(notes, { access: allowAll })
    .build({ store, events: noSubscribers });
  const local = createLocalClient(app, { context: callContext() });
  return { store, local };
}

const note = {
  title: 'Hello',
  body: 'B',
  status: 'published',
  views: 5,
} as const;

/** The error a client call fails with, as the client receives it. */
async function failure(call: Promise<unknown>) {
  const error = await call.then(
    () => undefined,
    (e: unknown) => e,
  );
  if (!isPFError(error)) throw new Error('expected a PFError');
  return { code: error.code, data: error.data };
}

beforeEach(() => {
  calls = [];
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-01-01T00:00:00.000Z'));
});

afterEach(() => {
  vi.useRealTimers();
});

describe('generated operations on MemoryStore', () => {
  it('create sets id, createdAt and updatedAt and returns the stored doc', async () => {
    const { local } = setup();
    const created = await local.notes.create(note);
    expect(created).toEqual({
      ...note,
      id: expect.stringMatching(/^[0-9a-f-]{36}$/),
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:00:00.000Z',
    });
    expect(await local.notes.get({ id: created.id })).toEqual(created);
  });

  it('create takes a defaulted field as optional, and the handler gets its default', async () => {
    const seen: unknown[] = [];
    const { local } = setup(
      Notes.hooks({
        beforeChange: ({ data }) => {
          seen.push(data);
          return data;
        },
      }),
    );

    expectTypeOf(local.notes.create).parameter(0).toEqualTypeOf<{
      title: string;
      body?: string | undefined;
      status?: 'draft' | 'published' | undefined;
      views?: number | undefined;
      pinned?: boolean | undefined;
    }>();
    const created = await local.notes.create({ title: 'Hello' });

    expect(seen).toEqual([
      { title: 'Hello', body: '', status: 'draft', views: 0 },
    ]);
    expect(created).toMatchObject({ body: '', status: 'draft', views: 0 });
  });

  it('a client cannot supply system fields', async () => {
    const { local } = setup();
    const created = await local.notes.create({
      ...note,
      // @ts-expect-error id is not input
      id: 'mine',
      createdAt: '1999-01-01T00:00:00.000Z',
    });
    expect(created.id).not.toBe('mine');
    expect(created.createdAt).toBe('2026-01-01T00:00:00.000Z');

    const updated = await local.notes.update({
      id: created.id,
      // @ts-expect-error createdAt is not input
      createdAt: '1999-01-01T00:00:00.000Z',
    });
    expect(updated.createdAt).toBe('2026-01-01T00:00:00.000Z');
  });

  it('update is a partial patch: it bumps updatedAt and leaves defaulted fields alone', async () => {
    const { local, store } = setup();
    const created = await local.notes.create(note);
    vi.setSystemTime(new Date('2026-01-02T00:00:00.000Z'));

    const updated = await local.notes.update({
      id: created.id,
      title: 'New',
    });

    expect(updated).toEqual({
      ...created,
      title: 'New',
      updatedAt: '2026-01-02T00:00:00.000Z',
    });
    expect(await local.notes.get({ id: created.id })).toEqual(updated);
    // Only the changed field and updatedAt reach the store.
    expect(store.patches).toEqual([
      { title: 'New', updatedAt: '2026-01-02T00:00:00.000Z' },
    ]);
  });

  it('delete returns the removed doc, and the doc is gone', async () => {
    const { local } = setup();
    const created = await local.notes.create(note);
    expect(await local.notes.delete({ id: created.id })).toEqual(created);
    expect((await failure(local.notes.get({ id: created.id }))).code).toBe(
      'NOT_FOUND',
    );
  });

  it('get, update and delete on a missing id throw NOT_FOUND', async () => {
    const { local } = setup();
    const missing = {
      code: 'NOT_FOUND',
      data: { collection: 'notes', id: 'nope' },
    };
    expect(await failure(local.notes.get({ id: 'nope' }))).toEqual(missing);
    expect(
      await failure(local.notes.update({ id: 'nope', title: 'x' })),
    ).toEqual(missing);
    expect(await failure(local.notes.delete({ id: 'nope' }))).toEqual(missing);
  });

  it('find filters, sorts and pages through the use case', async () => {
    const { local } = setup();
    for (const views of [1, 2, 3, 4, 5]) {
      await local.notes.create({ ...note, views });
    }
    const where = { views: { gte: 2 } } as const;
    const first = await local.notes.find({ where, sort: ['-views'], limit: 2 });
    expect(first.docs.map((doc) => doc.views)).toEqual([5, 4]);
    if (first.next === null) throw new Error('expected a next page');

    const second = await local.notes.find({
      where,
      sort: ['-views'],
      limit: 2,
      after: first.next,
    });
    expect(second.docs.map((doc) => doc.views)).toEqual([3, 2]);
    expect(second.next).toBeNull();
  });

  it('find defaults to the newest 20', async () => {
    const { local } = setup();
    for (let i = 0; i < 25; i += 1) {
      vi.setSystemTime(new Date(Date.UTC(2026, 0, 1, 0, i)));
      await local.notes.create({ ...note, views: i });
    }
    const page = await local.notes.find({});
    expect(page.docs).toHaveLength(20);
    expect(page.docs.map((doc) => doc.views)).toEqual(
      Array.from({ length: 20 }, (_, i) => 24 - i),
    );
    expect(page.next).not.toBeNull();
  });
});

/** Calls in order, with repeats of one step collapsed. */
function steps(): string[] {
  return calls.filter((call, i) => call !== calls[i - 1]);
}

describe('hooks', () => {
  it('run in order: validate, beforeChange, write, afterRead', async () => {
    const hooked = Notes.hooks({
      beforeChange: ({ data }) => {
        calls.push('beforeChange');
        return data;
      },
      afterRead: ({ doc }) => {
        calls.push('afterRead');
        return doc;
      },
    });
    const { local } = setup(hooked);

    const created = await local.notes.create(note);
    expect(steps()).toEqual(['validate', 'beforeChange', 'write', 'afterRead']);

    calls = [];
    await local.notes.update({ id: created.id, title: 'New' });
    // The patch is validated, then the merged document.
    expect(steps()).toEqual([
      'validate',
      'read',
      'validate',
      'beforeChange',
      'write',
      'afterRead',
    ]);

    calls = [];
    await local.notes.delete({ id: created.id });
    expect(steps()).toEqual(['write', 'afterRead']);
  });

  it('afterRead runs on every returned doc, find included', async () => {
    const hooked = Notes.hooks({
      afterRead: ({ doc }) => ({ ...doc, title: `${doc.title}!` }),
    });
    const { local, store } = setup(hooked);
    const created = await local.notes.create(note);
    expect(created.title).toBe('Hello!');
    await local.notes.create(note);
    await local.notes.create(note);

    const page = await local.notes.find({});
    expect(page.docs.map((doc) => doc.title)).toEqual([
      'Hello!',
      'Hello!',
      'Hello!',
    ]);
    expect((await local.notes.get({ id: created.id })).title).toBe('Hello!');
    expect((await local.notes.update({ id: created.id, views: 9 })).title).toBe(
      'Hello!',
    );
    expect((await local.notes.delete({ id: created.id })).title).toBe('Hello!');
    // afterRead shapes what callers see, not what is stored.
    const kept = page.docs.find((doc) => doc.id !== created.id);
    expect((await store.get('notes', kept?.id ?? ''))?.title).toBe('Hello');
  });

  it('beforeChange gets the merged document on update, and its result is written', async () => {
    const seen: unknown[] = [];
    const hooked = Notes.hooks({
      beforeChange: (args) => {
        seen.push(args);
        return { ...args.data, title: args.data.title.trim() };
      },
    });
    const { local } = setup(hooked);

    const created = await local.notes.create({ ...note, title: '  Hello  ' });
    expect(created.title).toBe('Hello');

    const updated = await local.notes.update({
      id: created.id,
      title: '  New  ',
    });
    expect(updated.title).toBe('New');
    expect(seen[1]).toEqual({
      operation: 'update',
      data: { title: '  New  ', body: 'B', status: 'published', views: 5 },
      previous: created,
    });
  });

  it('may be async', async () => {
    const hooked = Notes.hooks({
      beforeChange: async ({ data }) => ({ ...data, views: data.views + 1 }),
      afterRead: async ({ doc }) => ({ ...doc, body: doc.body.toUpperCase() }),
    });
    const { local } = setup(hooked);
    expect(await local.notes.create(note)).toMatchObject({
      views: 6,
      body: 'B',
    });
  });

  it('are typed from the schema with no annotation', () => {
    Notes.hooks({
      beforeChange: (args) => {
        expectTypeOf(args.data).toEqualTypeOf<{
          title: string;
          body: string;
          status: 'draft' | 'published';
          views: number;
          pinned?: boolean | undefined;
        }>();
        if (args.operation === 'update') {
          expectTypeOf(args.previous).toEqualTypeOf<Note>();
        }
        return { ...args.data, title: args.data.title.trim() };
      },
      afterRead: ({ doc }) => {
        expectTypeOf(doc).toEqualTypeOf<Note>();
        return doc;
      },
    });
  });

  it('must return the right shape', () => {
    Notes.hooks({
      // @ts-expect-error title is a string
      beforeChange: ({ data }) => ({ ...data, title: 1 }),
    });
    Notes.hooks({
      // @ts-expect-error the data needs every field
      beforeChange: () => ({ title: 'x' }),
    });
    Notes.hooks({
      // @ts-expect-error id is a string
      afterRead: ({ doc }) => ({ ...doc, id: 1 }),
    });
  });
});

describe('update validates the merged document', () => {
  const Deals = collection('deals', {
    schema: z
      .object({
        title: z.string(),
        openDate: z.string(),
        closeDate: z.string(),
      })
      .refine((deal) => deal.closeDate >= deal.openDate, {
        path: ['closeDate'],
        message: 'closeDate is before openDate',
      }),
  });

  function deals() {
    const store = new MemoryStore();
    const { app } = framework({
      family: AppUseCase,
    })
      .collection(Deals, { access: allowAll })
      .build({ store, events: noSubscribers });
    return { store, local: createLocalClient(app, { context: callContext() }) };
  }

  const deal = {
    title: 'D',
    openDate: '2026-02-01',
    closeDate: '2026-03-01',
  };

  it('create rejects a doc that breaks the refinement', async () => {
    const { local } = deals();
    await expect(
      local.deals.create({ ...deal, closeDate: '2026-01-01' }),
    ).rejects.toMatchObject({ code: 'VALIDATION' });
  });

  it('update rejects a patch that makes the merged doc break it, with its path', async () => {
    const { local, store } = deals();
    const created = await local.deals.create(deal);
    const error = await failure(
      local.deals.update({ id: created.id, closeDate: '2026-01-01' }),
    );
    expect(error.code).toBe('VALIDATION');
    expect(error.data).toEqual({
      issues: [
        { path: ['closeDate'], message: 'closeDate is before openDate' },
      ],
    });
    expect(await store.get('deals', created.id)).toEqual(created);
  });

  it('update accepts a patch that keeps the merged doc valid', async () => {
    const { local } = deals();
    const created = await local.deals.create(deal);
    const updated = await local.deals.update({
      id: created.id,
      closeDate: '2026-04-01',
    });
    expect(updated.closeDate).toBe('2026-04-01');
  });

  it('drops a stored key the schema no longer has', async () => {
    const { local, store } = setup();
    const created = await local.notes.create(note);
    // A field an older version of the schema had.
    await store.update('notes', created.id, { legacy: 'old' });

    const updated = await local.notes.update({ id: created.id, views: 9 });

    expect(updated).not.toHaveProperty('legacy');
    expect(await store.get('notes', created.id)).not.toHaveProperty('legacy');
    expect(store.patches.at(-1)).toEqual({
      views: 9,
      legacy: undefined,
      updatedAt: '2026-01-01T00:00:00.000Z',
    });
  });
});

describe('a patch never applies a default', () => {
  const Wrapped = collection('wrapped', {
    schema: z.object({
      title: z.string(),
      caught: z.string().default('c').catch('fallback'),
      frozen: z.string().default('r').readonly(),
      required: z.string().default('n').nonoptional(),
      chained: z.string().default('x').nullable().optional(),
    }),
  });

  it.each(['caught', 'frozen', 'required', 'chained'] as const)(
    'leaves %s as stored when the patch omits it',
    async (field) => {
      const { app } = framework({
        family: AppUseCase,
      })
        .collection(Wrapped, { access: allowAll })
        .build({ store: new MemoryStore(), events: noSubscribers });
      const local = createLocalClient(app, { context: callContext() });
      const created = await local.wrapped.create({
        title: 't',
        caught: 'C1',
        frozen: 'R1',
        required: 'N1',
        chained: 'X1',
      });
      const updated = await local.wrapped.update({
        id: created.id,
        title: 'u',
      });
      expect(updated[field]).toBe(created[field]);
    },
  );
});

describe('a new document keeps values as a store does', () => {
  const Profiles = collection('profiles', {
    schema: z.object({
      name: z.string(),
      avatar: z.string().optional(),
      bio: z.string().nullish(),
      phone: z.string().nullable(),
      visits: z.number(),
      // A nested key is left out too, and an array element becomes null.
      links: z.object({ site: z.string().optional() }),
      tags: z.array(z.string().nullish()),
    }),
  });

  const ada = {
    name: 'Ada',
    avatar: undefined,
    bio: undefined,
    phone: null,
    visits: 0,
    links: { site: undefined },
    tags: ['a', undefined],
  };

  function profiles(beforeChange?: (data: object) => object) {
    const store = new MemoryStore();
    const published: unknown[] = [];
    const { app, repos } = framework({ family: AppUseCase })
      .collection(
        Profiles.hooks({
          beforeChange: ({ data }) => ({ ...data, ...beforeChange?.(data) }),
        }),
        { access: allowAll },
      )
      .build({
        store,
        events: {
          async publish(event: { readonly payload: unknown }) {
            published.push(event.payload);
          },
        },
      });
    const local = createLocalClient(app, { context: callContext() });
    return { store, published, local, repos };
  }

  /** The whole document, with only the keys it should have. */
  const expected = {
    id: expect.any(String),
    name: 'Ada',
    phone: null,
    visits: 0,
    links: {},
    tags: ['a', null],
    createdAt: expect.any(String),
    updatedAt: expect.any(String),
  };

  it('create returns, stores and publishes the same keys', async () => {
    const { local, store, published } = profiles();

    const created = await local.profiles.create(ada);

    expect(created).toStrictEqual(expected);
    expect(await store.get('profiles', created.id)).toStrictEqual(expected);
    expect(published).toStrictEqual([
      { doc: expected, actorId: expect.anything() },
    ]);
    const { created: Created } = Profiles.events;
    expect(Created.parse(published[0]).payload.doc).toStrictEqual(expected);
    const sent: unknown = JSON.parse(JSON.stringify(published[0]));
    expect(Created.parse(sent).payload.doc).not.toHaveProperty('avatar');
    // The caller's own object is left alone.
    expect(Object.keys(ada)).toContain('avatar');
  });

  it('and so do the keys a beforeChange hook sets', async () => {
    const { local, store, published } = profiles(() => ({
      avatar: undefined,
    }));

    const created = await local.profiles.create({ ...ada, avatar: 'a.png' });

    expect(created).toStrictEqual(expected);
    expect(await store.get('profiles', created.id)).toStrictEqual(expected);
    expect(published).toMatchObject([{ doc: { id: created.id } }]);
    expect(published[0]).not.toHaveProperty('doc.avatar');
  });

  it('Repo.insert returns and stores the same keys', async () => {
    const { repos, store } = profiles();

    const created = await repos.profiles.insert(ada, unscoped);

    expect(created).toStrictEqual(expected);
    expect(await store.get('profiles', created.id)).toStrictEqual(expected);
    expect(Object.keys(ada)).toContain('avatar');
  });

  it('a nested key and an array element read back the same over JSON', async () => {
    const { local } = profiles();

    const created = await local.profiles.create(ada);

    expect(JSON.parse(JSON.stringify(created))).toStrictEqual(created);
  });
});

describe('a schema a store cannot keep is refused at build', () => {
  const define = (field: z.ZodType) =>
    collection('settings', { schema: z.object({ name: z.string(), field }) });

  it.each([
    ['z.unknown()', z.unknown()],
    ['z.any()', z.any()],
    ['z.custom()', z.custom()],
    ['a union with z.undefined()', z.union([z.string(), z.undefined()])],
    ['z.undefined()', z.undefined()],
    ['z.void()', z.void()],
  ])('a required %s', (_, field) => {
    expect(() => define(field)).toThrow(
      'Lattice: "settings.field" is required but takes undefined, and a store leaves out a key set to undefined; make it optional (.optional())',
    );
  });

  it('a required key inside an object, an array or a record', () => {
    const inner = z.object({ value: z.unknown() });
    expect(() => define(inner)).toThrow('"settings.field.value" is required');
    expect(() => define(z.array(inner))).toThrow(
      '"settings.field[].value" is required',
    );
    expect(() => define(z.record(z.string(), inner))).toThrow(
      '"settings.field{}.value" is required',
    );
    expect(() => define(inner.optional())).toThrow(
      '"settings.field.value" is required',
    );
    expect(() =>
      define(z.object({ a: z.string() }).and(z.object({ b: z.unknown() }))),
    ).toThrow('"settings.field.b" is required');
    type Node = { readonly value: unknown; readonly children: Node[] };
    const node: z.ZodType<Node> = z.lazy(() =>
      z.object({ value: z.unknown(), children: z.array(node) }),
    );
    expect(() => define(node)).toThrow('"settings.field.value" is required');
  });

  it('a recursive z.lazy() that is fine', () => {
    type Node = { readonly value?: unknown; readonly children: Node[] };
    const node: z.ZodType<Node> = z.lazy(() =>
      z.object({ value: z.unknown().optional(), children: z.array(node) }),
    );
    expect(() => define(node)).not.toThrow();
  });

  it('an array or tuple element that takes undefined and refuses null', () => {
    expect(() => define(z.array(z.string().optional()))).toThrow(
      'Lattice: "settings.field" has elements that can be undefined, which a store keeps as null; refuse undefined or allow null (.nullish())',
    );
    expect(() => define(z.tuple([z.string(), z.string().optional()]))).toThrow(
      '"settings.field" has elements that can be undefined',
    );
  });

  it.each([
    ['z.unknown().optional()', z.unknown().optional()],
    ['a default', z.string().default('n').nonoptional()],
    [
      'an object with an optional key',
      z.object({ value: z.unknown().optional() }),
    ],
    ['an array of z.unknown()', z.array(z.unknown())],
    ['an array of nullish elements', z.array(z.string().nullish())],
    ['an array with a defaulted element', z.array(z.string().default('x'))],
    ['a record of z.unknown()', z.record(z.string(), z.unknown())],
    ['an async refinement', z.string().refine(async () => true)],
  ])('but not %s', (_, field) => {
    expect(() => define(field)).not.toThrow();
  });

  it('so the next update of an optional z.unknown() given undefined works', async () => {
    const Settings = collection('settings', {
      schema: z.object({ name: z.string(), value: z.unknown().optional() }),
    });
    const published: unknown[] = [];
    const { app } = framework({ family: AppUseCase })
      .collection(Settings, { access: allowAll })
      .build({
        store: new MemoryStore(),
        events: {
          async publish(event: { readonly payload: unknown }) {
            published.push(event.payload);
          },
        },
      });
    const local = createLocalClient(app, {
      context: callContext(),
      validation: { output: true },
    });

    const created = await local.settings.create({
      name: 'theme',
      value: undefined,
    });

    expect(created).not.toHaveProperty('value');
    expect(
      await local.settings.update({ id: created.id, name: 'colors' }),
    ).toMatchObject({ name: 'colors' });
    const sent: unknown = JSON.parse(JSON.stringify(published[0]));
    expect(Settings.events.created.parse(sent).payload.doc).toStrictEqual(
      created,
    );
  });
});

describe('null in a patch clears an optional field', () => {
  const Contacts = collection('contacts', {
    schema: z.object({
      name: z.string(),
      email: z.string().optional(),
      phone: z.string().nullable().optional(),
      status: z.enum(['lead', 'customer']).default('lead'),
    }),
  });
  // An object-level refinement sees the document after the clear.
  const Reachable = collection('reachable', {
    schema: z
      .object({ email: z.string().optional(), phone: z.string().optional() })
      .refine((doc) => doc.email !== undefined || doc.phone !== undefined, {
        path: ['email'],
        message: 'Give an email or a phone',
      }),
  });

  function contacts() {
    const store = new RecordingStore();
    const published: unknown[] = [];
    const { app, repos } = framework({ family: AppUseCase })
      .collection(Contacts, { access: allowAll })
      .collection(Reachable, { access: allowAll })
      .build({
        store,
        events: {
          async publish(event: { readonly payload: unknown }) {
            published.push(event.payload);
          },
        },
      });
    const local = createLocalClient(app, { context: callContext() });
    return { store, published, local, repos };
  }

  const ada = { name: 'Ada', email: 'ada@x.test', phone: '1' };

  it('removes the key: the result, the stored document and the event lack it', async () => {
    const { local, store, published } = contacts();
    const created = await local.contacts.create(ada);

    const updated = await local.contacts.update({
      id: created.id,
      email: null,
    });

    expect(updated).not.toHaveProperty('email');
    expect(await store.get('contacts', created.id)).not.toHaveProperty('email');
    expect(store.patches).toEqual([
      { email: undefined, updatedAt: '2026-01-01T00:00:00.000Z' },
    ]);
    expect(published.at(-1)).toMatchObject({
      doc: { id: created.id, name: 'Ada' },
      previous: { email: 'ada@x.test' },
    });
    expect(published.at(-1)).not.toHaveProperty('doc.email');
  });

  it('Repo.update removes a key set to undefined', async () => {
    const { local, store, repos } = contacts();
    const created = await local.contacts.create(ada);

    const updated = await repos.contacts.update(
      created.id,
      { email: undefined },
      unscoped,
    );

    expect(updated).not.toHaveProperty('email');
    expect(await store.get('contacts', created.id)).not.toHaveProperty('email');
  });

  it('stores null in a nullable field', async () => {
    const { local, store } = contacts();
    const created = await local.contacts.create(ada);

    const updated = await local.contacts.update({
      id: created.id,
      phone: null,
    });

    expect(updated.phone).toBeNull();
    expect(await store.get('contacts', created.id)).toMatchObject({
      phone: null,
    });
  });

  it('refuses null on a required or a defaulted field, at its path', async () => {
    const { local, store } = contacts();
    const created = await local.contacts.create(ada);

    const refusals = [
      // @ts-expect-error a required field takes no null
      await failure(local.contacts.update({ id: created.id, name: null })),
      // @ts-expect-error a defaulted field takes no null
      await failure(local.contacts.update({ id: created.id, status: null })),
    ];
    expect(refusals).toMatchObject([
      { code: 'VALIDATION', data: { issues: [{ path: ['name'] }] } },
      { code: 'VALIDATION', data: { issues: [{ path: ['status'] }] } },
    ]);
    expect(store.patches).toEqual([]);
  });

  it('validates the document after the clear', async () => {
    const { local } = contacts();
    const created = await local.reachable.create({ email: 'e@x.test' });

    const error = await failure(
      local.reachable.update({ id: created.id, email: null }),
    );

    expect(error).toEqual({
      code: 'VALIDATION',
      data: {
        issues: [{ path: ['email'], message: 'Give an email or a phone' }],
      },
    });
  });

  it('shows null only on the fields it clears, in JSON Schema and in types', () => {
    const { update } = operations(
      Contacts.schema,
      Contacts.output,
      Contacts.output,
    );
    expect(z.toJSONSchema(update.input, { io: 'input' })).toMatchObject({
      properties: {
        name: { type: 'string' },
        email: { type: ['string', 'null'] },
        phone: { type: ['string', 'null'] },
        status: { type: 'string', enum: ['lead', 'customer'] },
      },
      required: ['id'],
    });
    expect([...update.cleared]).toEqual(['email']);

    const { local } = contacts();
    type Patch = Parameters<typeof local.contacts.update>[0];
    expectTypeOf<Patch['email']>().toEqualTypeOf<string | null | undefined>();
    expectTypeOf<Patch['phone']>().toEqualTypeOf<string | null | undefined>();
    expectTypeOf<Patch['name']>().toEqualTypeOf<string | undefined>();
    expectTypeOf<Patch['status']>().toEqualTypeOf<
      'lead' | 'customer' | undefined
    >();
  });
});

describe('caller input types', () => {
  function built() {
    return framework({
      family: AppUseCase,
    })
      .collection(Notes, { access: allowAll })
      .build({ store: new MemoryStore(), events: noSubscribers });
  }

  it('find’s input schema carries the default sort and limit', () => {
    const first = operations(
      Notes.schema,
      Notes.output,
      Notes.output,
    ).find.input.parse({});
    const second = operations(
      Notes.schema,
      Notes.output,
      Notes.output,
    ).find.input.parse({});
    expect(first).toEqual({ sort: ['-createdAt'], limit: 20 });
    // Each parse gets its own array, so a caller that mutates one changes no other.
    expect(first.sort).not.toBe(second.sort);
  });

  it('a client and a direct useCases call take the same input type', () => {
    const { app, useCases } = built();
    const local = createLocalClient(app, { context: callContext() });
    type Client = typeof local.notes;
    type Direct = typeof useCases.notes;

    expectTypeOf<Parameters<Direct['find']['execute']>[1]>().toEqualTypeOf<
      Parameters<Client['find']>[0]
    >();
    expectTypeOf<Parameters<Direct['get']['execute']>[1]>().toEqualTypeOf<
      Parameters<Client['get']>[0]
    >();
    expectTypeOf<Parameters<Direct['create']['execute']>[1]>().toEqualTypeOf<
      Parameters<Client['create']>[0]
    >();
    expectTypeOf<Parameters<Direct['update']['execute']>[1]>().toEqualTypeOf<
      Parameters<Client['update']>[0]
    >();
    expectTypeOf<Parameters<Direct['delete']['execute']>[1]>().toEqualTypeOf<
      Parameters<Client['delete']>[0]
    >();
  });
});
