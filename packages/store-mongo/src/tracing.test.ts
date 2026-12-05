import { inspect } from 'node:util';
import { MemoryLogger } from '@hexok/logger';
import { collection, family, framework } from '@latticecms/core';
import { context, SpanKind, SpanStatusCode, trace } from '@opentelemetry/api';
import { AsyncLocalStorageContextManager } from '@opentelemetry/context-async-hooks';
import {
  BasicTracerProvider,
  InMemorySpanExporter,
  type ReadableSpan,
  SimpleSpanProcessor,
} from '@opentelemetry/sdk-trace-base';
import { createLocalClient } from '@ts-pf/server';
import { Collection, MongoServerError } from 'mongodb';
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';
import { z } from 'zod';
import { MongoStore, MongoStoreError } from './index.js';
import { databases } from './test/databases.js';

const dbs = databases();
const exporter = new InMemorySpanExporter();
/** Each span's start and end, in order. Their times are too coarse to compare. */
const steps: string[] = [];

// An SDK for this file only, as in core's tracing tests.
beforeAll(() => {
  context.setGlobalContextManager(
    new AsyncLocalStorageContextManager().enable(),
  );
  trace.setGlobalTracerProvider(
    new BasicTracerProvider({
      spanProcessors: [
        new SimpleSpanProcessor(exporter),
        {
          onStart: (span) => void steps.push(`start ${span.name}`),
          onEnd: (span) => void steps.push(`end ${span.name}`),
          forceFlush: async () => {},
          shutdown: async () => {},
        },
      ],
    }),
  );
});
afterAll(async () => {
  trace.disable();
  context.disable();
  await dbs.close();
});

let database: string;
let store: MongoStore;

beforeEach(async () => {
  database = dbs.fresh();
  store = new MongoStore({ url: dbs.url, database });
  await store.start();
  exporter.reset();
  steps.length = 0;
});

afterEach(async () => {
  vi.restoreAllMocks();
  await store.stop();
  await dbs.drop(database);
});

/** Each finished span's name and its parent's name, in end order. */
function edges(): [string, string | undefined][] {
  const spans = exporter.getFinishedSpans();
  const byId = new Map(spans.map((span) => [span.spanContext().spanId, span]));
  return spans.map((span) => {
    const parent = span.parentSpanContext?.spanId;
    return [
      span.name,
      parent === undefined ? undefined : byId.get(parent)?.name,
    ];
  });
}

/** Every value the spans recorded: names, attributes, and events' names and attributes. */
function recordedValues(spans: readonly ReadableSpan[]): unknown[] {
  return spans.flatMap((span) => [
    span.name,
    ...Object.values(span.attributes).flat(),
    ...span.events.flatMap((event) => [
      event.name,
      ...Object.values(event.attributes ?? {}).flat(),
    ]),
  ]);
}

/**
 * Whether a recorded value is `secret`, or a string that holds it. A numeric
 * secret has a fraction: a hex id or a UUID never holds a ".", so a random
 * id cannot match it.
 */
function reveals(values: readonly unknown[], secret: string | number): boolean {
  return values.some(
    (value) =>
      value === secret ||
      (typeof value === 'string' && value.includes(String(secret))),
  );
}

function named(name: string): ReadableSpan {
  const found = exporter.getFinishedSpans().find((span) => span.name === name);
  if (found === undefined) throw new Error(`no span ${name}`);
  return found;
}

