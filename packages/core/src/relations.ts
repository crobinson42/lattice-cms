import { z } from 'zod';
import type { AnyCollection } from './collection.js';
import { labelOf } from './describe.js';
import { innerOf } from './where.js';

/**
 * What happens to the documents that refer to one being deleted:
 * `restrict` refuses the delete, `cascade` deletes them too, and `nullify`
 * clears the reference (0028).
 */
export type OnDelete = 'restrict' | 'cascade' | 'nullify';

/** A reference as Lattice reads it: the target collection's slug and its onDelete. */
type RefInfo<Slug extends string = string, D extends OnDelete = OnDelete> = {
  readonly slug: Slug;
  readonly onDelete: D;
};

/**
 * A string field that holds the id of a document in collection `Slug`.
 * `'~ref'` is a type-only brand; at runtime the reference is a no-op check,
 * so a clone such as `.min(1)` keeps it.
 */
export type Ref<Slug extends string, D extends OnDelete> = z.ZodString & {
  readonly '~ref'?: RefInfo<Slug, D>;
};

/** The check that carries a reference. It accepts every value. */
type RefMarker = z.core.$ZodCheck<string> & { readonly '~lattice': RefInfo };

function isMarker(check: unknown): check is RefMarker {
  return typeof check === 'object' && check !== null && '~lattice' in check;
}

/**
 * What a ref says to an empty id, in words from its slug's label: "Choose
 * the company". "The", not "a" or "an": the article depends on how the
 * label sounds. A slug whose singular labelOf cannot find, such as
 * `people`, says "Choose one".
 */
function emptyRef(slug: string): string {
  const { singular, plural } = labelOf(slug);
  return singular === plural ? 'Choose one' : `Choose the ${singular}`;
}

/**
 * Marks a string field as the id of a document in collection `slug`. The
 * slug, not the collection, so collections can refer to each other.
 * `z.array(ref(slug))` is a list of ids. The marker is what Lattice reads;
 * `x-lattice-ref` is what the field's JSON Schema says, so a client such as
 * the admin knows where an id points. Both come from `slug`, here. No
 * document has an empty id, so a ref refuses ''.
 */
export function ref<
  const Slug extends string,
  const D extends OnDelete = 'restrict',
>(slug: Slug, options?: { readonly onDelete?: D }): Ref<Slug, D> {
  const info: RefInfo = { slug, onDelete: options?.onDelete ?? 'restrict' };
  const marker: RefMarker = Object.assign(
    z.check<string>(() => {}),
    { '~lattice': info },
  );
  return z
    .string()
    .min(1, emptyRef(slug))
    .check(marker)
    .meta({ 'x-lattice-ref': slug });
}

// ---------------------------------------------------------------- many

/** What deleting a target does to its links: refuse, or delete them. */
export type ManyOnDelete = 'restrict' | 'cascade';

/** A many-to-many relation, through a join collection Lattice derives. */
export type Many<
  Target extends string,
  Through extends string,
  Fields extends z.core.$ZodShape,
  D extends ManyOnDelete,
> = {
  readonly kind: 'many';
  readonly target: Target;
  /** The join collection's slug. */
  readonly through: Through;
  /** Fields each link carries, such as `sortOrder`. */
  readonly fields: z.ZodObject<Fields, z.core.$strip> | undefined;
  /** What deleting a target does to its links. Undefined is restrict. */
  readonly onDelete: D | undefined;
};

export type AnyMany = Many<string, string, z.core.$ZodShape, ManyOnDelete>;

/**
 * Relates each document to many of `target`, through a join collection
 * `through` with `<parent>Id`, `<target>Id` and `fields`. Lattice derives
 * that collection; its slug is `through`.
 */
export function many<
  const Target extends string,
  const Through extends string,
  Fields extends z.core.$ZodShape = Record<never, never>,
  const D extends ManyOnDelete = 'restrict',
>(
  target: Target,
  options: {
    readonly through: Through;
    readonly fields?: z.ZodObject<Fields, z.core.$strip>;
    readonly onDelete?: D;
  },
  // NoInfer: inside `collection({ relations })`, the relations constraint
  // would otherwise infer an omitted `fields` as any shape and an omitted
  // `onDelete` as both options, instead of their defaults.
): Many<Target, Through, NoInfer<Fields>, NoInfer<D>> {
  return {
    kind: 'many',
    target,
    through: options.through,
    fields: options.fields,
    onDelete: options.onDelete,
  };
}

/** The join collection's shape: the two refs, then the link fields. */
export type JoinShape<
  P extends string,
  T extends string,
  D extends ManyOnDelete,
  F extends z.core.$ZodShape,
> = {
  [K in `${P}Id` | `${T}Id` | keyof F]: K extends `${P}Id`
    ? Ref<P, 'cascade'>
    : K extends `${T}Id`
      ? Ref<T, D>
      : F[K];
};

/** What `set` takes per link: the target's id and the link fields. */
export type LinkShape<
  T extends string,
  D extends ManyOnDelete,
  F extends z.core.$ZodShape,
