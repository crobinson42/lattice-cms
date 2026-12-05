import { z } from 'zod';
import { CallAccess } from './access.js';
import { LatticeError } from './errors.js';
import { type Masked, marked, markOf } from './marker.js';
import { innerOf } from './where.js';

/**
 * The shapes a collection's outputs are built from: `stored`, with each
 * maskable and hidden field marked, and `client`, with each marked and
 * optional. A hidden field's client schema is `never`: no client receives
 * it, and the mask removes it wherever the field's marker goes, through
 * `.pick()` and `.extend()` too. Its static type leaves it out
 * (`ClientOutput`).
 */
export function maskShapes(
  slug: string,
  shape: z.core.$ZodShape,
  maskable: readonly string[],
  hidden: readonly string[],
): { readonly stored: z.core.$ZodShape; readonly client: z.core.$ZodShape } {
  const stored: Record<string, z.core.$ZodType> = { ...shape };
  const client: Record<string, z.core.$ZodType> = { ...shape };
  for (const field of hidden) {
    const schema = shape[field];
    if (schema === undefined) continue;
    const mark = { collection: slug, field, hidden: true } as const;
    stored[field] = marked(schema, mark);
    client[field] = z
      .optional(marked(z.never(), mark))
      .describe('Never sent to a client.');
  }
  for (const field of maskable) {
    const schema = shape[field];
    if (schema === undefined) continue;
    const mark = marked(schema, { collection: slug, field });
    stored[field] = mark;
    // The description reaches JSON Schema, so OpenAPI and MCP say why.
    client[field] = z
      .optional(mark)
      .describe('Withheld when the caller may not read it.');
  }
  return { stored, client };
}

/**
 * What a client receives of an output: each object cut to the keys its
 * schema declares, as a Zod parse would, with each withheld field removed.
 * Built once per procedure from its output schema. Cutting undeclared keys
 * keeps a field out of an output that does not declare it, such as a
 * method's `clientOutput.pick({ name: true })` that returns a whole document
 * (0064).
 */
export type MaskPlan = {
  /** Applies when the value is an object. */
  readonly object?: ObjectPlan;
  /** Applies when the value is an array. */
  readonly list?: ListPlan;
};
type KeyPlan = {
  /** The key's marks, one from each branch that marks it. */
  readonly masked: readonly Masked[];
  readonly child?: MaskPlan;
};
type ObjectPlan = {
  /** Every declared key, with what to do to its value. */
  readonly keys: ReadonlyMap<string, KeyPlan>;
  /** An undeclared key: cut, kept whole, or kept under a plan. */
  readonly extra: MaskPlan | 'keep' | 'cut';
};
type ListPlan = {
  /** Each fixed item's plan; undefined keeps it whole. */
  readonly items: readonly (MaskPlan | undefined)[];
  /** An item past `items`: kept under a plan, kept whole, or cut. */
  readonly rest: MaskPlan | 'keep' | 'cut';
};

/** The name of a schema kind Lattice cannot see through, or undefined. */
function opaque(schema: z.core.$ZodType): string | undefined {
  if (schema instanceof z.core.$ZodLazy) return 'z.lazy()';
  if (schema instanceof z.core.$ZodPipe) return 'a pipe or transform';
  if (schema instanceof z.core.$ZodTransform) return 'a transform';
  if (schema instanceof z.core.$ZodCustom) return 'z.custom()';
  if (schema instanceof z.core.$ZodAny) return 'z.any()';
  if (schema instanceof z.core.$ZodUnknown) return 'z.unknown()';
  if (schema instanceof z.core.$ZodPromise) return 'z.promise()';
  return undefined;
}

/** Schema kinds that hold no object or array, so nothing in them is cut. */
const leaves: ReadonlySet<string> = new Set([
  'string',
  'number',
  'int',
  'bigint',
  'boolean',
  'null',
  'undefined',
  'void',
  'date',
  'enum',
  'literal',
  'never',
  'nan',
  'template_literal',
  'symbol',
]);

/**
 * The mask plan of an output schema, or undefined when it holds no object
 * or array. `where` names the procedure, for errors. It sees through
 * objects, arrays, records, tuples, unions, intersections, the wrappers
 * `innerOf` knows, and plain values. Any other schema throws, so no field
 * can pass inside one. A masked field must be optional where it sits: a
 * client may not receive it.
 */
