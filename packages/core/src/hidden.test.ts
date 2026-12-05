import { MemoryLogger } from '@hexok/logger';
import { isPFError } from '@ts-pf/protocol';
import { createLocalClient } from '@ts-pf/server';
import { FetchHandler } from '@ts-pf/server-http';
import type { UseCase } from 'hexok';
import { describe, expect, expectTypeOf, it } from 'vitest';
import { z } from 'zod';
import {
  type ClientDoc,
  type CreateInput,
  collection,
  type Doc,
  family,
  framework,
  MemoryStore,
  ref,
  unscoped,
  type Where,
} from './index.js';

const Family = family({
  actor: z.object({ userId: z.string() }),
  actorId: (actor) => actor.userId,
});
type Ctx = UseCase.Ctx<typeof Family>;

// `blocked` is read by access and trusted code, never by a client.
const Talent = collection('talent', {
  schema: z.object({
    name: z.string(),
    blocked: z.array(z.string()).default([]),
    rate: z.number(),
  }),
  hidden: ['blocked'],
  maskable: ['rate'],
});
const Picks = collection('picks', {
  schema: z.object({ talentId: ref('talent') }),
});

/**
 * Methods that return a whole stored document under a narrower output: one
 * extends the client document, one picks a field, one is a union.
 */
class Card extends Family('talent.card', {
  collection: Talent,
  input: z.object({ id: z.string() }),
  output: Talent.clientOutput.extend({ note: z.string() }),
  summary: 'Show a card.',
  effect: 'read',
}) {
  constructor(
    private readonly one: (id: string) => Promise<Doc<typeof Talent>>,
  ) {
    super();
  }
  async execute(_ctx: Ctx, input: { id: string }) {
    return { ...(await this.one(input.id)), note: 'n' };
  }
}

const Named = Talent.clientOutput.pick({ name: true });
class Name extends Family('talent.name', {
  collection: Talent,
  input: z.object({ id: z.string() }),
  output: Named,
  summary: 'Show a name.',
  effect: 'read',
}) {
  constructor(
    private readonly one: (id: string) => Promise<Doc<typeof Talent>>,
  ) {
    super();
  }
  async execute(_ctx: Ctx, input: { id: string }) {
    return this.one(input.id);
  }
}
const Either = z.union([
  Talent.clientOutput.pick({ name: true }),
  z.object({ rate: z.number(), kind: z.literal('rate') }),
]);
class Both extends Family('talent.both', {
  collection: Talent,
  input: z.object({ id: z.string() }),
  output: z.array(Either),
  summary: 'Show two shapes.',
  effect: 'read',
}) {
  constructor(
    private readonly one: (id: string) => Promise<Doc<typeof Talent>>,
  ) {
    super();
  }
  async execute(_ctx: Ctx, input: { id: string }) {
    const doc = await this.one(input.id);
    return [doc, { ...doc, kind: 'rate' as const }];
  }
}

