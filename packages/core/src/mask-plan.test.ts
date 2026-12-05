import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { type Masked, marked } from './marker.js';
import { applyMask, maskedCollections, maskPlan } from './mask.js';

// The plan, tested directly: each case is a shape a method's output can
// take. mask.test.ts and hidden.test.ts cover the same rules end to end.
const talentEmail = { collection: 'talent', field: 'email' } as const;
const companyEmail = { collection: 'company', field: 'email' } as const;

/** Masks `value` under `schema`, withholding the fields in `withheld`. */
function mask(
  schema: z.ZodType,
  value: unknown,
  withheld: readonly Masked[] = [],
) {
  const plan = maskPlan(schema, 'test');
  if (plan === undefined) return value;
  return applyMask(plan, value, (mark) =>
    withheld.some(
      (one) => one.collection === mark.collection && one.field === mark.field,
    ),
  );
}

describe('mask plan', () => {
  it('applies every branch mark on a key', () => {
    const schema = z.union([
      z.object({ email: z.optional(marked(z.string(), companyEmail)) }),
      z.object({ email: z.optional(marked(z.string(), talentEmail)) }),
    ]);
    const plan = maskPlan(schema, 'test');
    expect(plan && [...maskedCollections(plan)].sort()).toEqual([
      'company',
      'talent',
    ]);
    expect(mask(schema, { email: 'e' }, [talentEmail])).toEqual({});
  });

  it('cuts a masked object field to its declared keys', () => {
    const schema = z.object({
      profile: z.optional(marked(z.object({ bio: z.string() }), talentEmail)),
    });
    expect(mask(schema, { profile: { bio: 'b', internal: 's' } })).toEqual({
      profile: { bio: 'b' },
    });
  });

  it('rebuilds an object with a prototype, so its toJSON cannot send more', () => {
    class Doc {
      name = 'n';
      toJSON() {
        return { name: this.name, ssn: 'secret' };
      }
    }
    const out = mask(z.object({ name: z.string() }), new Doc());
    expect(JSON.stringify(out)).toBe('{"name":"n"}');
  });

  it('cuts items past a tuple with no rest', () => {
    const schema = z.tuple([z.object({ name: z.string() })]);
    expect(
      mask(schema, [
        { name: 'a', ssn: 's' },
        { name: 'b', ssn: 's' },
      ]),
    ).toEqual([{ name: 'a' }]);
  });

  it('keeps a value it has nothing to cut, by reference', () => {
    const value = { name: 'a', tags: ['x'] };
    expect(
      mask(z.object({ name: z.string(), tags: z.array(z.string()) }), value),
    ).toBe(value);
  });

  it('throws on a schema it cannot see through', () => {
    const doc = z.object({ name: z.string() });
    expect(() => maskPlan(z.map(z.string(), doc), 'test')).toThrow(
      'has a map schema, which Lattice cannot see through',
    );
    expect(() => maskPlan(z.set(doc), 'test')).toThrow('has a set schema');
    const Node = z.object({
      name: z.string(),
      get children() {
        return z.array(Node);
      },
    });
    expect(() => maskPlan(Node, 'test')).toThrow('is recursive');
  });

  it('builds a plan for unions nested in unions in linear time', () => {
    let schema: z.ZodType = z.object({ name: z.string() });
    for (let depth = 0; depth < 12; depth++) {
      const keys = Object.fromEntries(
        Array.from({ length: 12 }, (_, key) => [`k${key}`, schema]),
      );
      schema = z.union([z.object(keys), z.record(z.string(), schema)]);
    }
    const started = performance.now();
    maskPlan(schema, 'test');
    expect(performance.now() - started).toBeLessThan(1000);
  });
});