describe('MongoStore spans', () => {
  it('trace each call as a database client span, with no values', async () => {
    await store.insert('deals', { id: 'd1', title: 'hunter2', amount: 4242.5 });
    await store.get('deals', 'd1');
    await store.find({
      collection: 'deals',
      where: { amount: { gt: 4000.5 } },
      sort: ['-createdAt'],
      optional: [],
      limit: 10,
    });
    await store.count('deals', { title: { eq: 'hunter2' } });
    await store.update('deals', 'd1', { amount: 4243.5 });
    await store.remove('deals', 'd1');
    await store.next('deals.number', 'acme-tenant');

    expect(exporter.getFinishedSpans().map((span) => span.name)).toEqual([
      'insert deals',
      'find deals',
      'find deals',
      'aggregate deals',
      'findAndModify deals',
      'findAndModify deals',
      'findAndModify _sequences',
    ]);
    expect(named('insert deals').kind).toBe(SpanKind.CLIENT);
    expect(named('insert deals').attributes).toEqual({
      'db.system.name': 'mongodb',
      'db.namespace': database,
      'db.operation.name': 'insert',
      'db.collection.name': 'deals',
    });
    const recorded = recordedValues(exporter.getFinishedSpans());
    for (const secret of [4242.5, 4243.5, 'hunter2', 4000.5, 'acme-tenant']) {
      expect(reveals(recorded, secret)).toBe(false);
    }
  });

  it('keep each caller’s parent when a transaction’s calls wait their turn', async () => {
    const tracer = trace.getTracer('test');
    const within = <T>(name: string, work: () => Promise<T>) =>
      tracer.startActiveSpan(name, (span) => work().finally(() => span.end()));
    await store.transaction((inner) =>
      Promise.all([
        within('first', () => inner.count('deals')),
        within('second', () => inner.get('deals', 'd1')),
      ]),
    );
    expect(edges()).toEqual([
      ['aggregate deals', 'first'],
      ['first', 'transaction'],
      ['find deals', 'second'],
      ['second', 'transaction'],
      ['transaction', undefined],
    ]);
    const second = steps.indexOf('start find deals');
    expect(second).toBeGreaterThan(steps.indexOf('end aggregate deals'));
  });

  it('nest a transaction’s calls under one transaction span', async () => {
    await store.transaction(async (inner) => {
      await inner.insert('deals', { id: 'd1', title: 't' });
      await inner.remove('deals', 'd1');
    });

    expect(edges()).toEqual([
      ['insert deals', 'transaction'],
      ['findAndModify deals', 'transaction'],
      ['transaction', undefined],
    ]);
    expect(named('transaction').attributes).toEqual({
      'db.system.name': 'mongodb',
      'db.namespace': database,
      'db.operation.name': 'transaction',
    });
  });

  it('record a failed call as an error with its type, and no exception event', async () => {
    await store.insert('deals', { id: 'd1', title: 'secret-title' });
    exporter.reset();

    await expect(
      store.insert('deals', { id: 'd1', title: 'secret-title' }),
    ).rejects.toMatchObject({ code: 'CONFLICT' });

    const failed = named('insert deals');
    expect(failed.status).toEqual({
      code: SpanStatusCode.ERROR,
      message: 'CONFLICT',
    });
    expect(failed.attributes['error.type']).toBe('CONFLICT');
    expect(failed.events).toEqual([]);
    expect(reveals(recordedValues([failed]), 'secret-title')).toBe(false);
  });

  it('give a failed driver call an error line and failed spans, with no values', async () => {
    const secret = 'made-up-secret';
    const Deals = collection('deals', {
      schema: z.object({ title: z.string() }),
    });
    const AppUseCase = family({
      actor: z.object({ userId: z.string() }),
      actorId: (actor) => actor.userId,
    });
    const { app } = framework({ family: AppUseCase })
      .collection(Deals, { access: { create: () => true } })
      .build({ store, events: { publish: async (_event: object) => {} } });
    const logger = new MemoryLogger();
    vi.spyOn(Collection.prototype, 'insertOne').mockRejectedValueOnce(
      new MongoServerError({
        message: `failed on "${secret}"`,
        code: 8000,
        errInfo: { value: secret },
      }),
    );

    await expect(
      createLocalClient(app, {
        context: { actor: { userId: 'u1' }, logger },
      }).deals.create({ title: 'a deal' }),
    ).rejects.toThrow();

    const errors = logger.records.filter(({ level }) => level === 'error');
    expect(errors.length).toBeGreaterThan(0);
    expect(inspect(logger.records, { depth: null })).not.toContain(secret);

    const call = named('insert deals');
    expect(call.attributes['error.type']).toBe('MongoServerError');
    expect(call.events).toEqual([]);
    for (const name of ['deals/create', 'deals.create']) {
      const failed = named(name);
      expect(failed.status.code).toBe(SpanStatusCode.ERROR);
      expect(failed.attributes).toMatchObject({
        'lattice.outcome': 'failed',
        'error.type': 'MongoStoreCallError',
      });
      expect(failed.events).toEqual([]);
    }
    expect(reveals(recordedValues(exporter.getFinishedSpans()), secret)).toBe(
      false,
    );
  });

  it('give a call to a store that is not started an error line and failed spans', async () => {
    // A lifecycle error is the app's mistake, not a refusal, though
    // MongoStoreError is a hexok catalog.
    const Deals = collection('deals', {
      schema: z.object({ title: z.string() }),
    });
    const AppUseCase = family({
      actor: z.object({ userId: z.string() }),
      actorId: (actor) => actor.userId,
    });
    const { app } = framework({ family: AppUseCase })
      .collection(Deals, { access: { read: () => true } })
      .build({
        store: new MongoStore({ url: dbs.url, database: dbs.fresh() }),
        events: { publish: async (_event: object) => {} },
      });
    const logger = new MemoryLogger();

    const error = await createLocalClient(app, {
      context: { actor: { userId: 'u1' }, logger },
    })
      .deals.find({})
      .catch((thrown: unknown) => thrown);

    // An in-process caller receives the error itself; HTTP sends INTERNAL.
    expect(MongoStoreError.is(error) && error.code).toBe('NotStarted');
    expect(logger.records).toMatchObject([
      {
        level: 'error',
        error: { name: 'store-mongo.NotStarted' },
        fields: { action: 'find', outcome: 'failed' },
      },
    ]);
    for (const name of ['deals/find', 'deals.find']) {
      const failed = named(name);
      expect(failed.status.code).toBe(SpanStatusCode.ERROR);
      expect(failed.attributes).toMatchObject({
        'lattice.outcome': 'failed',
        'error.type': 'store-mongo.NotStarted',
      });
    }
  });
});
