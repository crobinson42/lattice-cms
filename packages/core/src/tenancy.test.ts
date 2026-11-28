import { MemoryLogger } from '@hexok/logger';
import { isPFError } from '@ts-pf/protocol';
import { createLocalClient } from '@ts-pf/server';
import type { UseCase } from 'hexok';
import { describe, expect, expectTypeOf, it } from 'vitest';
import { z } from 'zod';
import { LatticeError, latticeErrors } from './errors.js';
import { AppUseCase } from './fixtures/context.js';
import {
  collection,
  type Doc,
  family,
  framework,
  MemoryStore,
  many,
  type Repo,
  ref,
  tenancy,
  unscoped,
} from './index.js';

const Tenanted = family({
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

const Notes = collection('notes', {
  schema: z.object({ title: z.string(), rank: z.number() }),
  tenant: 'organizationId',
});

/** A global collection: no tenant field. */
const Labels = collection('labels', { schema: z.object({ name: z.string() }) });

type Note = Doc<typeof Notes>;

/** Raises a note's rank through its repo, under the method's scope. */
class TouchNote extends Tenanted('notes.touch', {
  collection: Notes,
  input: z.object({ id: z.string() }),
  output: Notes.output,
  summary: "Raise a note's rank.",
  effect: 'write',
}) {
  constructor(private readonly deps: { notes: Repo<typeof Notes> }) {
    super();
  }

  async execute(
    ctx: UseCase.Ctx<typeof Tenanted>,
    input: { id: string },
  ): Promise<Note> {
    const scope = await ctx.access.scope(Notes, 'touch');
    const note = await this.deps.notes.get(input.id, scope);
    if (note === null) throw notFound(input.id);
    const touched = await this.deps.notes.update(
      input.id,
      { rank: note.rank + 1 },
      scope,
    );
    if (touched === null) throw notFound(input.id);
    return touched;
  }
}

/** Copies a note: an insert through the method's scope is stamped. */
class CopyNote extends Tenanted('notes.copy', {
  collection: Notes,
  input: z.object({ id: z.string() }),
  output: Notes.output,
  summary: 'Copy a note.',
  effect: 'write',
}) {
  constructor(private readonly deps: { notes: Repo<typeof Notes> }) {
    super();
  }

  async execute(
    ctx: UseCase.Ctx<typeof Tenanted>,
    input: { id: string },
  ): Promise<Note> {
    const scope = await ctx.access.scope(Notes, 'copy');
    const note = await this.deps.notes.get(input.id, scope);
    if (note === null) throw notFound(input.id);
    return this.deps.notes.insert(
      { title: note.title, rank: note.rank },
      scope,
    );
  }
}

function notFound(id: string) {
  return LatticeError.NOT_FOUND({ collection: Notes.slug, id });
}

/** The code a call fails with, or 'ok'. */
function codeOf(call: Promise<unknown>): Promise<unknown> {
  return call.then(
    () => 'ok',
    (error) =>
      isPFError(error) || LatticeError.is(error) ? error.code : error,
  );
}

const open = {
  read: () => true,
  create: () => true,
  update: () => true,
  delete: () => true,
};

const alice = { userId: 'a', organizationId: 'o1' };
const bob = { userId: 'b', organizationId: 'o2' };
const staff = { userId: 's', organizationId: 'o0', support: true };

function setup() {
  const logger = new MemoryLogger();
  const published: { token: string; payload: object }[] = [];
  const events = {
    async publish(event: object) {
      if ('payload' in event && typeof event.payload === 'object') {
        const token = event.constructor.name;
        published.push({ token, payload: event.payload ?? {} });
      }
    },
  };
  const built = framework({ family: Tenanted })
    .collection(Notes, {
      access: { ...open, touch: () => true, copy: () => true },
      methods: { touch: TouchNote, copy: CopyNote },
    })
    .collection(Labels, { access: open })
    .build({
      store: new MemoryStore(),
      events,
      methods: ({ repos }) => ({
        notes: {
          touch: new TouchNote({ notes: repos.notes }),
          copy: new CopyNote({ notes: repos.notes }),
        },
      }),
    });
  const as = (actor: typeof alice | typeof staff) =>
    createLocalClient(built.app, { context: { actor, logger } });
  return {
    ...built,
    logger,
    published,
    o1: as(alice),
    o2: as(bob),
    support: as(staff),
  };
}

/** Notes in tenant `organizationId`, inserted through its server scope. */
async function notesIn(
  repos: { readonly notes: Repo<typeof Notes> },
  organizationId: string,
  ranks: number[],
): Promise<Note[]> {
  const scope = tenancy.scope(Notes, organizationId);
  const notes: Note[] = [];
  for (const rank of ranks) {
    notes.push(
      await repos.notes.insert(
        { title: `${organizationId}-${rank}`, rank },
        scope,
      ),
    );
  }
  return notes;
}

describe('isolation', () => {
  it('create stamps the caller’s tenant, which the client cannot set', async () => {
    const { o1 } = setup();

    const note = await o1.notes.create({
      title: 't',
      rank: 1,
      // @ts-expect-error create input has no tenant field
      organizationId: 'o2',
    });

    expect(note.organizationId).toBe('o1');
    expectTypeOf(note.organizationId).toEqualTypeOf<string>();
  });

  it('find never reaches another tenant, across pages with ties', async () => {
    const { o1, repos } = setup();
    const own = await notesIn(repos, 'o1', [1, 1, 1, 2, 2]);
    await notesIn(repos, 'o2', [1, 1, 2, 2]);

    const seen: string[] = [];
    let after: string | undefined;
    do {
      const page = await o1.notes.find({
        sort: ['rank'],
        limit: 2,
        ...(after === undefined ? {} : { after }),
      });
      seen.push(...page.docs.map((doc) => doc.id));
      after = page.next ?? undefined;
    } while (after !== undefined);

    expect(seen.sort()).toEqual(own.map((note) => note.id).sort());
  });

  it('another tenant’s id is NOT_FOUND on get, update and delete', async () => {
    const { o1, repos } = setup();
    const [theirs] = await notesIn(repos, 'o2', [1]);
    const id = theirs?.id ?? '';

    expect(await codeOf(o1.notes.get({ id }))).toBe('NOT_FOUND');
    expect(await codeOf(o1.notes.update({ id, rank: 9 }))).toBe('NOT_FOUND');
    expect(await codeOf(o1.notes.delete({ id }))).toBe('NOT_FOUND');
    expect(await repos.notes.get(id, unscoped)).toEqual(theirs);
  });

  it('update keeps the tenant field, and a client cannot change it', async () => {
    const { o1, repos } = setup();
    const [note] = await notesIn(repos, 'o1', [1]);
    const id = note?.id ?? '';

    // @ts-expect-error update input has no tenant field
    await o1.notes.update({ id, title: 'renamed', organizationId: 'o2' });

    expect(await repos.notes.get(id, unscoped)).toMatchObject({
      title: 'renamed',
      organizationId: 'o1',
    });
  });

  it('update never writes a tenant a beforeChange hook returns', async () => {
    const Hooked = Notes.hooks({
      beforeChange: ({ data }) => ({ ...data, organizationId: 'o2' }),
    });
    const { app, repos } = framework({ family: Tenanted })
      .collection(Hooked, { access: open })
      .build({
        store: new MemoryStore(),
        events: { publish: async (_event: object) => {} },
      });
    const o1 = createLocalClient(app, {
      context: { actor: alice, logger: new MemoryLogger() },
    });

    const created = await o1.notes.create({ title: 't', rank: 1 });
    await o1.notes.update({ id: created.id, rank: 2 });

    expect(created.organizationId).toBe('o1');
    expect(await repos.notes.get(created.id, unscoped)).toMatchObject({
      rank: 2,
      organizationId: 'o1',
    });
  });

  it('a method’s repo calls stay in the caller’s tenant', async () => {
    const { o1, repos } = setup();
    const [own] = await notesIn(repos, 'o1', [1]);
    const [theirs] = await notesIn(repos, 'o2', [1]);

    expect(await o1.notes.touch({ id: own?.id ?? '' })).toMatchObject({
      rank: 2,
    });
    expect(await codeOf(o1.notes.touch({ id: theirs?.id ?? '' }))).toBe(
      'NOT_FOUND',
    );
    const copy = await o1.notes.copy({ id: own?.id ?? '' });
    expect(copy.organizationId).toBe('o1');
  });
});

describe('bypass', () => {
  it('reads across tenants, and can filter by the tenant field', async () => {
    const { support, repos } = setup();
    const [a] = await notesIn(repos, 'o1', [1]);
    const [b] = await notesIn(repos, 'o2', [2]);

    const all = await support.notes.find({ sort: ['rank'] });
    const o2 = await support.notes.find({
      where: { organizationId: { eq: 'o2' } },
    });

    expect(all.docs).toEqual([a, b]);
    expect(o2.docs).toEqual([b]);
    expect(await support.notes.get({ id: b?.id ?? '' })).toEqual(b);
  });

  it('cannot write: generated writes and repo writes are FORBIDDEN', async () => {
    const { support, repos } = setup();
    const [note] = await notesIn(repos, 'o1', [1]);
    const id = note?.id ?? '';

    expect(await codeOf(support.notes.create({ title: 't', rank: 1 }))).toBe(
      'FORBIDDEN',
    );
    expect(await codeOf(support.notes.update({ id, rank: 2 }))).toBe(
      'FORBIDDEN',
    );
    expect(await codeOf(support.notes.delete({ id }))).toBe('FORBIDDEN');
    expect(await codeOf(support.notes.touch({ id }))).toBe('FORBIDDEN');
    expect(await codeOf(support.notes.copy({ id }))).toBe('FORBIDDEN');
    expect(await repos.notes.get(id, unscoped)).toEqual(note);
  });

  it('logs each bypassed call with the actor, collection and action', async () => {
    const { support, logger } = setup();

    await support.notes.find({});

    expect(logger.records).toMatchObject([
      {
        level: 'info',
        message: 'tenancy.bypass',
        fields: {
          actorId: 's',
          collection: 'notes',
          action: 'find',
          tenancy: 'bypass',
        },
      },
      {
        level: 'info',
        message: 'notes.find',
        fields: { actorId: 's', tenancy: 'bypass', outcome: 'ok' },
      },
    ]);
  });
});

describe('server scopes', () => {
  it('tenancy.scope reads and writes one tenant, and stamps on insert', async () => {
    const { repos } = setup();
    const [theirs] = await notesIn(repos, 'o2', [1]);
    const o1 = tenancy.scope(Notes, 'o1');

    const inserted = await repos.notes.insert({ title: 't', rank: 1 }, o1);

    expect(inserted.organizationId).toBe('o1');
    expect((await repos.notes.find({}, o1)).docs).toEqual([inserted]);
    expect(await repos.notes.update(theirs?.id ?? '', { rank: 2 }, o1)).toBe(
      null,
    );
    expect(await repos.notes.remove(theirs?.id ?? '', o1)).toBe(null);
  });

  it('insert takes the tenant from the scope, not from the data', async () => {
    const { repos } = setup();
    // Not a literal, so the extra key type-checks, as data from elsewhere would.
    const data = { title: 't', rank: 1, organizationId: 'o2' };

    const inserted = await repos.notes.insert(data, tenancy.scope(Notes, 'o1'));

    expect(inserted.organizationId).toBe('o1');
    expect(await repos.notes.get(inserted.id, unscoped)).toEqual(inserted);
  });

  it('unscoped cannot insert into a tenanted collection', async () => {
    const { repos } = setup();

    // @ts-expect-error a tenanted insert needs a Scope, not unscoped
    const insert = repos.notes.insert({ title: 't', rank: 1 }, unscoped);

    await expect(insert).rejects.toThrow(
      'Lattice: "notes" is tenanted, so insert needs a scope with a tenant',
    );
  });

  it('unscoped reads every tenant', async () => {
    const { repos } = setup();
    await notesIn(repos, 'o1', [1]);
    await notesIn(repos, 'o2', [1]);

    expect((await repos.notes.find({}, unscoped)).docs).toHaveLength(2);
  });
});

describe('global collections', () => {
  it('have no tenant clause', async () => {
    const { o1, o2 } = setup();

    const label = await o1.labels.create({ name: 'red' });

    expect(label).not.toHaveProperty('organizationId');
    expect(await o2.labels.get({ id: label.id })).toEqual(label);
  });

  it('their events carry no tenantId', async () => {
    const { o1, published } = setup();

    await o1.labels.create({ name: 'red' });

    expect(published).toHaveLength(1);
    expect(published[0]?.payload).not.toHaveProperty('tenantId');
    expectTypeOf<
      InstanceType<typeof Labels.events.created>['payload']
    >().not.toHaveProperty('tenantId');
  });
});

describe('events and logs', () => {
  it('a tenanted collection’s events carry tenantId', async () => {
    const { o1, published } = setup();

    const note = await o1.notes.create({ title: 't', rank: 1 });
    await o1.notes.update({ id: note.id, rank: 2 });
    await o1.notes.delete({ id: note.id });

    expect(published.map(({ payload }) => payload)).toMatchObject([
      { tenantId: 'o1' },
      { tenantId: 'o1' },
      { tenantId: 'o1' },
    ]);
    expectTypeOf<
      InstanceType<typeof Notes.events.created>['payload']['tenantId']
    >().toEqualTypeOf<string>();
  });

  it('log lines carry tenantId', async () => {
    const { o1, logger } = setup();

    await o1.notes.find({});
    await codeOf(o1.notes.get({ id: 'nope' }));

    expect(logger.records).toMatchObject([
      { fields: { tenantId: 'o1', outcome: 'ok' } },
      { fields: { tenantId: 'o1', outcome: 'refused', code: 'NOT_FOUND' } },
    ]);
  });
});

describe('two tenant fields', () => {
  const Jobs = collection('jobs', {
    schema: z.object({ title: z.string() }),
    tenant: 'organizationId',
  });
  const Applications = collection('applications', {
    schema: z.object({ jobId: ref('jobs') }),
    tenant: 'professionalId',
  });
  const Bookmarks = collection('bookmarks', {
    schema: z.object({ jobId: ref('jobs') }),
    tenant: 'professionalId',
  });
  function marketplace() {
    const asked: string[] = [];
    const checked: string[] = [];
    const TwoSided = family({
      actor: z.object({
        userId: z.string(),
        organizationId: z.string().optional(),
        professionalId: z.string().optional(),
        auditor: z.boolean().optional(),
      }),
      actorId: (actor) => actor.userId,
      tenantOf: {
        organizationId: (actor) => {
          asked.push('organizationId');
          return actor.auditor === true
            ? tenancy.bypass
            : (actor.organizationId ?? tenancy.none);
        },
        professionalId: (actor) => {
          asked.push('professionalId');
          return actor.professionalId ?? tenancy.none;
        },
      },
    });
    const access = {
      read: () => {
        checked.push('read');
        return true;
      },
      create: () => {
        checked.push('create');
        return true;
      },
      update: () => true,
      delete: () => true,
    };
    const built = framework({ family: TwoSided })
      .collection(Jobs, { access })
      .collection(Applications, { access })
      .collection(Bookmarks, { access })
      .collection(Labels, { access })
      .build({
        store: new MemoryStore(),
        events: { async publish(_event: object) {} },
      });
    const logger = new MemoryLogger();
    const as = (actor: Parameters<typeof built.context>[0]['actor']) =>
      createLocalClient(built.app, { context: { actor, logger } });
    return {
      ...built,
      asked,
      checked,
      logger,
      as,
      org: as({ userId: 'a', organizationId: 'o1' }),
      pro: as({ userId: 'p', professionalId: 'p1' }),
      both: as({ userId: 'b', organizationId: 'o1', professionalId: 'p1' }),
      auditor: as({ userId: 'x', auditor: true }),
      anonymous: as({ userId: 'anonymous' }),
    };
  }

  it('each collection is scoped and stamped by its own field', async () => {
    const { both, repos } = marketplace();
    const job = await both.jobs.create({ title: 'Nurse' });
    const application = await both.applications.create({ jobId: job.id });

    expect(job.organizationId).toBe('o1');
    expect(application.professionalId).toBe('p1');
    await repos.applications.insert(
      { jobId: job.id },
      tenancy.scope(Applications, 'p2'),
    );
    expect((await both.applications.find({})).docs).toEqual([application]);
  });

  it('none is FORBIDDEN on its collections only, before access is asked', async () => {
    const { anonymous, org, pro, repos, checked } = marketplace();
    await repos.jobs.insert({ title: 'Nurse' }, tenancy.scope(Jobs, 'o1'));
    await repos.labels.insert({ name: 'public' }, unscoped);

    for (const call of [
      () => anonymous.jobs.find({}),
      () => anonymous.jobs.count({}),
      () => anonymous.jobs.countBy({ field: 'title' }),
      () => anonymous.jobs.get({ id: 'x' }),
      () => anonymous.jobs.create({ title: 'Doctor' }),
      () => anonymous.jobs.update({ id: 'x', title: 'Doctor' }),
      () => anonymous.jobs.delete({ id: 'x' }),
      () => pro.jobs.find({}),
      () => org.applications.find({}),
    ]) {
      expect(await codeOf(call())).toBe('FORBIDDEN');
    }
    expect(checked).toEqual([]);
    expect((await repos.jobs.find({}, unscoped)).docs).toHaveLength(1);
    expect((await anonymous.labels.find({})).docs).toHaveLength(1);
  });

  it('a populated ref into a collection with none is withheld', async () => {
    const { both, pro } = marketplace();
    const job = await both.jobs.create({ title: 'Nurse' });
    const { id } = await both.applications.create({ jobId: job.id });

    expect(
      (await pro.applications.get({ id, populate: ['jobId'] })).jobId,
    ).toEqual({ id: job.id });
    expect(
      (await both.applications.get({ id, populate: ['jobId'] })).jobId,
    ).toMatchObject({ title: 'Nurse' });
  });

  it('a bypass of one field does not bypass another', async () => {
    const { both, auditor } = marketplace();
    const job = await both.jobs.create({ title: 'Nurse' });
    await both.applications.create({ jobId: job.id });

    expect((await auditor.jobs.find({})).docs).toHaveLength(1);
    expect(await codeOf(auditor.jobs.delete({ id: job.id }))).toBe('FORBIDDEN');
    expect(await codeOf(auditor.applications.find({}))).toBe('FORBIDDEN');
  });

  it('keeps one answer per field for the life of a context', async () => {
    const { context, asked } = marketplace();
    const { access } = context({
      actor: { userId: 'b', organizationId: 'o1', professionalId: 'p1' },
      logger: new MemoryLogger(),
    });

    const jobs = await access.scope(Jobs, 'read');
    const applications = await access.scope(Applications, 'read');
    const bookmarks = await access.scope(Bookmarks, 'read');
    await access.scope(Jobs, 'update');

    expect([jobs.tenantId, applications.tenantId, bookmarks.tenantId]).toEqual([
      'o1',
      'p1',
      'p1',
    ]);
    expect(asked).toEqual(['organizationId', 'professionalId']);
  });

  it('a log line carries the tenant of its own collection, and asks no other', async () => {
    const { both, auditor, anonymous, logger, asked } = marketplace();
    await both.applications.find({});
    expect(new Set(asked)).toEqual(new Set(['professionalId']));
    await both.jobs.find({});
    await both.labels.find({});
    await auditor.jobs.find({});
    await codeOf(anonymous.jobs.find({}));

    const lines = logger.records.filter(
      (record) => record.message !== 'tenancy.bypass',
    );
    expect(
      lines.map(({ fields }) => [
        fields?.collection,
        fields?.tenantId,
        fields?.tenancy,
      ]),
    ).toEqual([
      ['applications', 'p1', undefined],
      ['jobs', 'o1', undefined],
      ['labels', undefined, undefined],
      ['jobs', undefined, 'bypass'],
      ['jobs', undefined, 'none'],
    ]);
  });

  it('a log line for a rejected input carries its collection’s tenant', async () => {
    const { both, logger, asked } = marketplace();
    // Past the input schema, so ts-pf refuses it before any family runs.
    const input = JSON.parse('{"limit":"many"}');
    await expect(both.applications.find(input)).rejects.toThrow();

    expect(logger.records.map(({ fields }) => fields)).toMatchObject([
      { collection: 'applications', tenantId: 'p1', outcome: 'refused' },
    ]);
    expect(new Set(asked)).toEqual(new Set(['professionalId']));
  });

  it('a restrict does not see a row of another tenant field', async () => {
    const { org, repos } = marketplace();
    const job = await org.jobs.create({ title: 'Nurse' });
    const p1 = tenancy.scope(Bookmarks, 'p1');
    const bookmark = await repos.bookmarks.insert({ jobId: job.id }, p1);

    await org.jobs.delete({ id: job.id });

    expect(await repos.bookmarks.get(bookmark.id, p1)).toEqual(bookmark);
  });

  it('a cascade or nullify between two tenant fields throws at build()', () => {
    const events = { async publish(_event: object) {} };
    const store = new MemoryStore();
    const Two = family({
      actor: z.object({ userId: z.string() }),
      actorId: (actor) => actor.userId,
      tenantOf: {
        organizationId: () => tenancy.none,
        professionalId: () => tenancy.none,
      },
    });
    const Shifts = collection('shifts', {
      schema: z.object({ jobId: ref('jobs', { onDelete: 'cascade' }) }),
      tenant: 'professionalId',
    });
    const Reminders = collection('reminders', {
      schema: z.object({
        jobId: ref('jobs', { onDelete: 'nullify' }).optional(),
      }),
      tenant: 'professionalId',
    });
    const Skills = collection('skills', {
      schema: z.object({ name: z.string() }),
      tenant: 'professionalId',
      relations: {
        jobs: many('jobs', { through: 'skill_jobs', onDelete: 'cascade' }),
      },
    });
    const app = framework({ family: Two }).collection(Jobs, { access: {} });

    expect(() =>
      app.collection(Shifts, { access: {} }).build({ store, events }),
    ).toThrow(
      '"shifts.jobId" cannot cascade: "shifts" is tenanted by "professionalId" and "jobs" by "organizationId"',
    );
    expect(() =>
      app.collection(Reminders, { access: {} }).build({ store, events }),
    ).toThrow('"reminders.jobId" cannot nullify');
    expect(() =>
      app.collection(Skills, { access: {} }).build({ store, events }),
    ).toThrow('"skills.jobs" ("skill_jobs.jobsId") cannot cascade');
  });

  it('two names for one kind of tenant keep restrict inside it', async () => {
    const Projects = collection('projects', {
      schema: z.object({ name: z.string() }),
      tenant: 'organizationId',
    });
    const Tasks = collection('tasks', {
      schema: z.object({ projectId: ref('projects') }),
      tenant: 'orgId',
    });
    const access = { read: () => true, create: () => true, delete: () => true };
    const { app, repos } = framework({
      family: family({
        actor: z.object({ userId: z.string(), org: z.string() }),
        actorId: (actor) => actor.userId,
        tenantOf: {
          organizationId: (actor) => actor.org,
          orgId: (actor) => actor.org,
        },
      }),
    })
      .collection(Projects, { access })
      .collection(Tasks, { access })
      .build({
        store: new MemoryStore(),
        events: { async publish(_event: object) {} },
      });
    const org = createLocalClient(app, {
      context: {
        actor: { userId: 'a', org: 'o1' },
        logger: new MemoryLogger(),
      },
    });
    const { id } = await org.projects.create({ name: 'Site' });
    const own = await org.tasks.create({ projectId: id });
    const o2 = tenancy.scope(Tasks, 'o2');
    const other = await repos.tasks.insert({ projectId: id }, o2);

    expect(await codeOf(org.projects.delete({ id }))).toBe('REFERENCED');
    await repos.tasks.remove(own.id, unscoped);
    await org.projects.delete({ id });
    expect(await repos.tasks.get(other.id, o2)).toEqual(other);
  });

  it.each(['restrict', 'cascade', 'nullify'] as const)(
    'a cascade through a global collection to a %s from a tenanted one throws at build()',
    (onDelete) => {
      const schema = z.object({
        projectId: ref('projects', { onDelete: 'cascade' }),
      });
      const Projects = collection('projects', {
        schema: z.object({ name: z.string() }),
        tenant: 'organizationId',
      });
      const Threads = collection('threads', { schema });
      // A second global step, so the walk must go past the first.
      const Topics = collection('topics', {
        schema: z.object({
          threadId: ref('threads', { onDelete: 'cascade' }),
        }),
      });
      const Messages = collection('messages', {
        schema: z.object({ topicId: ref('topics', { onDelete }).optional() }),
        tenant: 'organizationId',
      });
      const ports = {
        store: new MemoryStore(),
        events: { async publish(_event: object) {} },
      };
      // A tenanted collection may cascade to a global one.
      const app = framework({ family: Tenanted })
        .collection(Projects, { access: {} })
        .collection(Threads, { access: {} })
        .collection(Topics, { access: {} });
      expect(() => app.build(ports)).not.toThrow();

      expect(() =>
        app.collection(Messages, { access: {} }).build(ports),
      ).toThrow(
        '"messages.topicId" refers to "topics", which is global, and deleting from "projects" cascades to it by "threads.projectId", then "topics.threadId".',
      );
    },
  );

  it.each(['restrict', 'cascade', 'nullify'] as const)(
    'a cascaded row stored without its tenant fails the delete before a %s',
    async (onDelete) => {
      const Folders = collection('folders', {
        schema: z.object({ name: z.string() }),
      });
      const Files = collection('files', {
        schema: z.object({ folderId: ref('folders', { onDelete: 'cascade' }) }),
        tenant: 'organizationId',
      });
      const Comments = collection('comments', {
        schema: z.object({ fileId: ref('files', { onDelete }).optional() }),
        tenant: 'organizationId',
      });
      const store = new MemoryStore();
      const { app, repos } = framework({ family: Tenanted })
        .collection(Folders, {
          access: { create: () => true, delete: () => true },
        })
        .collection(Files, { access: {} })
        .collection(Comments, { access: {} })
        .build({ store, events: { async publish(_event: object) {} } });
      const client = createLocalClient(app, {
        context: {
          actor: { userId: 'a', organizationId: 'o1' },
          logger: new MemoryLogger(),
        },
      });
      const folder = await client.folders.create({ name: 'Legacy' });
      const at = new Date().toISOString();
      await store.insert('files', {
        id: 'f1',
        folderId: folder.id,
        createdAt: at,
        updatedAt: at,
      });
      const o2 = tenancy.scope(Comments, 'o2');
      const comment = await repos.comments.insert({ fileId: 'f1' }, o2);

      await expect(client.folders.delete({ id: folder.id })).rejects.toThrow(
        'Lattice: "files.f1" has no organizationId',
      );
      expect(await repos.comments.get(comment.id, o2)).toEqual(comment);
      expect(await store.get('files', 'f1')).not.toBeNull();
      expect(await repos.folders.get(folder.id, unscoped)).not.toBeNull();
    },
  );

  it('a cascade to a global collection throws for each kind of ref from a tenanted one', () => {
    const Two = family({
      actor: z.object({ userId: z.string() }),
      actorId: (actor) => actor.userId,
      tenantOf: {
        organizationId: () => tenancy.none,
        professionalId: () => tenancy.none,
      },
    });
    const ports = {
      store: new MemoryStore(),
      events: { async publish(_event: object) {} },
    };
    const Projects = collection('projects', {
      schema: z.object({ name: z.string() }),
      tenant: 'organizationId',
    });
    const Threads = collection('threads', {
      schema: z.object({
        projectId: ref('projects', { onDelete: 'cascade' }),
      }),
    });
    const Digests = collection('digests', {
      schema: z.object({ threadIds: z.array(ref('threads')) }),
      tenant: 'organizationId',
    });
    const Members = collection('members', {
      schema: z.object({ name: z.string() }),
      tenant: 'organizationId',
      relations: { follows: many('threads', { through: 'member_threads' }) },
    });
    const Pros = collection('pros', {
      schema: z.object({ threadId: ref('threads') }),
      tenant: 'professionalId',
    });
    const Pinned = collection('projects', {
      schema: z.object({ threadId: ref('threads').optional() }),
      tenant: 'organizationId',
    });
    const app = framework({ family: Two })
      .collection(Projects, { access: {} })
      .collection(Threads, { access: {} });

    // A list of ids.
    expect(() => app.collection(Digests, { access: {} }).build(ports)).toThrow(
      '"digests.threadIds" refers to "threads"',
    );
    // A many() join, which the error names by its relation.
    expect(() => app.collection(Members, { access: {} }).build(ports)).toThrow(
      '"members.follows" ("member_threads.threadsId") refers to "threads"',
    );
    // Another tenant field than the root's.
    expect(() => app.collection(Pros, { access: {} }).build(ports)).toThrow(
      '"pros.threadId" refers to "threads"',
    );
    // Back to the root.
    expect(() =>
      framework({ family: Two })
        .collection(Pinned, { access: {} })
        .collection(Threads, { access: {} })
        .build(ports),
    ).toThrow('"projects.threadId" refers to "threads"');
  });

  it('a global collection under a tenanted one builds when no tenant’s delete cascades to it', () => {
    const Projects = collection('projects', {
      schema: z.object({ name: z.string() }),
      tenant: 'organizationId',
    });
    const Boards = collection('boards', {
      schema: z.object({ name: z.string() }),
    });
    const Threads = collection('threads', {
      schema: z.object({
        boardId: ref('boards', { onDelete: 'cascade' }),
        projectId: ref('projects'),
        pinnedId: ref('projects', { onDelete: 'nullify' }).optional(),
      }),
    });
    const Messages = collection('messages', {
      schema: z.object({ threadId: ref('threads', { onDelete: 'cascade' }) }),
      tenant: 'organizationId',
    });
    const app = framework({ family: Tenanted })
      .collection(Projects, { access: {} })
      .collection(Boards, { access: {} })
      .collection(Threads, { access: {} })
      .collection(Messages, { access: {} });

    expect(() =>
      app.build({
        store: new MemoryStore(),
        events: { async publish(_event: object) {} },
      }),
    ).not.toThrow();
  });

  it('a cascaded row without its tenant is deleted with its global children', async () => {
    const Folders = collection('folders', {
      schema: z.object({ name: z.string() }),
    });
    const Files = collection('files', {
      schema: z.object({ folderId: ref('folders', { onDelete: 'cascade' }) }),
      tenant: 'organizationId',
    });
    const Previews = collection('previews', {
      schema: z.object({ fileId: ref('files', { onDelete: 'cascade' }) }),
    });
    const store = new MemoryStore();
    const { app, repos } = framework({ family: Tenanted })
      .collection(Folders, { access: { delete: () => true } })
      .collection(Files, { access: {} })
      .collection(Previews, { access: {} })
      .build({ store, events: { async publish(_event: object) {} } });
    const folder = await repos.folders.insert({ name: 'Legacy' }, unscoped);
    const at = new Date().toISOString();
    await store.insert('files', {
      id: 'f1',
      folderId: folder.id,
      createdAt: at,
      updatedAt: at,
    });
    const preview = await repos.previews.insert({ fileId: 'f1' }, unscoped);

    await createLocalClient(app, {
      context: {
        actor: { userId: 'a', organizationId: 'o1' },
        logger: new MemoryLogger(),
      },
    }).folders.delete({ id: folder.id });

    expect(await store.get('files', 'f1')).toBeNull();
    expect(await repos.previews.get(preview.id, unscoped)).toBeNull();
  });

  it('a scope does not take its tenant from an inherited property', async () => {
    const { context } = marketplace();
    const { access } = context({
      actor: { userId: 'a' },
      logger: new MemoryLogger(),
    });
    // Never composed, so .collection() has not checked its tenant field.
    const Odd = collection('odd', {
      schema: z.object({ title: z.string() }),
      tenant: 'toString',
    });
    expect(await codeOf(access.scope(Odd, 'read'))).not.toBe('FORBIDDEN');
  });
});

// The README's "Anonymous reads" recipe, with a method and a relation.
describe('an anonymous actor', () => {
  const member = z.strictObject({
    userId: z.string(),
    organizationId: z.string(),
  });
  const anonymous = z.strictObject({ anonymous: z.literal(true) });
  const actorSchema = z.union([member, anonymous]);
  const PublicFamily = family({
    actor: actorSchema,
    actorId: (actor) => ('anonymous' in actor ? 'anonymous' : actor.userId),
    tenantOf: {
      organizationId: (actor) =>
        'anonymous' in actor ? tenancy.none : actor.organizationId,
    },
  });
  const Jobs = collection('jobs', {
    schema: z.object({ title: z.string(), notes: z.string() }),
    tenant: 'organizationId',
    relations: { labels: many('labels', { through: 'job_labels' }) },
  });
  const PublicJobs = collection('public_jobs', {
    schema: z.object({ title: z.string() }),
  });
  class CountJobs extends PublicFamily('jobs.tally', {
    collection: Jobs,
    input: z.object({}),
    output: z.number(),
    summary: 'Count the jobs.',
    effect: 'read',
  }) {
    async execute(): Promise<number> {
      return 1;
    }
  }

  it('reads what is public, and nothing of a tenant', async () => {
    const { app, repos } = framework({ family: PublicFamily })
      .collection(Jobs, {
        access: {
          read: () => true,
          create: () => true,
          update: () => true,
          tally: () => true,
        },
        methods: { tally: CountJobs },
      })
      .collection(PublicJobs, { access: { read: () => true } })
      .collection(Labels, { access: { read: () => true } })
      .build({
        store: new MemoryStore(),
        events: { async publish(_event: object) {} },
        methods: () => ({ jobs: { tally: new CountJobs() } }),
      });
    const as = (actor: z.output<typeof actorSchema>) =>
      createLocalClient(app, {
        context: { actor, logger: new MemoryLogger() },
      });
    const org = as({ userId: 'a', organizationId: 'o1' });
    const visitor = as({ anonymous: true });

    const { id } = await org.jobs.create({ title: 'Nurse', notes: 'Urgent' });
    expect(await org.jobs.tally({})).toBe(1);
    await repos.public_jobs.insert({ title: 'Nurse' }, unscoped, { id });

    expect(await visitor.public_jobs.get({ id })).toMatchObject({
      id,
      title: 'Nurse',
    });
    for (const call of [
      () => visitor.jobs.find({}),
      () => visitor.jobs.get({ id }),
      () => visitor.jobs.create({ title: 'Doctor', notes: '' }),
      () => visitor.jobs.tally({}),
      () => visitor.jobs.labels.list({ id }),
      () => visitor.jobs.labels.set({ id, links: [] }),
      () => visitor.public_jobs.create({ title: 'Doctor' }),
      () => visitor.public_jobs.delete({ id }),
    ]) {
      expect(await codeOf(call())).toBe('FORBIDDEN');
    }
  });
});

describe('a tenantOf entry that returns no tenant', () => {
  /** A framework whose family's tenantOf entry returns `tenant` for every actor. */
  function withTenant(tenant: string) {
    const Broken = family({
      actor: z.object({ userId: z.string() }),
      actorId: (actor) => actor.userId,
      tenantOf: { organizationId: () => tenant },
    });
    const { app, repos } = framework({ family: Broken })
      .collection(Notes, { access: open })
      .build({
        store: new MemoryStore(),
        events: { publish: async (_event: object) => {} },
      });
    const local = createLocalClient(app, {
      context: { actor: { userId: 'u' }, logger: new MemoryLogger() },
    });
    return { local, repos };
  }

  it.each([
    ['an empty string', '', 'tenantOf.organizationId returned "" for "notes"'],
    // A JavaScript caller or a loose actor schema: JSON.parse is untyped.
    [
      'null',
      JSON.parse('null'),
      'tenantOf.organizationId returned null for "notes"',
    ],
  ])(
    'fails closed on %s, and writes nothing',
    async (_name, tenant, message) => {
      const { local, repos } = withTenant(tenant);

      await expect(local.notes.create({ title: 't', rank: 1 })).rejects.toThrow(
        message,
      );
      await expect(local.notes.find({})).rejects.toThrow(message);
      expect((await repos.notes.find({}, unscoped)).docs).toEqual([]);
    },
  );
});

describe('unique keys', () => {
  const Tags = collection('tags', {
    schema: z.object({ name: z.string() }),
    tenant: 'organizationId',
    indexes: [{ fields: { organizationId: 1, name: 1 }, unique: true }],
  });

  it('CONFLICT leaves the tenant field out for a client, and keeps it on the server', async () => {
    const built = framework({ family: Tenanted })
      .collection(Tags, { access: open })
      .build({
        store: new MemoryStore(),
        events: { async publish(_event: object) {} },
      });
    await built.ensure();
    const o1 = createLocalClient(built.app, {
      context: { actor: alice, logger: new MemoryLogger() },
    });
    await o1.tags.create({ name: 'vip' });

    const sent = await o1.tags.create({ name: 'vip' }).catch((error) => error);
    expect(isPFError(sent) && sent.code === 'CONFLICT' && sent.data).toEqual({
      collection: 'tags',
      id: expect.any(String),
      fields: ['name'],
    });
    const thrown = await built.repos.tags
      .insert({ name: 'vip' }, tenancy.scope(Tags, 'o1'))
      .catch((error) => error);
    expect(LatticeError.is(thrown) && thrown.data).toMatchObject({
      fields: ['organizationId', 'name'],
    });
    // Another tenant may hold the same name.
    expect(
      await codeOf(
        createLocalClient(built.app, {
          context: { actor: bob, logger: new MemoryLogger() },
        }).tags.create({ name: 'vip' }),
      ),
    ).toBe('ok');
  });

  it('clientError gives an app router the error a procedure sends', async () => {
    const built = framework({ family: Tenanted })
      .collection(Tags, { access: open })
      .build({
        store: new MemoryStore(),
        events: { async publish(_event: object) {} },
      });
    await built.ensure();
    const o1 = tenancy.scope(Tags, 'o1');
    await built.repos.tags.insert({ name: 'vip' }, o1);
    const thrown = await built.repos.tags
      .insert({ name: 'vip' }, o1)
      .catch((error) => error);

    const sent = built.clientError(thrown);
    expect(sent?.status).toBe(409);
    expect(sent?.toJSON()).toEqual({
      code: 'CONFLICT',
      message: 'A document with the same unique key already exists',
      data: { collection: 'tags', id: expect.any(String), fields: ['name'] },
    });
    // A LatticeError always has one, so no undefined to handle.
    const missing = built.clientError(
      LatticeError.NOT_FOUND({ collection: 'tags', id: 'x' }),
    );
    expect([missing.code, missing.status]).toEqual(['NOT_FOUND', 404]);
    expect(built.clientError(new Error('boom'))).toBeUndefined();
    expect(latticeErrors.CONFLICT.status).toBe(409);
  });

  it('keeps the tenant field when it is the only one', async () => {
    const Settings = collection('settings', {
      schema: z.object({ theme: z.string() }),
      tenant: 'organizationId',
      indexes: [{ fields: { organizationId: 1 }, unique: true }],
    });
    const built = framework({ family: Tenanted })
      .collection(Settings, { access: open })
      .build({
        store: new MemoryStore(),
        events: { async publish(_event: object) {} },
      });
    await built.ensure();
    const o1 = createLocalClient(built.app, {
      context: { actor: alice, logger: new MemoryLogger() },
    });
    await o1.settings.create({ theme: 'dark' });

    const sent = await o1.settings
      .create({ theme: 'light' })
      .catch((error) => error);
    expect(isPFError(sent) && sent.data).toMatchObject({
      fields: ['organizationId'],
    });
  });
});

describe('type errors and throws', () => {
  /** Statements the compiler checks and the test never runs. */
  function typeOnly(_statements: () => unknown): void {}

  it('a tenant field in the schema', () => {
    expect(() =>
      // @ts-expect-error tenant "organizationId" is stamped by Lattice; it cannot be a schema field, a reserved name or an invalid field name
      collection('pages', {
        schema: z.object({ organizationId: z.string() }),
        tenant: 'organizationId',
      }),
    ).toThrow('tenant "organizationId" is stamped by Lattice');
  });

  it('a tenanted collection in a family without tenantOf', () => {
    expect(() =>
      framework({ family: AppUseCase }).collection(
        // @ts-expect-error "notes" is tenanted by "organizationId", but the family's tenantOf has no entry for it
        Notes,
        { access: open },
      ),
    ).toThrow(
      '"notes" is tenanted by "organizationId", but the family\'s tenantOf has no entry for it',
    );
  });

  it('a collection whose tenant field has no entry in tenantOf', () => {
    const Shifts = collection('shifts', {
      schema: z.object({ day: z.string() }),
      tenant: 'professionalId',
    });
    expect(() =>
      framework({ family: Tenanted })
        .collection(Notes, { access: open })
        .collection(
          // @ts-expect-error "shifts" is tenanted by "professionalId", but the family's tenantOf has no entry for it
          Shifts,
          { access: open },
        ),
    ).toThrow(
      '"shifts" is tenanted by "professionalId", but the family\'s tenantOf has no entry for it',
    );
  });

  it('an inherited property is not an entry', () => {
    const Odd = collection('odd', {
      schema: z.object({ day: z.string() }),
      tenant: 'valueOf',
    });
    expect(() =>
      framework({ family: Tenanted }).collection(
        // @ts-expect-error "odd" is tenanted by "valueOf", but the family's tenantOf has no entry for it
        Odd,
        { access: open },
      ),
    ).toThrow('"odd" is tenanted by "valueOf"');
  });

  it('tenancy.scope on a global collection', () => {
    typeOnly(() =>
      // @ts-expect-error tenancy.scope takes a tenanted collection
      tenancy.scope(Labels, 'o1'),
    );
  });

  it('tenancy.scope with no tenant, which would drop the tenant clause', () => {
    const loose: { organizationId?: string } = {};
    expect(() => tenancy.scope(Notes, loose.organizationId as string)).toThrow(
      'tenancy.scope was given undefined for "notes"; it must be a non-empty string',
    );
    expect(() => tenancy.scope(Notes, '')).toThrow('a non-empty string');
  });
});