export function maskPlan(
  schema: z.core.$ZodType,
  where: string,
): MaskPlan | undefined {
  const fail = (message: string): never => {
    throw new Error(`Lattice: the output of "${where}" ${message}`);
  };
  // A schema used twice gets one plan, and plans merge once per set, so a
  // union nested in unions costs no more than its parts.
  const plans = new Map<z.core.$ZodType, MaskPlan | undefined>();
  const visiting = new Set<z.core.$ZodType>();
  const ids = new Map<MaskPlan, number>();
  const merges = new Map<string, MaskPlan | undefined>();

  /** `node`'s plan. `marked` skips the check of a marked field's own mark. */
  const visit = (
    node: z.core.$ZodType,
    marked = false,
  ): MaskPlan | undefined => {
    const mark = markOf(node);
    if (mark !== undefined && !marked) {
      fail(
        `holds ${mark.collection}.${mark.field} where it is required; declare it optional: use the collection's clientOutput`,
      );
    }
    const kind = opaque(node);
    if (kind !== undefined) {
      fail(
        `has ${kind}, which Lattice cannot see through to mask a field; declare a plain schema`,
      );
    }
    const inner = innerOf(node);
    if (inner !== undefined) return visit(inner, marked);
    if (leaves.has(node._zod.def.type)) return undefined;
    if (plans.has(node)) return plans.get(node);
    if (visiting.has(node)) {
      fail(
        'is recursive, which Lattice cannot see through to mask a field; declare a plain schema',
      );
    }
    visiting.add(node);
    const plan = build(node);
    visiting.delete(node);
    plans.set(node, plan);
    return plan;
  };

  const build = (node: z.core.$ZodType): MaskPlan | undefined => {
    if (node instanceof z.core.$ZodObject) {
      const keys = new Map<string, KeyPlan>();
      for (const [key, field] of Object.entries(node._zod.def.shape)) {
        const found = maskedField(field);
        if (found !== undefined && !found.optional) {
          fail(
            `holds ${found.masked.collection}.${found.masked.field} where it is required, as "${key}"; declare it optional: use the collection's clientOutput`,
          );
        }
        const child =
          found === undefined ? visit(field) : visit(found.node, true);
        keys.set(key, {
          masked: found === undefined ? [] : [found.masked],
          ...(child === undefined ? {} : { child }),
        });
      }
      return { object: { keys, extra: extraOf(node._zod.def.catchall) } };
    }
    if (node instanceof z.core.$ZodRecord) {
      return {
        object: { keys: new Map(), extra: extraOf(node._zod.def.valueType) },
      };
    }
    if (node instanceof z.core.$ZodArray) {
      return {
        list: { items: [], rest: visit(node._zod.def.element) ?? 'keep' },
      };
    }
    if (node instanceof z.core.$ZodTuple) {
      const { items, rest } = node._zod.def;
      return {
        list: {
          items: items.map((item) => visit(item)),
          rest: rest === null ? 'cut' : (visit(rest) ?? 'keep'),
        },
      };
    }
    if (node instanceof z.core.$ZodUnion) {
      return merge(
        node._zod.def.options.flatMap((option) => visit(option) ?? []),
      );
    }
    if (node instanceof z.core.$ZodIntersection) {
      const { left, right } = node._zod.def;
      return merge([left, right].flatMap((side) => visit(side) ?? []));
    }
    return fail(
      `has a ${node._zod.def.type} schema, which Lattice cannot see through to mask a field; declare a plain schema`,
    );
  };

  /** What an object does with an undeclared key, from its catchall. */
  const extraOf = (
    catchall: z.core.$ZodType | undefined,
  ): ObjectPlan['extra'] => {
    if (catchall === undefined || catchall instanceof z.core.$ZodNever) {
      return 'cut';
    }
    if (
      catchall instanceof z.core.$ZodUnknown ||
      catchall instanceof z.core.$ZodAny
    ) {
      fail(
        'has an object that passes unknown keys through (z.looseObject(), .loose(), .passthrough()), so Lattice cannot cut a field it does not declare; declare a plain z.object()',
      );
    }
    return visit(catchall) ?? 'keep';
  };

  /**
   * The branches of a union or an intersection as one plan. The value may
   * match any branch, so an object keeps a key any branch declares, and
   * every branch's marks apply. A key is only ever removed, so this can
   * over-mask a same-named key of another branch, never under-mask.
   */
  const merge = (branches: readonly MaskPlan[]): MaskPlan | undefined => {
    const unique = [...new Set(branches)];
    if (unique.length <= 1) return unique[0];
    const key = unique
      .map((plan) => {
        const id = ids.get(plan) ?? ids.size;
        ids.set(plan, id);
        return id;
      })
      .sort((a, b) => a - b)
      .join(',');
    if (merges.has(key)) return merges.get(key);
    const objects = unique.flatMap((plan) => plan.object ?? []);
    const lists = unique.flatMap((plan) => plan.list ?? []);
    const object = objects.length <= 1 ? objects[0] : mergeObjects(objects);
    const list = lists.length <= 1 ? lists[0] : mergeLists(lists);
    const merged =
      object === undefined && list === undefined
        ? undefined
        : {
            ...(object === undefined ? {} : { object }),
            ...(list === undefined ? {} : { list }),
          };
    merges.set(key, merged);
    return merged;
  };

  /** Rules for a value from several branches: cut only if all cut it. */
  const mergeRules = (
    rules: readonly (MaskPlan | 'keep' | 'cut')[],
  ): MaskPlan | 'keep' | 'cut' =>
    rules.every((rule) => rule === 'cut')
      ? 'cut'
      : (merge(
          rules.flatMap((rule) => (typeof rule === 'object' ? [rule] : [])),
        ) ?? 'keep');

  const mergeObjects = (objects: readonly ObjectPlan[]): ObjectPlan => {
    const keys = new Map<string, KeyPlan>();
    const names = new Set(objects.flatMap((object) => [...object.keys.keys()]));
    for (const name of names) {
      const masked: Masked[] = [];
      const children: MaskPlan[] = [];
      for (const { keys: own, extra } of objects) {
        const entry = own.get(name);
        // A branch that does not declare the key holds it as an extra.
        if (entry === undefined) {
          if (typeof extra === 'object') children.push(extra);
          continue;
        }
        masked.push(...entry.masked);
        if (entry.child !== undefined) children.push(entry.child);
      }
      const child = merge(children);
      keys.set(name, { masked, ...(child === undefined ? {} : { child }) });
    }
    return { keys, extra: mergeRules(objects.map(({ extra }) => extra)) };
  };

  const mergeLists = (lists: readonly ListPlan[]): ListPlan => {
    const length = Math.max(...lists.map(({ items }) => items.length));
    const at = (index: number) =>
      merge(
        lists.flatMap(({ items, rest }) => {
          const rule = index < items.length ? items[index] : rest;
          return typeof rule === 'object' ? [rule] : [];
        }),
      );
    return {
      items: Array.from({ length }, (_, index) => at(index)),
      rest: mergeRules(lists.map(({ rest }) => rest)),
    };
  };

  return visit(schema);
}