function setup() {
  let one: (id: string) => Promise<Doc<typeof Talent>> = () =>
    Promise.reject(new Error('unset'));
  const app = framework({ family: Family })
    .collection(Talent, {
      access: {
        // Access reads the hidden field: a caller never sees a row that
        // blocks it.
        read: ({ actor }) => ({ blocked: { nhas: actor.userId } }),
        create: () => true,
        update: () => true,
        card: () => true,
        name: () => true,
        both: () => true,
      },
      fields: { rate: { read: () => true } },
      methods: { card: Card, name: Name, both: Both },
    })
    .collection(Picks, { access: { read: () => true, create: () => true } });
  const built = app.build({
    store: new MemoryStore(),
    events: { async publish(_event: object) {} },
    methods: () => ({
      talent: {
        card: new Card((id) => one(id)),
        name: new Name((id) => one(id)),
        both: new Both((id) => one(id)),
      },
    }),
  });
  one = async (id) => {
    const found = await built.repos.talent.get(id, unscoped);
    if (found === null) throw new Error('gone');
    return found;
  };
  const client = createLocalClient(built.app, {
    context: { actor: { userId: 'u1' }, logger: new MemoryLogger() },
  });
  const http = new FetchHandler(built.app);
  /** One RPC call with any JSON input, as a client that skips the types. */
  async function rpc(path: string, input: unknown) {
    const result = await http.handle(
      new Request(`http://localhost/rpc/${path}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ input }),
      }),
      {
        prefix: '/rpc',
        context: () => ({
          actor: { userId: 'u1' },
          logger: new MemoryLogger(),
        }),
      },
    );
    if (!result.matched) throw new Error(`no route: ${path}`);
    return {
      status: result.response.status,
      body: z
        .object({
          output: z.unknown().optional(),
          error: z.unknown().optional(),
        })
        .parse(await result.response.json()),
    };
  }
  return { ...built, contract: app.contract, client, rpc };
}

function codeOf(call: Promise<unknown>): Promise<unknown> {
  return call.then(
    () => 'ok',
    (error) => (isPFError(error) ? error.code : error),
  );
}

describe('hidden fields', () => {
  it('leaves them out of every client type, and keeps them for trusted code', () => {
    expectTypeOf<ClientDoc<typeof Talent>>().not.toHaveProperty('blocked');
    expectTypeOf<ClientDoc<typeof Talent>>().toHaveProperty('rate');
    expectTypeOf<Doc<typeof Talent>>().toHaveProperty('blocked');
    expectTypeOf<CreateInput<typeof Talent>>().not.toHaveProperty('blocked');
    expectTypeOf<Where<Doc<typeof Talent>>>().toHaveProperty('blocked');
    expectTypeOf(Talent.serverFields).toEqualTypeOf<readonly 'blocked'[]>();

    const { client } = setup();
    type Find = Parameters<typeof client.talent.find>[0];
    expectTypeOf<NonNullable<Find['where']>>().not.toHaveProperty('blocked');
    expectTypeOf<NonNullable<Find['where']>>().toHaveProperty('name');
    expectTypeOf<NonNullable<Find['sort']>[number]>().toEqualTypeOf<
      | 'name'
      | '-name'
      | 'rate'
      | '-rate'
      | 'id'
      | '-id'
      | 'createdAt'
      | '-createdAt'
      | 'updatedAt'
      | '-updatedAt'
    >();
    type CountBy = Parameters<typeof client.talent.countBy>[0];
    expectTypeOf<CountBy['field']>().toEqualTypeOf<'name' | 'rate'>();
  });

  it('never sends one to a client, through a method, a find or a populated ref', async () => {
    const { client, repos } = setup();
    const ann = await client.talent.create({ name: 'Ann', rate: 10 });
    await repos.talent.update(ann.id, { blocked: ['u9'] }, unscoped);
    const pick = await client.picks.create({ talentId: ann.id });

    expect(ann).not.toHaveProperty('blocked');
    expect(await client.talent.get({ id: ann.id })).not.toHaveProperty(
      'blocked',
    );
    expect((await client.talent.find({})).docs[0]).not.toHaveProperty(
      'blocked',
    );
    const card = await client.talent.card({ id: ann.id });
    expect(card).toMatchObject({ name: 'Ann', note: 'n' });
    expect(card).not.toHaveProperty('blocked');
    const populated = await client.picks.get({
      id: pick.id,
      populate: ['talentId'],
    });
    expect(populated.talentId).toMatchObject({ name: 'Ann' });
    expect(populated.talentId).not.toHaveProperty('blocked');
    // An output that leaves it out cuts it, with every key it does not
    // declare. A union keeps the keys of each branch.
    expect(await client.talent.name({ id: ann.id })).toStrictEqual({
      name: 'Ann',
    });
    expect(await client.talent.both({ id: ann.id })).toStrictEqual([
      { name: 'Ann', rate: 10 },
      { name: 'Ann', rate: 10, kind: 'rate' },
    ]);
    // Trusted code reads it.
    expect((await repos.talent.get(ann.id, unscoped))?.blocked).toEqual(['u9']);
    expect(
      (await repos.talent.find({ where: { blocked: { has: 'u9' } } }, unscoped))
        .docs,
    ).toHaveLength(1);
  });

  it('is applied by access, which reads it', async () => {
    const { client, repos } = setup();
    const ann = await client.talent.create({ name: 'Ann', rate: 10 });
    await repos.talent.update(ann.id, { blocked: ['u1'] }, unscoped);

    expect(await codeOf(client.talent.get({ id: ann.id }))).toBe('NOT_FOUND');
  });

  it('refuses a where, sort or countBy on it, and ignores it in a write', async () => {
    const { rpc, repos } = setup();
    const refused = { status: 422, body: { error: { code: 'VALIDATION' } } };

    expect(
      await rpc('talent/find', { where: { blocked: { has: 'u1' } } }),
    ).toMatchObject(refused);
    expect(await rpc('talent/find', { sort: ['blocked'] })).toMatchObject(
      refused,
    );
    expect(await rpc('talent/countBy', { field: 'blocked' })).toMatchObject(
      refused,
    );
    const made = await rpc('talent/create', {
      name: 'Bo',
      rate: 1,
      blocked: ['x'],
    });
    const { id } = z.object({ id: z.string() }).parse(made.body.output);
    expect(await rpc('talent/update', { id, blocked: ['y'] })).toMatchObject({
      status: 200,
    });
    expect((await repos.talent.get(id, unscoped))?.blocked).toEqual([]);
  });

  it('is out of JSON Schema queries, and marked in the document', () => {
    const { contract } = setup();
    const { input, output } = contract.talent.find['~pf'];
    if (!(input instanceof z.ZodType && output instanceof z.ZodType)) {
      throw new Error('not Zod');
    }
    expect(
      JSON.stringify(z.toJSONSchema(input, { io: 'input' })),
    ).not.toContain('blocked');
    expect(z.toJSONSchema(output)).toMatchObject({
      properties: {
        docs: {
          items: {
            properties: {
              blocked: { not: {}, 'x-lattice-hidden': true },
            },
          },
        },
      },
    });
  });

  it('fails build() on an output that passes unknown keys through', () => {
    class Loose extends Family('talent.loose', {
      collection: Talent,
      input: z.object({}),
      output: z.looseObject({ name: z.string() }),
      summary: 'Pass keys through.',
      effect: 'read',
    }) {
      async execute() {
        return { name: 'n' };
      }
    }
    expect(() =>
      framework({ family: Family })
        .collection(Talent, {
          access: { read: () => true, loose: () => true },
          fields: { rate: { read: () => true } },
          methods: { loose: Loose },
        })
        .build({
          store: new MemoryStore(),
          events: { async publish(_event: object) {} },
          methods: () => ({ talent: { loose: new Loose() } }),
        }),
    ).toThrow('passes unknown keys through');
  });

  it('fails collection() on a ref, or a field also maskable or a server field', () => {
    const schema = z.object({ a: z.string().optional(), r: ref('talent') });
    expect(() => collection('x', { schema, hidden: ['r'] })).toThrow(
      'Lattice: x.r is a ref; it cannot be hidden',
    );
    expect(() =>
      collection('x', { schema, hidden: ['a'], maskable: ['a'] }),
    ).toThrow(
      'Lattice: x.a is hidden, so it cannot also be maskable or a server field',
    );
    expect(() =>
      collection('x', { schema, hidden: ['a'], serverFields: ['a'] }),
    ).toThrow('cannot also be maskable or a server field');
  });
});