> = {
  [K in `${T}Id` | keyof F]: K extends `${T}Id` ? Ref<T, D> : F[K];
};

/**
 * The join collection's schema, and the link schema `set` takes. Untyped:
 * `relationsOf` in collection.ts states their types.
 */
export function joinSchemas(
  parent: string,
  relation: AnyMany,
): {
  readonly join: z.ZodObject<z.core.$ZodShape, z.core.$strip>;
  readonly link: z.ZodObject<z.core.$ZodShape, z.core.$strip>;
  readonly parentField: string;
  readonly targetField: string;
} {
  const parentField = `${parent}Id`;
  const targetField = `${relation.target}Id`;
  const fields = relation.fields?.shape ?? {};
  const target = {
    [targetField]: ref(relation.target, {
      onDelete: relation.onDelete ?? 'restrict',
    }),
  };
  return {
    join: z.object({
      [parentField]: ref(parent, { onDelete: 'cascade' }),
      ...target,
      ...fields,
    }),
    link: z.object({ ...target, ...fields }),
    parentField,
    targetField,
  };
}

// ---------------------------------------------------------------- types

/** The reference a field schema holds, through optional, nullable, default and array. */
type RefIn<F> = F extends { readonly '~ref'?: infer R extends RefInfo }
  ? R
  : F extends
        | z.ZodOptional<infer I>
        | z.ZodNullable<infer I>
        | z.ZodDefault<infer I>
        | z.ZodArray<infer I>
    ? RefIn<I>
    : never;

/** Each ref field of `Shape`, and the slug it refers to. */
export type RefSlugs<Shape extends z.core.$ZodShape> = {
  [K in keyof Shape as [RefIn<Shape[K]>] extends [never] ? never : K]: RefIn<
    Shape[K]
  >['slug'];
};

/** The fields of `Shape` whose ref cascades. */
export type CascadeFields<Shape extends z.core.$ZodShape> = {
  [K in keyof Shape]: [RefIn<Shape[K]>] extends [never]
    ? never
    : RefIn<Shape[K]>['onDelete'] extends 'cascade'
      ? K
      : never;
}[keyof Shape];

/** A field whose own schema is a ref with `nullify`: nothing wraps it optional or nullable. */
type RequiredNullify<Shape extends z.core.$ZodShape> = {
  [K in keyof Shape]: Shape[K] extends {
    readonly '~ref'?: RefInfo<string, 'nullify'>;
  }
    ? K
    : never;
}[keyof Shape];

/** A list of ids, possibly wrapped, with `cascade`. */
type ArrayCascade<F> =
  F extends z.ZodArray<infer I>
    ? [RefIn<I>] extends [never]
      ? false
      : RefIn<I>['onDelete'] extends 'cascade'
        ? true
        : false
    : F extends
          | z.ZodOptional<infer I>
          | z.ZodNullable<infer I>
          | z.ZodDefault<infer I>
      ? ArrayCascade<I>
      : false;

type CascadeArrays<Shape extends z.core.$ZodShape> = {
  [K in keyof Shape]: ArrayCascade<Shape[K]> extends true ? K : never;
}[keyof Shape];

/**
 * The definition-time rules of refs. A rejected schema adds a key the
 * options lack, so the error names the field.
 */
export type RefCheck<Shape extends z.core.$ZodShape> = [
  RequiredNullify<Shape>,
] extends [never]
  ? [CascadeArrays<Shape>] extends [never]
    ? unknown
    : {
        readonly '~error': `"${CascadeArrays<Shape> & string}" is a list of ids; it cannot cascade (use restrict or nullify)`;
      }
  : {
      readonly '~error': `"${RequiredNullify<Shape> & string}" is required; nullify needs it .optional() or .nullable()`;
    };

// ---------------------------------------------------------------- runtime

/** One ref field of a collection, as the generated delete reads it. */
export type RefField = {
  readonly field: string;
  readonly slug: string;
  readonly onDelete: OnDelete;
  /** A list of ids: nullify pulls the id, and a lookup uses `has`. */
  readonly array: boolean;
  /** What nullify writes: undefined to unset, or null. */
  readonly cleared: null | undefined;
};

/** The ref a field schema holds, unwrapping as `RefIn` does. */
function refIn(
  schema: z.core.$ZodType,
):
  | { info: RefInfo; array: boolean; optional: boolean; nullable: boolean }
  | undefined {
  let current = schema;
  let optional = false;
  let nullable = false;
  let array = false;
  for (;;) {
    if (current instanceof z.core.$ZodOptional) optional = true;
    if (current instanceof z.core.$ZodNullable) nullable = true;
    const inner = innerOf(current);
    if (inner !== undefined) {
      current = inner;
      continue;
    }
    if (current instanceof z.core.$ZodArray && !array) {
      array = true;
      current = current._zod.def.element;
      continue;
    }
    break;
  }
  const marker = (current._zod.def.checks ?? []).find(isMarker);
  return marker === undefined
    ? undefined
    : { info: marker['~lattice'], array, optional, nullable };
}