/**
 * The masked field an object property holds, seen through its wrappers:
 * its mark, the marked schema, and whether the property may be absent.
 * Undefined for an unmasked property.
 */
function maskedField(
  field: z.core.$ZodType,
): { masked: Masked; node: z.core.$ZodType; optional: boolean } | undefined {
  let current: z.core.$ZodType | undefined = field;
  let optional = false;
  while (current !== undefined) {
    if (current instanceof z.core.$ZodOptional) optional = true;
    const mark = markOf(current);
    if (mark !== undefined) return { masked: mark, node: current, optional };
    current = innerOf(current);
  }
  return undefined;
}

/** The collections a plan masks fields of. */
export function maskedCollections(plan: MaskPlan): Set<string> {
  const slugs = new Set<string>();
  const seen = new Set<MaskPlan>();
  const visit = (node: MaskPlan | 'keep' | 'cut' | undefined): void => {
    if (typeof node !== 'object' || seen.has(node)) return;
    seen.add(node);
    if (node.object !== undefined) {
      for (const { masked, child } of node.object.keys.values()) {
        for (const mark of masked) slugs.add(mark.collection);
        visit(child);
      }
      visit(node.object.extra);
    }
    if (node.list !== undefined) {
      for (const item of node.list.items) visit(item);
      visit(node.list.rest);
    }
  };
  visit(plan);
  return slugs;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isPlain(value: object): boolean {
  const prototype: unknown = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

/**
 * `value` cut to what `plan` declares, with each field `withheld` says to
 * remove taken out. It copies only what it changes, so a document the use
 * case still holds is not changed.
 */
export function applyMask(
  plan: MaskPlan,
  value: unknown,
  withheld: (masked: Masked) => boolean,
): unknown {
  const apply = (rule: MaskPlan | 'keep' | undefined, item: unknown) =>
    rule === undefined || rule === 'keep'
      ? item
      : applyMask(rule, item, withheld);
  if (Array.isArray(value)) {
    const { list } = plan;
    if (list === undefined) return value;
    const out: unknown[] = [];
    let changed = false;
    for (let index = 0; index < value.length; index++) {
      const rule = index < list.items.length ? list.items[index] : list.rest;
      if (rule === 'cut') {
        changed = true;
        break;
      }
      const item: unknown = value[index];
      const next = apply(rule, item);
      if (next !== item) changed = true;
      out.push(next);
    }
    return changed ? out : value;
  }
  const { object } = plan;
  // A date in a union with an object holds no field to cut.
  if (object === undefined || !isRecord(value) || value instanceof Date) {
    return value;
  }
  // An object with a prototype, such as a class with `toJSON()`, is rebuilt
  // from its own keys, so nothing it serializes passes the cut.
  let changed = !isPlain(value);
  const kept: [string, unknown][] = [];
  for (const [key, item] of Object.entries(value)) {
    const known = object.keys.get(key);
    const rule =
      known === undefined
        ? object.extra
        : known.masked.some((mark) => withheld(mark))
          ? 'cut'
          : known.child;
    if (rule === 'cut') {
      changed = true;
      continue;
    }
    const next = apply(rule, item);
    if (next !== item) changed = true;
    kept.push([key, next]);
  }
  return changed ? Object.fromEntries(kept) : value;
}

/**
 * Refuses, as VALIDATION, a `where`, `sort` or countBy `field` on a read, or an
 * update patch, that names a field withheld from the caller (0031, 0035).
 * A query would reveal it through which rows match or their order, and an
 * update would change a value the caller cannot see. The family guard runs
 * it on every use case, and the generated bodies run it again (0036), so a
 * body called from an override skips nothing.
 */
export async function refuseWithheld(
  access: CallAccess,
  collection: {
    readonly slug: string;
    readonly maskable: readonly string[];
    readonly hidden: readonly string[];
  },
  action: string,
  input: unknown,
): Promise<void> {
  if (
    action !== 'find' &&
    action !== 'count' &&
    action !== 'countBy' &&
    action !== 'update'
  ) {
    return;
  }
  const withheld = await CallAccess.withheld(access, collection);
  if (withheld.size === 0) return;
  const issues =
    action === 'update'
      ? withheldWrites(input, withheld)
      : withheldPaths(input, withheld);
  if (issues.length > 0) throw LatticeError.VALIDATION({ issues });
}

/**
 * The keys of an update's patch that name a withheld field, for VALIDATION
 * issues (0035): a caller cannot change, or clear, what it cannot read.
 */
function withheldWrites(
  input: unknown,
  withheld: ReadonlySet<string>,
): { path: (string | number)[]; message: string }[] {
  if (!isRecord(input)) return [];
  return Object.entries(input)
    .filter(([key, value]) => value !== undefined && withheld.has(key))
    .map(([key]) => ({
      path: [key],
      message: `"${key}" is not readable, so it cannot be changed`,
    }));
}

/** The where, sort and field paths that name a withheld field, for VALIDATION issues. */
function withheldPaths(
  input: unknown,
  withheld: ReadonlySet<string>,
): { path: (string | number)[]; message: string }[] {
  const issues: { path: (string | number)[]; message: string }[] = [];
  const message = (field: string) => `"${field}" is not readable`;
  const where = (node: unknown, path: (string | number)[]): void => {
    if (!isRecord(node)) return;
    for (const [key, value] of Object.entries(node)) {
      if ((key === 'and' || key === 'or') && Array.isArray(value)) {
        value.forEach((clause, index) => {
          where(clause, [...path, key, index]);
        });
      } else if (withheld.has(key)) {
        issues.push({ path: [...path, key], message: message(key) });
      }
    }
  };
  if (!isRecord(input)) return issues;
  where(input.where, ['where']);
  if (typeof input.field === 'string' && withheld.has(input.field)) {
    issues.push({ path: ['field'], message: message(input.field) });
  }
  const { sort } = input;
  if (Array.isArray(sort)) {
    sort.forEach((key, index) => {
      if (typeof key !== 'string') return;
      const field = key.startsWith('-') ? key.slice(1) : key;
      if (withheld.has(field)) {
        issues.push({ path: ['sort', index], message: message(field) });
      }
    });
  }
  return issues;
}
