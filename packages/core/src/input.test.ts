import { NoopLogger } from '@hexok/logger';
import { createLocalClient } from '@ts-pf/server';
import type { UseCase } from 'hexok';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import {
  type CreateInput,
  collection,
  type Doc,
  family,
  framework,
  MemoryStore,
  unscoped,
} from './index.js';

// What each use case receives as input (0065). A transport parses client
// input once; no guard parses it again; server code passes execute's
// declared type; a generated operation's body parses its own input.

const Family = family({
  actor: z.object({ userId: z.string() }),
  actorId: (actor) => actor.userId,
});
type Ctx = UseCase.Ctx<typeof Family>;

const Jobs = collection('jobs', {
  schema: z.object({
    title: z.string(),
    privacy: z.enum(['open', 'hidden']).default('open'),
    status: z.enum(['draft', 'open']).default('draft'),
  }),
  // A client cannot send status, so "was it sent?" never comes up.
  serverFields: ['status'],
});

/** Records the input it receives, and opens a job a client asks to publish. */
class CreateJob extends Family('jobs.create', { collection: Jobs }) {
  readonly seen: unknown[] = [];
  constructor(
    private readonly create: (
      ctx: Ctx,
      input: CreateInput<typeof Jobs>,
      server: { status?: 'draft' | 'open' },
    ) => Promise<Doc<typeof Jobs>>,
  ) {
    super();
  }
  async execute(ctx: Ctx, input: CreateInput<typeof Jobs>) {
    this.seen.push(input);
    return this.create(ctx, input, {
      status: input.title.startsWith('!') ? 'open' : 'draft',
    });
  }
}

let parses = 0;
/** A method whose input schema transforms: a count of parses. */
class Lookup extends Family('jobs.lookup', {
  collection: Jobs,
  input: z.object({
    note: z.string().min(1).optional(),
    n: z.string().transform((text) => {
      parses += 1;
      return Number(text);
    }),
  }),
  output: z.object({ n: z.number() }),
  summary: 'Look a number up.',
  effect: 'read',
}) {
  readonly seen: unknown[] = [];
  async execute(_ctx: Ctx, input: { n: number; note?: string | undefined }) {
    this.seen.push(input);
    return { n: input.n };
  }
}

/** A method that calls another use case, as server code does. */
class Twice extends Family('jobs.twice', {
  collection: Jobs,
  input: z.object({ n: z.number() }),
  output: z.object({ n: z.number() }),
  summary: 'Look a number up, doubled.',
  effect: 'read',
}) {
  constructor(private readonly lookup: Lookup) {
    super();
  }
  async execute(ctx: Ctx, input: { n: number }) {
    // The other use case's declared type: its schema's output, unparsed.
    const found = await this.lookup.execute(ctx, { n: input.n * 2 });
    return found;
  }
}

function setup() {
  let create: CreateJob | undefined;
  const lookup = new Lookup();
  const built = framework({ family: Family })
    .collection(Jobs, {
      access: {
        read: () => true,
        create: () => true,
        lookup: () => true,
        twice: () => true,
      },
      overrides: { create: CreateJob },
      methods: { lookup: Lookup, twice: Twice },
    })
    .build({
      store: new MemoryStore(),
      events: { async publish(_event: object) {} },
      overrides: ({ generated }) => {
        create = new CreateJob(generated.jobs.create);
        return { jobs: { create } };
      },
      methods: () => ({ jobs: { lookup, twice: new Twice(lookup) } }),
    });
  if (create === undefined) throw new Error('no override');
  const ctx = { actor: { userId: 'u1' }, logger: new NoopLogger() };
  const client = createLocalClient(built.app, { context: ctx });
  return { ...built, client, ctx, create, lookup };
}

describe('use case input', () => {
  it('an override through a transport sees parsed input: defaults filled, server fields dropped', async () => {
    const { client, create } = setup();
    const job = await client.jobs.create({
      title: 'Nurse',
      // @ts-expect-error a client cannot send a server field
      status: 'open',
    });
    expect(create.seen).toEqual([{ title: 'Nurse', privacy: 'open' }]);
    expect(job).toMatchObject({ privacy: 'open', status: 'draft' });
    expect(
      await client.jobs.create({ title: '!Medic', privacy: 'hidden' }),
    ).toMatchObject({ privacy: 'hidden', status: 'open' });
  });

  it('an override called directly sees what server code passed, and the generated body parses it', async () => {
    const { useCases, create, context, ctx, repos } = setup();
    const job = await useCases.jobs.create.execute(context(ctx), {
      title: 'Porter',
    });
    expect(create.seen).toEqual([{ title: 'Porter' }]);
    expect(await repos.jobs.get(job.id, unscoped)).toMatchObject({
      privacy: 'open',
      status: 'draft',
    });
  });

  it('a method through a transport sees its input parsed once, transform included', async () => {
    const { client, lookup } = setup();
    parses = 0;
    expect(await client.jobs.lookup({ n: '7' })).toEqual({ n: 7 });
    expect(lookup.seen).toEqual([{ n: 7 }]);
    expect(parses).toBe(1);
  });

  it('a method called directly sees its declared type as passed, unparsed', async () => {
    const { useCases, lookup, context, ctx } = setup();
    parses = 0;
    expect(await useCases.jobs.lookup.execute(context(ctx), { n: 7 })).toEqual({
      n: 7,
    });
    expect(lookup.seen).toEqual([{ n: 7 }]);
    expect(parses).toBe(0);
    // A refinement is not checked either: a type cannot carry it.
    await useCases.jobs.lookup.execute(context(ctx), { n: 1, note: '' });
    expect(lookup.seen.at(-1)).toEqual({ n: 1, note: '' });
  });

  it('a use case that calls another passes its declared type, and only the transport parses', async () => {
    const { client, lookup } = setup();
    parses = 0;
    expect(await client.jobs.twice({ n: 4 })).toEqual({ n: 8 });
    expect(lookup.seen).toEqual([{ n: 8 }]);
    expect(parses).toBe(0);
  });
});
