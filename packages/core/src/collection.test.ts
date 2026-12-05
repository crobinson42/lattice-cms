import { Event, type EventClass } from 'hexok';
import { describe, expect, expectTypeOf, it } from 'vitest';
import { z } from 'zod';
import { type CollectionEvent, collection } from './index.js';

describe('collection()', () => {
  it('rejects field names that collide, at compile time and at runtime', () => {
    expect(() =>
      // @ts-expect-error id is a system field
      collection('a', { schema: z.object({ id: z.string() }) }),
    ).toThrow('"id" is a reserved field name');
    expect(() =>
      // @ts-expect-error createdAt is a system field
      collection('a', { schema: z.object({ createdAt: z.string() }) }),
    ).toThrow('"createdAt" is a reserved field name');
    expect(() =>
      // @ts-expect-error updatedAt is a system field
      collection('a', { schema: z.object({ updatedAt: z.string() }) }),
    ).toThrow('"updatedAt" is a reserved field name');
    expect(() =>
      // @ts-expect-error and combines filters
      collection('a', { schema: z.object({ and: z.string() }) }),
    ).toThrow('"and" is a reserved field name');
    expect(() =>
      // @ts-expect-error or combines filters
      collection('a', { schema: z.object({ or: z.string() }) }),
    ).toThrow('"or" is a reserved field name');
    expect(() =>
      // @ts-expect-error if is kept for a condition beside an update's fields
      collection('a', { schema: z.object({ if: z.string() }) }),
    ).toThrow('"if" is a reserved field name');
    expect(() =>
      // @ts-expect-error a leading _ is kept for Lattice's system fields
      collection('a', { schema: z.object({ _version: z.number() }) }),
    ).toThrow('"_version" is a reserved field name');
    expect(() =>
      // @ts-expect-error the tenant follows the same rule
      collection('a', {
        schema: z.object({ name: z.string() }),
        tenant: '_org',
      }),
    ).toThrow('tenant "_org" is stamped by Lattice');
    expect(() =>
      // @ts-expect-error if is reserved for the tenant too
      collection('a', { schema: z.object({ name: z.string() }), tenant: 'if' }),
    ).toThrow('tenant "if" is stamped by Lattice');
    // An _ after the first character is fine.
    expect(
      collection('a', { schema: z.object({ deal_id: z.string() }) }).slug,
    ).toBe('a');
  });

  it('rejects names a store would misread, at compile time and at runtime', () => {
    const invalid =
      'is not a valid field name: it contains ".", starts with "$" or is "_id"';
    expect(() =>
      // @ts-expect-error a dot reads as a path
      collection('a', { schema: z.object({ 'a.b': z.string() }) }),
    ).toThrow(`"a.b" ${invalid}`);
    expect(() =>
      // @ts-expect-error a leading $ reads as an operator
      collection('a', { schema: z.object({ $set: z.string() }) }),
    ).toThrow(`"$set" ${invalid}`);
    expect(() =>
      // @ts-expect-error _id is where a store keeps id
      collection('a', { schema: z.object({ _id: z.string() }) }),
    ).toThrow(`"_id" ${invalid}`);
    expect(() =>
      // @ts-expect-error the tenant field follows the same rule
      collection('a', {
        schema: z.object({ name: z.string() }),
        tenant: 'org.id',
      }),
    ).toThrow('tenant "org.id" is stamped by Lattice');
    // A $ after the first character, or _id inside a name, is fine.
    expect(
      collection('a', {
        schema: z.object({ price$: z.number(), a_id: z.string() }),
      }).slug,
    ).toBe('a');
  });
});

describe('collection() field forms', () => {
  it('rejects a Date, at the top level also at compile time', () => {
    expect(() =>
      // @ts-expect-error a Date reaches HTTP clients as a string
      collection('a', { schema: z.object({ at: z.date() }) }),
    ).toThrow(
      'Lattice: "a.at" is a Date; store an ISO string (z.iso.datetime())',
    );
    expect(() =>
      // @ts-expect-error an optional Date too
      collection('a', { schema: z.object({ at: z.date().optional() }) }),
    ).toThrow('"a.at" is a Date');
    expect(() =>
      collection('a', {
        schema: z.object({ meta: z.object({ at: z.date() }) }),
      }),
    ).toThrow(
      'Lattice: "a.meta.at" is a Date; store an ISO string (z.iso.datetime())',
    );
    expect(() =>
      collection('a', { schema: z.object({ log: z.array(z.date()) }) }),
    ).toThrow('"a.log[]" is a Date');
  });

  it('rejects a transform anywhere', () => {
    expect(() =>
      collection('a', {
        schema: z.object({ title: z.string().transform((s) => s.trim()) }),
      }),
    ).toThrow('Lattice: "a.title" has a transform; use a beforeChange hook');
    expect(() =>
      collection('a', {
        schema: z.object({
          meta: z
            .object({ n: z.string().pipe(z.coerce.number()).optional() })
            .nullable(),
        }),
      }),
    ).toThrow('Lattice: "a.meta.n" has a transform; use a beforeChange hook');
    expect(() =>
      collection('a', {
        schema: z.object({
          tag: z.union([z.literal('a'), z.preprocess(String, z.string())]),
        }),
      }),
    ).toThrow('"a.tag" has a transform');
  });
});