/**
 * The ref fields of a schema. Throws on the rules `RefCheck` states, for
 * the forms the types do not catch.
 */
export function refsOf(slug: string, shape: z.core.$ZodShape): RefField[] {
  const refs: RefField[] = [];
  for (const [field, schema] of Object.entries(shape)) {
    const found = refIn(schema);
    if (found === undefined) continue;
    const { info, array, optional, nullable } = found;
    if (array && info.onDelete === 'cascade') {
      throw new Error(
        `Lattice: "${slug}.${field}" is a list of ids; it cannot cascade (use restrict or nullify)`,
      );
    }
    if (!array && info.onDelete === 'nullify' && !optional && !nullable) {
      throw new Error(
        `Lattice: "${slug}.${field}" is required; nullify needs it .optional() or .nullable()`,
      );
    }
    refs.push({
      field,
      slug: info.slug,
      onDelete: info.onDelete,
      array,
      cleared: optional ? undefined : null,
    });
  }
  return refs;
}

/** A relation as REFERENCED names it: its parent collection and its name. */
export type RelationName = {
  readonly collection: string;
  readonly name: string;
};

/**
 * A collection that refers to another one, through one of its ref fields.
 * A join collection's refs carry the relation that derived it, since the
 * join is not in the catalog.
 */
export type Referrer = {
  readonly collection: AnyCollection;
  readonly ref: RefField;
  readonly relation: RelationName | undefined;
};

/** The referrers of each collection, by its slug. */
export type Referrers = ReadonlyMap<string, readonly Referrer[]>;

/** A referrer's field in an error. A join's names the relation first, since the app never declared the join. */
function quoted({ collection, ref, relation }: Referrer): string {
  const field = `"${collection.slug}.${ref.field}"`;
  return relation === undefined
    ? field
    : `"${relation.collection}.${relation.name}" (${field})`;
}

/**
 * Who refers to each collection among `collections`. Two shapes throw,
 * because onDelete stays inside the parent's tenant (0028, 0047):
 *
 * - Any onDelete between two tenant fields, restrict included (0062). The
 *   other field may hold another kind of id, so the parent's clause would
 *   match nothing: a restrict would pass and leave the ref dangling.
 * - A cascade from a tenanted collection to a global one, directly or
 *   through other global ones, when a tenanted collection refers to that
 *   global one. A global document has no tenant to pass on, so the last step
 *   would reach every tenant's rows. A restrict there is refused too:
 *   another tenant's row would block the delete.
 */
export function referrersOf(collections: readonly AnyCollection[]): Referrers {
  const relations = new Map(
    collections.flatMap((parent) =>
      Object.entries(parent.relations).map(
        ([name, relation]): [string, RelationName] => [
          relation.through.slug,
          { collection: parent.slug, name },
        ],
      ),
    ),
  );
  const tenants = new Map(
    collections.map(({ slug, tenant }) => [slug, tenant]),
  );
  const referrers = new Map<string, Referrer[]>();
  for (const collection of collections) {
    const relation = relations.get(collection.slug);
    for (const ref of collection.refs) {
      const referrer: Referrer = { collection, ref, relation };
      const parent = tenants.get(ref.slug);
      if (
        parent !== undefined &&
        collection.tenant !== undefined &&
        parent !== collection.tenant
      ) {
        throw new Error(
          `Lattice: ${quoted(referrer)} cannot ${ref.onDelete}: "${collection.slug}" is tenanted by "${collection.tenant}" and "${ref.slug}" by "${parent}", and onDelete stays inside one tenant. If both hold the same tenant id, use one field name. Otherwise store the id without ref() or many(), and handle "${ref.slug}.deleted" in an event handler`,
        );
      }
      const list = referrers.get(ref.slug) ?? [];
      list.push(referrer);
      referrers.set(ref.slug, list);
    }
  }
  for (const { slug: root, tenant } of collections) {
    if (tenant === undefined) continue;
    // The root, then each global collection its delete cascades to, with the
    // refs that lead there. A Map also visits what is added while it is
    // iterated, once each.
    const reached = new Map<string, readonly string[]>([[root, []]]);
    for (const [slug, path] of reached) {
      for (const referrer of referrers.get(slug) ?? []) {
        const { collection, ref } = referrer;
        if (collection.tenant === undefined) {
          if (ref.onDelete === 'cascade' && !reached.has(collection.slug)) {
            reached.set(collection.slug, [...path, quoted(referrer)]);
          }
        } else if (slug !== root) {
          throw new Error(
            `Lattice: ${quoted(referrer)} refers to "${slug}", which is global, and deleting from "${root}" cascades to it by ${path.join(', then ')}. The delete would reach every tenant's "${collection.slug}". Give each global collection on that path a tenant, or do not cascade along it`,
          );
        }
      }
    }
  }
  return referrers;
}