describe('collection() indexes', () => {
  const schema = z.object({ stage: z.string(), amount: z.number() });

  it('names fields of the stored document: the schema, system fields and the tenant', () => {
    const Deals = collection('deals', {
      schema,
      tenant: 'organizationId',
      indexes: [
        { fields: { organizationId: 1, stage: 1, createdAt: -1 } },
        { fields: { organizationId: 1, amount: -1 }, unique: true },
      ],
    });
    expect(Deals.indexes).toEqual([
      { fields: { organizationId: 1, stage: 1, createdAt: -1 } },
      { fields: { organizationId: 1, amount: -1 }, unique: true },
    ]);
    expect(Object.keys(Deals.indexes[0]?.fields ?? {})).toEqual([
      'organizationId',
      'stage',
      'createdAt',
    ]);
    expect(collection('plain', { schema }).indexes).toEqual([]);
  });

  it('an unknown field is a compile error and a throw', () => {
    expect(() =>
      collection('deals', {
        schema,
        // @ts-expect-error 'stages' does not exist on the deals document
        indexes: [{ fields: { stages: 1 } }],
      }),
    ).toThrow('an index on "deals" names "stages", which is not a field');
    expect(() =>
      collection('deals', {
        schema,
        // @ts-expect-error a global collection has no tenant field
        indexes: [{ fields: { organizationId: 1 } }],
      }),
    ).toThrow('names "organizationId", which is not a field');
  });

  it('a unique index on a tenanted collection without the tenant field is a compile error and a throw', () => {
    expect(() =>
      collection('deals', {
        schema,
        tenant: 'organizationId',
        // @ts-expect-error organizationId is missing from a unique index
        indexes: [{ fields: { amount: 1 }, unique: true }],
      }),
    ).toThrow(
      'a unique index on "deals" leaves out the tenant field "organizationId", so it would clash across tenants',
    );
    // A non-unique index may leave it out, as a lookup across tenants does.
    expect(
      collection('deals', {
        schema,
        tenant: 'organizationId',
        indexes: [{ fields: { amount: 1 } }],
      }).indexes,
    ).toEqual([{ fields: { amount: 1 } }]);
    // A unique index may put the tenant field anywhere.
    expect(
      collection('deals', {
        schema,
        tenant: 'organizationId',
        indexes: [{ fields: { amount: 1, organizationId: 1 }, unique: true }],
      }).indexes,
    ).toHaveLength(1);
  });

  it('an index with no fields throws', () => {
    expect(() =>
      collection('deals', { schema, indexes: [{ fields: {} }] }),
    ).toThrow('an index on "deals" names no fields');
  });

  it('present lists fields of a unique index', () => {
    const Contacts = collection('contacts', {
      schema: z.object({ emails: z.array(z.string()) }),
      tenant: 'organizationId',
      indexes: [
        {
          fields: { organizationId: 1, emails: 1 },
          unique: true,
          present: ['emails'],
        },
      ],
    });
    expect(Contacts.indexes).toEqual([
      {
        fields: { organizationId: 1, emails: 1 },
        unique: true,
        present: ['emails'],
      },
    ]);
    expect(() =>
      collection('deals', {
        schema,
        // @ts-expect-error 'stages' does not exist on the deals document
        indexes: [{ fields: { stage: 1 }, unique: true, present: ['stages'] }],
      }),
    ).toThrow('has present "stages", which is not one of its fields');
    expect(() =>
      collection('deals', {
        schema,
        indexes: [{ fields: { stage: 1 }, unique: true, present: ['amount'] }],
      }),
    ).toThrow('has present "amount", which is not one of its fields');
    expect(() =>
      collection('deals', {
        schema,
        indexes: [
          { fields: { stage: 1 }, unique: true, present: ['stage', 'stage'] },
        ],
      }),
    ).toThrow('or is named twice');
    expect(() =>
      collection('deals', {
        schema,
        indexes: [{ fields: { stage: 1 }, present: ['stage'] }],
      }),
    ).toThrow('an index on "deals" has present but is not unique');
    expect(() =>
      collection('deals', {
        schema,
        indexes: [{ fields: { stage: 1 }, unique: true, present: [] }],
      }),
    ).toThrow('an index on "deals" has an empty present');
  });
});

describe('event types', () => {
  // Named types, so an app's declarations refer to each event class instead
  // of spelling it out.
  it('name the class hexok builds, and each generated event', () => {
    const shape = { title: z.string() };
    const Notes = collection('notes', {
      schema: z.object(shape),
      tenant: 'organizationId',
    });
    const payload = z.object({ id: z.string() });

    expectTypeOf(Event('note.pinned', payload)).toEqualTypeOf<
      EventClass<'note.pinned', typeof payload>
    >();
    expectTypeOf(Notes.events.created).toEqualTypeOf<
      CollectionEvent<'created', 'notes', typeof shape, 'organizationId'>
    >();
    expectTypeOf(Notes.events.updated).toEqualTypeOf<
      CollectionEvent<'updated', 'notes', typeof shape, 'organizationId'>
    >();
    expect(Notes.events.updated.token).toBe('notes.updated');
    const doc = {
      id: 'n1',
      title: 'A note',
      organizationId: 'o1',
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:00:00.000Z',
    };
    const event = new Notes.events.updated({
      doc,
      previous: doc,
      actorId: 'u1',
      tenantId: 'o1',
    });
    expectTypeOf(event.payload.previous.title).toEqualTypeOf<string>();
  });
});
