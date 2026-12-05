import { Event, type EventCatalog, type EventClass } from 'hexok';
import { z } from 'zod';
import { type Label, labelOf } from './describe.js';
import { countBySchemas } from './group.js';
import { maskShapes } from './mask.js';
import {
  type AnyMany,
  type JoinShape,
  joinSchemas,
  type LinkShape,
  type Many,
  type ManyOnDelete,
  type RefCheck,
  type RefField,
  refsOf,
} from './relations.js';
import { defaultLimit, maxLimit, sortSchema } from './sort.js';
import type { Index } from './store.js';
import { tenantShapes } from './tenancy.js';
import { type AnyWhere, innerOf, whereSchema, wrapperOf } from './where.js';

/** The operations Lattice generates for every collection. */
export type Action =
  | 'find'
  | 'count'
  | 'countBy'
  | 'get'
  | 'create'
  | 'update'
  | 'delete';

const systemShape = {
  id: z.string(),
  // ISO 8601 strings, not Date: ts-pf sends JSON, so a Date would reach an
  // HTTP client as a string while its type still said Date.
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
};

// Only `z.object()`: unknown keys are stripped. A loose object would let any
// key into the store, and its index signature would reach every client type.
type Schema<Shape extends z.core.$ZodShape> = z.ZodObject<Shape, z.core.$strip>;

/**
 * A patch field: optional, and also nullable when null clears the field,
 * as `clears` decides at runtime.
 */
type PatchField<S extends z.core.$ZodType> = S extends {
  _zod: { optout: 'optional' };
}
  ? null extends z.output<S>
    ? z.ZodOptional<S>
    : z.ZodOptional<z.ZodNullable<S>>
  : z.ZodOptional<S>;

// The shape `schema.partial().extend({ id })` would have, as Zod types it,
// with null on each field it clears.
type PatchShape<Shape extends z.core.$ZodShape> = z.core.util.Extend<
  { -readonly [K in keyof Shape]: PatchField<Shape[K]> },
  { id: z.ZodString }
>;

/**
 * A schema with its `default` and `prefault` wrappers removed, wherever they
 * sit in its wrapper chain. Every other wrapper is kept around the stripped
 * inner schema.
 */
function withoutDefault(schema: z.core.$ZodType): z.core.$ZodType {
  const wrapper = wrapperOf(schema);
  if (wrapper === undefined) return schema;
  const inner = withoutDefault(wrapper.inner);
  return schema instanceof z.core.$ZodDefault ||
    schema instanceof z.core.$ZodPrefault
    ? inner
    : wrapper.around(inner);
}

/**
 * Whether null in a patch clears `field` (0035): an optional field with no
 * default, whose schema refuses null. A nullable field stores null instead,
 * and a required or defaulted one refuses it.
 */
function clears(field: z.core.$ZodType): boolean {
  return field._zod.optout === 'optional' && !z.safeParse(field, null).success;
}

/**
 * The update input: `id` and every field optional, with no defaults, and
 * null on each field it clears. Zod 4's `.partial()` keeps `default` and
 * `prefault`, even inside `.optional()`, so a patch that omits a defaulted
 * field would reset it. Each field is rebuilt without them. The overload
 * states the type; the implementation rebuilds the shape in a loop, which a
 * mapped type cannot express.
 */
function patchSchema<Shape extends z.core.$ZodShape>(
  schema: Schema<Shape>,
): z.ZodObject<PatchShape<Shape>, z.core.$strip>;
function patchSchema(schema: z.ZodObject): z.ZodObject {
  return z.object({
    ...Object.fromEntries(
      Object.entries(schema.shape).map(([name, field]) => {
        const inner = withoutDefault(field);
        return [name, z.optional(clears(field) ? z.nullable(inner) : inner)];
      }),
    ),
    id: z.string(),
  });
}

/** The fields that a null clears: update removes their keys. */
function clearedFields(schema: z.ZodObject): ReadonlySet<string> {
  return new Set(
    Object.entries(schema.shape)
      .filter(([, field]) => clears(field))
      .map(([name]) => name),
  );
}

/** The fields Lattice adds to a collection's schema: system and tenant. */
type Stamped<Tenant extends string> = typeof systemShape &
  Record<Tenant, z.ZodString>;

/**
 * The stored document's schema, as zod's `extend` types it. It is named, not
 * inferred from `outputOf`: declaration emit spells an inferred type out,
 * dropping zod's `Extend` alias, and the spelled-out form of a join
 * collection's output no longer fits `AnyCollection` in the published .d.ts.
 */
type Output<
  Shape extends z.core.$ZodShape,
  Tenant extends string,
> = z.ZodObject<
  z.core.util.Extend<Shape, z.core.util.Writeable<Stamped<Tenant>>>,
  z.core.$strip
>;

/**
 * The stored document's schema: the schema's fields plus the system and
 * tenant fields. Built from the shape, so an output never carries the
 * schema's object-level refinements: they check input, and Zod 4 refuses to
 * overwrite a key of a refined object, which a populated read and a masked
 * field both do.
 */
function outputOf<Shape extends z.core.$ZodShape, Tenant extends string>(
  shape: Shape,
  tenant: Tenant | undefined,
): Output<Shape, Tenant> {
  // Typed, so `extend` infers `Stamped<Tenant>` itself: an anonymous spread
  // type would make an `Extend` the compiler cannot relate to `Output`.
  const stamped: Stamped<Tenant> = {
    ...systemShape,
    ...tenantShapes(tenant).field,
  };
  return z.object(shape).extend(stamped);
}

/**
 * The document a client receives: `Output`, with each maskable field
 * optional, since a caller's rules may withhold it, and each hidden field
 * left out. One mapped type over the output's own shape, so the stored
 * output's type is computed once. The same type as `Output` when nothing is
 * maskable or hidden.
 */
export type ClientOutput<
  Shape extends z.core.$ZodShape,
  Tenant extends string,
  M extends string,
  H extends string = never,
> = [M | H] extends [never]
  ? Output<Shape, Tenant>
  : // Inline: an app's declarations then name only what core exports
    // (TS2883).
    z.ZodObject<
      {
        [K in keyof Output<Shape, Tenant>['shape'] as K extends H
          ? never
          : K]: K extends M
          ? z.ZodOptional<Output<Shape, Tenant>['shape'][K]>
          : Output<Shape, Tenant>['shape'][K];
      },
      z.core.$strip
    >;

/**
 * What a client's `where`, `sort` and countBy `field` are built from: the
 * stored output without its hidden fields. The same type as `Output` when
 * none is hidden.
 */
export type QueryOutput<
  Shape extends z.core.$ZodShape,
  Tenant extends string,
  H extends string,
> = [H] extends [never]
  ? Output<Shape, Tenant>
  : z.ZodObject<
      {
        [K in keyof Output<Shape, Tenant>['shape'] as K extends H
          ? never
          : K]: Output<Shape, Tenant>['shape'][K];
      },
      z.core.$strip
    >;

/** The query output of `output`: it without the `hidden` fields. */
function queryOutputOf<
  Shape extends z.core.$ZodShape,
  Tenant extends string,
  H extends string,
>(
  output: Output<Shape, Tenant>,
  hidden: readonly H[],
): QueryOutput<Shape, Tenant, H>;
function queryOutputOf(
  output: z.ZodObject,
  hidden: readonly string[],
): z.ZodObject {
  if (hidden.length === 0) return output;
  return z.object(
    Object.fromEntries(
      Object.entries(output.shape).filter(([name]) => !hidden.includes(name)),
    ),
  );
}

/**
 * A collection's two output schemas. Each maskable field is a marked clone,
 * required in `output` and optional in `clientOutput`, so a router can find
 * it in any output built from either. The overload states their types; the
 * implementation builds them for any shape.
 */
function outputsOf<
  Shape extends z.core.$ZodShape,
  Tenant extends string,
  M extends string,
  H extends string,
>(
  slug: string,
  schema: Schema<Shape>,
  tenant: Tenant | undefined,
  maskable: readonly M[],
  hidden: readonly H[],
): {
  readonly output: Output<Shape, Tenant>;
  readonly clientOutput: ClientOutput<Shape, Tenant, M, H>;
};
function outputsOf(
  slug: string,
  schema: z.ZodObject,
  tenant: string | undefined,
  maskable: readonly string[],
  hidden: readonly string[],
): { readonly output: z.ZodObject; readonly clientOutput: z.ZodObject } {
  if (maskable.length === 0 && hidden.length === 0) {
    const output = outputOf(schema.shape, tenant);
    return { output, clientOutput: output };
  }
  const { stored, client } = maskShapes(slug, schema.shape, maskable, hidden);
  return {
    output: outputOf({ ...schema.shape, ...stored }, tenant),
    clientOutput: outputOf({ ...schema.shape, ...client }, tenant),
  };
}

/**
 * What a client sends to create: the schema without the fields only the
 * server writes. The same type as the schema when there are none.
 */
export type ClientInput<Shape extends z.core.$ZodShape, S extends string> = [
  S,
] extends [never]
  ? Schema<Shape>
  : z.ZodObject<
      { [K in keyof Shape as K extends S ? never : K]: Shape[K] },
      z.core.$strip
    >;

/**
 * The client input of `schema`. Built from the shape, because Zod 4's
 * `omit` refuses a schema with an object-level refinement. A refinement may
 * read a server field, so it runs on the whole document, before the write.
 */
function clientInputOf<Shape extends z.core.$ZodShape, S extends string>(
  schema: Schema<Shape>,
  serverFields: readonly S[],
): ClientInput<Shape, S>;
function clientInputOf(
  schema: z.ZodObject,
  serverFields: readonly string[],
): z.ZodObject {
  if (serverFields.length === 0) return schema;
  return z.object(
    Object.fromEntries(
      Object.entries(schema.shape).filter(
        ([name]) => !serverFields.includes(name),
      ),
    ),
  );
}

/**
 * The input and output schema of each generated operation, from the
 * collection's client input, its output, and the output a client queries
 * by, which leaves out hidden fields. The output has the tenant field
 * and the server fields; create and update input never do, so a client
 * cannot set or change them.
 */
export function operations<
  Shape extends z.core.$ZodShape,
  Tenant extends string = never,
  Input extends z.core.$ZodShape = Shape,
  Query extends z.ZodObject = Output<Shape, Tenant>,
>(schema: Schema<Input>, output: Output<Shape, Tenant>, query: Query) {
  const id = z.object({ id: z.string() });
  return {
    find: {
      input: z.object({
        where: whereSchema(query).optional(),
        sort: sortSchema(query),
        limit: z.number().int().min(1).max(maxLimit).default(defaultLimit),
        after: z.string().optional(),
      }),
      output: z.object({ docs: z.array(output), next: z.string().nullable() }),
    },
    count: {
      input: z.object({ where: whereSchema(query).optional() }),
      output: z.object({ count: z.number().int().nonnegative() }),
    },
    countBy: countBySchemas(query),
    get: { input: id, output },
    create: { input: schema, output },
    update: {
      input: patchSchema(schema),
      output,
      // Every field's, a server field's too: a stored null is cleared
      // although no client can send one.
      cleared: clearedFields(output),
    },
    delete: { input: id, output },
  };
}

export type Operations<
  Shape extends z.core.$ZodShape,
  Tenant extends string = never,
  Input extends z.core.$ZodShape = Shape,
  Query extends z.ZodObject = Output<Shape, Tenant>,
> = ReturnType<typeof operations<Shape, Tenant, Input, Query>>;

/**
 * The event classes of a collection, one per write. A payload's `doc` is the
 * stored document, before afterRead: an event records what was written, and
 * afterRead only shapes what a read returns. A tenanted collection's events
 * also carry `tenantId`, so a handler can scope itself to that tenant.
 */
function events<
  const Slug extends string,
  Shape extends z.core.$ZodShape,
  Tenant extends string,
>(
  slug: Slug,
  output: Operations<Shape, Tenant>['get']['output'],
  tenant: Tenant | undefined,
): Events<Slug, Shape, Tenant> {
  return {
    created: Event(`${slug}.created`, written(output, tenant)),
    updated: Event(`${slug}.updated`, changed(output, tenant)),
    deleted: Event(`${slug}.deleted`, written(output, tenant)),
  };
}

/** The payload of a created or deleted event: the document and who wrote it. */
function written<Shape extends z.core.$ZodShape, Tenant extends string>(
  output: Operations<Shape, Tenant>['get']['output'],
  tenant: Tenant | undefined,
) {
  return z.object({
    doc: output,
    actorId: z.string(),
    ...tenantShapes(tenant).event,
  });
}

/** The payload of an updated event: `written`'s, plus the `previous` document. */
function changed<Shape extends z.core.$ZodShape, Tenant extends string>(
  output: Operations<Shape, Tenant>['get']['output'],
  tenant: Tenant | undefined,
) {
  return z.object({
    doc: output,
    previous: output,
    actorId: z.string(),
    ...tenantShapes(tenant).event,
  });
}

/**
 * The event class of one generated write of a collection: `created`,
 * `updated` (which adds `previous`) or `deleted`. A hexok `EventClass`, and
 * a named type, so an app's catalog declares each event by reference.
 */
export type CollectionEvent<
  Write extends 'created' | 'updated' | 'deleted',
  Slug extends string,
  Shape extends z.core.$ZodShape,
  Tenant extends string = never,
> = EventClass<
  `${Slug}.${Write}`,
  // Bracketed so a union of writes does not give one class per write.
  [Write] extends ['updated']
    ? ReturnType<typeof changed<Shape, Tenant>>
    : ReturnType<typeof written<Shape, Tenant>>
>;

export type Events<
  Slug extends string,
  Shape extends z.core.$ZodShape,
  Tenant extends string = never,
> = {
  readonly created: CollectionEvent<'created', Slug, Shape, Tenant>;
  readonly updated: CollectionEvent<'updated', Slug, Shape, Tenant>;
  readonly deleted: CollectionEvent<'deleted', Slug, Shape, Tenant>;
};

/**
 * An index on a collection, by the names of its stored document's fields:
 * the schema's, the system fields and the tenant field. Key order is the
 * index's key order. A unique index on a tenanted collection includes the
 * tenant field, or it would clash across tenants. `present` makes a unique
 * index cover only documents where each listed field has a value, so rows
 * without one never clash.
 */
export type CollectionIndex<Doc, Tenant extends string = never> =
  | {
      readonly fields: IndexFields<Doc>;
      readonly unique?: false;
      readonly present?: readonly (keyof Doc & string)[];
    }
  | {
      readonly fields: IndexFields<Doc> & {
        readonly [K in Tenant]: 1 | -1;
      };
      readonly unique: true;
      readonly present?: readonly (keyof Doc & string)[];
    };

type IndexFields<Doc> = { readonly [K in keyof Doc & string]?: 1 | -1 };

/** A collection's data without system fields: what create takes. */
export type Data<Shape extends z.core.$ZodShape> = z.output<Schema<Shape>>;

/** A stored document: the data plus `id`, `createdAt`, `updatedAt` and the tenant field. */
export type Document<
  Shape extends z.core.$ZodShape,
  Tenant extends string = never,
> = z.output<Operations<Shape, Tenant>['get']['output']>;

/**
 * A document's data on its way to the store: `Data`, with each server field
 * optional. The same type as `Data` when there are none.
 */
export type Draft<Shape extends z.core.$ZodShape, S extends string = never> = [
  S,
] extends [never]
  ? Data<Shape>
  : Omit<Data<Shape>, S> & Partial<Pick<Data<Shape>, S & keyof Data<Shape>>>;

export type ChangeArgs<
  Shape extends z.core.$ZodShape,
  Tenant extends string = never,
  S extends string = never,
> =
  | {
      /** A server field is here only when an override gave it. */
      readonly data: Draft<Shape, S>;
      readonly operation: 'create';
    }
  | {
      readonly data: Data<Shape>;
      readonly operation: 'update';
      /** The stored document before this change. */
      readonly previous: Document<Shape, Tenant>;
    };

/**
 * Collection hooks. They transform data and nothing else (0019).
 * `beforeChange` gets the whole document after the change, without system
 * fields, on create and update alike. It may set a server field, and one
 * it leaves out keeps its value. `afterRead` gets every document a generated
 * operation returns.
 */
export type Hooks<
  Shape extends z.core.$ZodShape,
  Tenant extends string = never,
  S extends string = never,
> = {
  // Method signatures, not function properties: a method's parameters are
  // bivariant, so every collection stays assignable to AnyCollection.
  beforeChange?(
    args: ChangeArgs<Shape, Tenant, S>,
  ): Draft<Shape, S> | Promise<Draft<Shape, S>>;
  afterRead?(args: {
    readonly doc: Document<Shape, Tenant>;
  }): Document<Shape, Tenant> | Promise<Document<Shape, Tenant>>;
};

/** A collection declaration. It names no use case classes. */
export interface Collection<
  Slug extends string,
  Shape extends z.core.$ZodShape,
  Tenant extends string = never,
  Relations extends AnyRelations = Record<never, never>,
  Maskable extends string = never,
  Server extends string = never,
  Hidden extends string = never,
> {
  readonly slug: Slug;
  /**
   * How the collection reads in a sentence, such as in a generated summary:
   * the declared label, or one from the slug.
   */
  readonly label: Label;
  readonly schema: Schema<Shape>;
  /**
   * The field that holds a document's tenant id, or undefined for a global
   * collection. Lattice stamps it on create and filters every call by it.
   */
  readonly tenant: [Tenant] extends [never] ? undefined : Tenant;
  /** The document a read returns: the schema plus `id`, `createdAt`, `updatedAt` and the tenant field. */
  readonly output: Operations<Shape, Tenant>['get']['output'];
  /** The fields a caller's `fields` rules may withhold from what it reads. */
  readonly maskable: readonly Maskable[];
  /**
   * The document a client receives: `output`, with each maskable field
   * optional and each hidden field left out. A method that returns this
   * collection's documents declares it as its output.
   */
  readonly clientOutput: ClientOutput<Shape, Tenant, Maskable, Hidden>;
  /**
   * What a client's `where`, `sort` and countBy `field` name: `output`
   * without its hidden fields.
   */
  readonly queryOutput: QueryOutput<Shape, Tenant, Hidden>;
  /** The fields no client reads or writes. Each is also a server field. */
  readonly hidden: readonly Hidden[];
  /** The fields only the server writes, hidden ones included. */
  readonly serverFields: readonly Server[];
  /** What a client sends to create: the schema without `serverFields`. */
  readonly clientInput: ClientInput<Shape, Server>;
  /**
   * The indexes `build().ensure()` creates: the declared ones, then one per
   * ref field, led by the tenant field.
   */
  readonly indexes: readonly Index[];
  /** The ref fields, with their targets and onDelete. */
  readonly refs: readonly RefField[];
  /** Each `many()` relation, with its derived join collection. */
  readonly relations: Relations;
  /**
   * The hexok `Event` classes its generated writes publish, with tokens
   * `<slug>.created`, `.updated` and `.deleted`. The app lists them in its
   * own catalog.
   */
  readonly events: Events<Slug, Shape, Tenant>;
  readonly beforeChange?: Hooks<Shape, Tenant, Server>['beforeChange'];
  readonly afterRead?: Hooks<Shape, Tenant>['afterRead'];
  /** The same collection with these hooks. A later call replaces a hook it names. */
  hooks(
    hooks: Hooks<Shape, Tenant, Server>,
  ): Collection<Slug, Shape, Tenant, Relations, Maskable, Server, Hidden>;
}

/**
 * A relation as the framework reads it, whatever its collections. Its
 * schemas are Zod core's `$ZodType`, not classic `ZodType`: every
 * collection with a relation is checked against this type once, and
 * against classic `ZodType` that check compares every classic method.
 */
export type AnyRelation = {
  readonly target: string;
  readonly onDelete: ManyOnDelete;
  readonly through: AnyCollection;
  readonly parentField: string;
  readonly targetField: string;
  readonly list: {
    readonly input: z.core.$ZodType<
      {
        readonly id: string;
        readonly where?: AnyWhere | undefined;
        readonly sort: readonly string[];
        readonly limit: number;
        readonly after?: string | undefined;
        readonly populate?: readonly string[] | undefined;
      },
      // The input type too: the contract's expansion reads `populate` there.
      { readonly populate?: readonly string[] | undefined }
    >;
    readonly output: z.core.$ZodType;
  };
  readonly set: {
    readonly input: z.core.$ZodType<{
      readonly id: string;
      readonly links: readonly Readonly<Record<string, unknown>>[];
    }>;
    readonly output: z.core.$ZodType;
  };
};

export type AnyRelations = Readonly<Record<string, AnyRelation>>;

/** The most links one `set` takes. A bigger relation is a method's work. */
export const maxLinks = 1000;

type JoinOps<
  P extends string,
  Tenant extends string,
  T extends string,
  D extends ManyOnDelete,
  F extends z.core.$ZodShape,
> = Operations<JoinShape<P, T, D, F>, Tenant>;

/**
 * One `many()` relation of collection `P`: the derived join collection, its
 * two ref fields, and the schemas of `<slug>.<relation>.list` and `.set`.
 */
export type Relation<
  P extends string,
  Tenant extends string,
  M extends AnyMany,
> =
  M extends Many<
    infer T extends string,
    infer Th extends string,
    infer F extends z.core.$ZodShape,
    infer D extends ManyOnDelete
  >
    ? {
        readonly target: T;
        readonly onDelete: D;
        readonly through: Collection<Th, JoinShape<P, T, D, F>, Tenant>;
        readonly parentField: `${P}Id`;
        readonly targetField: `${T}Id`;
        readonly list: {
          readonly input: z.ZodObject<
            z.core.util.Extend<
              JoinOps<P, Tenant, T, D, F>['find']['input']['shape'],
              {
                id: z.ZodString;
                populate: z.ZodOptional<
                  z.ZodArray<z.ZodEnum<{ [K in `${P}Id` | `${T}Id`]: K }>>
                >;
              }
            >,
            z.core.$strip
          >;
          readonly output: JoinOps<P, Tenant, T, D, F>['find']['output'];
        };
        readonly set: {
          readonly input: z.ZodObject<
            {
              id: z.ZodString;
              links: z.ZodArray<z.ZodObject<LinkShape<T, D, F>, z.core.$strip>>;
            },
            z.core.$strip
          >;
          readonly output: z.ZodObject<
            { docs: z.ZodArray<JoinOps<P, Tenant, T, D, F>['get']['output']> },
            z.core.$strip
          >;
        };
      }
    : never;

export type RelationsOf<
  P extends string,
  Tenant extends string,
  R extends Readonly<Record<string, AnyMany>>,
> = { readonly [K in keyof R]: Relation<P, Tenant, R[K]> };

/** An event class as hexok's `EventCatalog` takes it, whatever its payload. */
type AnyEventClass = Parameters<typeof EventCatalog>[1][string];

/**
 * Any collection, as the framework reads it. Its event classes are erased
 * the way a catalog erases them: an `Event` class's payload type is both a
 * constructor parameter and a property, so one collection's classes fit no
 * wider payload type. `hooks()` is left out because it returns them.
 */
export type AnyCollection = Omit<
  Collection<string, z.core.$ZodShape>,
  | 'events'
  | 'hooks'
  | 'tenant'
  | 'relations'
  | 'maskable'
  | 'hidden'
  | 'clientOutput'
  | 'queryOutput'
  | 'serverFields'
  | 'clientInput'
> & {
  readonly tenant: string | undefined;
  readonly relations: AnyRelations;
  readonly maskable: readonly string[];
  readonly hidden: readonly string[];
  readonly clientOutput: Collection<string, z.core.$ZodShape>['output'];
  readonly queryOutput: Collection<string, z.core.$ZodShape>['output'];
  readonly serverFields: readonly string[];
  readonly clientInput: Schema<z.core.$ZodShape>;
  readonly events: Readonly<
    Record<keyof Events<string, z.core.$ZodShape>, AnyEventClass>
  >;
};

/**
 * Names a schema field or the tenant field cannot take: the system fields,
 * which would be replaced, the `Where` keys, which would read as a filter,
 * and `if`, kept for a condition a client sends beside an update's fields
 * (0067). A name that starts with `_` is reserved too, for Lattice's later
 * system fields.
 */
export const reservedFields = [
  'id',
  'createdAt',
  'updatedAt',
  'and',
  'or',
  'if',
] as const;
type ReservedField = (typeof reservedFields)[number] | `_${string}`;

function isReservedField(name: string): boolean {
  return (
    reservedFields.some((reserved) => reserved === name) || name.startsWith('_')
  );
}

/**
 * Names a relation or a method cannot take: generated operations Lattice
 * keeps for later (0067).
 */
export const reservedOperations = ['upsert'] as const;
export type ReservedOperation = (typeof reservedOperations)[number];

// Names a store would misread: MongoDB reads a dot as a path, a leading `$`
// as an operator, and `_id` is where a store keeps `id`.
type StoreName = `${string}.${string}` | `$${string}` | '_id';

function isStoreName(name: string): boolean {
  return name.includes('.') || name.startsWith('$') || name === '_id';
}

const storeNameError = (name: string) =>
  `"${name}" is not a valid field name: it contains ".", starts with "$" or is "_id"`;

type DateField<Shape extends z.core.$ZodShape> = {
  [K in keyof Shape]: [Exclude<z.output<Shape[K]>, null | undefined>] extends [
    never,
  ]
    ? never
    : [Exclude<z.output<Shape[K]>, null | undefined>] extends [Date]
      ? K
      : never;
}[keyof Shape];

// A rejected tenant adds a key the options lack, so the error names it. The
// tenant field is Lattice's, like the system fields.
type TenantCheck<Shape extends z.core.$ZodShape, Tenant extends string> = [
  Tenant & (keyof Shape | ReservedField | StoreName),
] extends [never]
  ? unknown
  : {
      readonly '~error': `tenant "${Tenant & string}" is stamped by Lattice; it cannot be a schema field, a reserved name or an invalid field name`;
    };

// A rejected schema adds a key the options lack, so the error names the
// field. Only top-level Dates are checked here; collection() finds the rest.
type FieldCheck<Shape extends z.core.$ZodShape> = [
  keyof Shape & StoreName,
] extends [never]
  ? [keyof Shape & ReservedField] extends [never]
    ? [DateField<Shape>] extends [never]
      ? unknown
      : {
          readonly '~error': `"${DateField<Shape> & string}" is a Date; store an ISO string (z.iso.datetime())`;
        }
    : {
        readonly '~error': `"${keyof Shape & ReservedField & string}" is a reserved field name`;
      }
  : {
      readonly '~error': `"${keyof Shape & StoreName & string}" is not a valid field name: it contains ".", starts with "$" or is "_id"`;
    };

/** The schemas inside `schema`, each with the path suffix that reaches it. */
function children(schema: z.core.$ZodType): [z.core.$ZodType, string][] {
  const inner = innerOf(schema);
  if (inner !== undefined) return [[inner, '']];
  if (schema instanceof z.core.$ZodUnion) {
    return schema._zod.def.options.map((option) => [option, '']);
  }
  if (schema instanceof z.core.$ZodArray) {
    return [[schema._zod.def.element, '[]']];
  }
  if (schema instanceof z.core.$ZodTuple) {
    const { items, rest } = schema._zod.def;
    return [
      ...items.map((item, index): [z.core.$ZodType, string] => [
        item,
        `[${index}]`,
      ]),
      ...(rest === null ? [] : [[rest, '[]'] as [z.core.$ZodType, string]]),
    ];
  }
  if (schema instanceof z.core.$ZodRecord) {
    return [[schema._zod.def.valueType, '{}']];
  }
  if (schema instanceof z.core.$ZodIntersection) {
    return [
      [schema._zod.def.left, ''],
      [schema._zod.def.right, ''],
    ];
  }
  if (schema instanceof z.core.$ZodLazy) {
    // A getter that throws, such as one whose schema is not defined yet,
    // leaves nothing to check.
    try {
      return [[schema._zod.def.getter(), '']];
    } catch {
      return [];
    }
  }
  if (schema instanceof z.core.$ZodObject) {
    return Object.entries(schema._zod.def.shape).map(([key, field]) => [
      field,
      `.${key}`,
    ]);
  }
  return [];
}

/** Whether `schema` accepts `value`. A refinement that throws, or is async, refuses it. */
function takes(schema: z.core.$ZodType, value: unknown): boolean {
  try {
    return z.safeParse(schema, value).success;
  } catch {
    return false;
  }
}

/** Whether `schema` accepts undefined and keeps it, as a default would not. */
function keepsUndefined(schema: z.core.$ZodType): boolean {
  try {
    const result = z.safeParse(schema, undefined);
    return result.success && result.data === undefined;
  } catch {
    return false;
  }
}

/**
 * Refuses a value a store cannot keep (0059). A store leaves out a key set to
 * undefined, so a required key must refuse undefined. It stores an undefined
 * array element as null, so an element that takes undefined must take null.
 */
function checkStorable(path: string, schema: z.core.$ZodType): void {
  if (schema instanceof z.core.$ZodObject) {
    for (const [key, field] of Object.entries(schema._zod.def.shape)) {
      checkKey(`${path}.${key}`, field);
    }
  }
  const elements =
    schema instanceof z.core.$ZodArray
      ? [schema._zod.def.element]
      : schema instanceof z.core.$ZodTuple
        ? [
            ...schema._zod.def.items,
            ...(schema._zod.def.rest === null ? [] : [schema._zod.def.rest]),
          ]
        : [];
  for (const element of elements) {
    if (keepsUndefined(element) && !takes(element, null)) {
      throw new Error(
        `Lattice: "${path}" has elements that can be undefined, which a store keeps as null; refuse undefined or allow null (.nullish())`,
      );
    }
  }
}

/** Refuses a required key that takes undefined (0059). */
function checkKey(path: string, field: z.core.$ZodType): void {
  if (
    keepsUndefined(field) &&
    !takes(z.object({ key: field as z.ZodType }), {})
  ) {
    throw new Error(
      `Lattice: "${path}" is required but takes undefined, and a store leaves out a key set to undefined; make it optional (.optional())`,
    );
  }
}

/**
 * Rejects field forms the contract cannot carry honestly. A Date reaches an
 * HTTP client as a string. A transform hides a field's kind, so a `Where` on
 * it cannot be checked; normalizing belongs in a beforeChange hook (0012).
 * A value a store cannot keep is refused too (0059).
 */
function checkField(
  path: string,
  schema: z.core.$ZodType,
  checked = new Set<z.core.$ZodType>(),
): void {
  // A recursive z.lazy() reaches the same schema again.
  if (checked.has(schema)) return;
  checked.add(schema);
  checkStorable(path, schema);
  const { type } = schema._zod.def;
  if (type === 'date') {
    throw new Error(
      `Lattice: "${path}" is a Date; store an ISO string (z.iso.datetime())`,
    );
  }
  if (type === 'pipe' || type === 'transform') {
    throw new Error(
      `Lattice: "${path}" has a transform; use a beforeChange hook`,
    );
  }
  for (const [child, suffix] of children(schema)) {
    checkField(`${path}${suffix}`, child, checked);
  }
}

/** `<relation>.<field>` for each link field a join collection cannot have. */
type BadLinkField<Slug extends string, Tenant extends string, R> = {
  [K in keyof R]: R[K] extends Many<
    infer T extends string,
    string,
    infer F,
    ManyOnDelete
  >
    ? `${K & string}.${keyof F & (`${Slug}Id` | `${T}Id` | ReservedField | Tenant | StoreName) & string}`
    : never;
}[keyof R];

// A rejected relation adds a key the options lack, so the error names it.
type RelationCheck<
  Slug extends string,
  Shape extends z.core.$ZodShape,
  Tenant extends string,
  R,
> = [BadLinkField<Slug, Tenant, R>] extends [never]
  ? RelationNameCheck<Slug, Shape, R>
  : {
      readonly '~error': `link field "${BadLinkField<Slug, Tenant, R>}" is a ref field, a reserved name, the tenant or an invalid field name`;
    };

type RelationNameCheck<
  Slug extends string,
  Shape extends z.core.$ZodShape,
  R,
> = [keyof R & (keyof Shape | Action | 'read' | ReservedOperation)] extends [
  never,
]
  ? {
      [K in keyof R]: R[K] extends { readonly target: Slug }
        ? `${K & string} relates ${Slug} to itself, which many() does not support`
        : never;
    }[keyof R] extends infer E
    ? [E] extends [never]
      ? unknown
      : { readonly '~error': E }
    : never
  : {
      readonly '~error': `relation "${keyof R & (keyof Shape | Action | 'read' | ReservedOperation) & string}" has the name of a field, an action, an access key or a reserved name`;
    };

export function collection<
  const Slug extends string,
  Shape extends z.core.$ZodShape,
  const Tenant extends string = never,
  const R extends Readonly<Record<string, AnyMany>> = Record<never, never>,
  const M extends keyof Shape & string = never,
  const S extends keyof Shape & string = never,
  const H extends keyof Shape & string = never,
>(
  slug: Slug,
  options: {
    readonly schema: Schema<Shape>;
    /**
     * The field that holds each document's tenant id, such as
     * `'organizationId'`. Lattice adds it to the output, stamps it on
     * create, and filters every call by the caller's tenant.
     */
    readonly tenant?: Tenant;
    /**
     * Indexes the store creates at startup, through `build().ensure()`. A
     * tenanted collection's indexes usually lead with the tenant field, and
     * its unique ones must include it.
     */
    readonly indexes?: readonly CollectionIndex<
      z.output<Output<Shape, Tenant>>,
      // Or TypeScript infers the tenant from a unique index's keys.
      NoInfer<Tenant>
    >[];
    /**
     * `many()` relations, by name. Each derives a join collection and gets
     * `<slug>.<name>.list` and `.set`.
     */
    readonly relations?: R;
    /**
     * Schema fields a caller's rules may withhold, such as `['amount']`.
     * `.collection(C, { fields })` gives each its read rule. Not a ref, and
     * not in a unique index, which would reveal a value through CONFLICT.
     */
    readonly maskable?: readonly M[];
    /**
     * Schema fields only the server writes, such as `['number']`. Clients
     * read, filter and sort by them, and create and update input leave them
     * out. An override of create, `beforeChange`, the field's default or a
     * repo write sets them.
     */
    readonly serverFields?: readonly S[];
    /**
     * Schema fields no client reads or writes, such as `['blockedOrgIds']`:
     * trusted code and access functions use them. They are left out of what
     * a client receives, its `where`, `sort` and countBy, and its create and
     * update input. Each is a server field too. Not a ref, and not also
     * maskable or a server field.
     */
    readonly hidden?: readonly H[];
    /**
     * How the collection reads mid-sentence, such as `{ singular: 'person',
     * plural: 'people' }`. Generated summaries and the admin use it. Without
     * it, the label comes from the slug: `deal_stages` reads "deal stage"
     * and "deal stages".
     */
    readonly label?: Label;
  } & FieldCheck<Shape> &
    RefCheck<Shape> &
    TenantCheck<Shape, Tenant> &
    RelationCheck<Slug, Shape, Tenant, R>,
): Collection<Slug, Shape, Tenant, RelationsOf<Slug, Tenant, R>, M, S | H, H> {
  for (const [name, field] of Object.entries(options.schema.shape)) {
    if (isStoreName(name)) throw new Error(`Lattice: ${storeNameError(name)}`);
    if (isReservedField(name)) {
      throw new Error(`Lattice: "${name}" is a reserved field name`);
    }
    checkKey(`${slug}.${name}`, field);
    checkField(`${slug}.${name}`, field);
  }
  const names = Object.keys(options.schema.shape);
  const { tenant } = options;
  if (
    tenant !== undefined &&
    (names.includes(tenant) || isReservedField(tenant) || isStoreName(tenant))
  ) {
    throw new Error(
      `Lattice: tenant "${tenant}" is stamped by Lattice; it cannot be a schema field, a reserved name or an invalid field name`,
    );
  }
  const relations: Readonly<Record<string, AnyMany>> = options.relations ?? {};
  for (const [name, relation] of Object.entries(relations)) {
    if (
      [...names, ...actions, ...reservedOperations, 'read'].some(
        (other) => other === name,
      )
    ) {
      throw new Error(
        `Lattice: relation "${name}" has the name of a field, an action, an access key or a reserved name`,
      );
    }
    if (relation.target === slug) {
      throw new Error(
        `Lattice: ${name} relates ${slug} to itself, which many() does not support`,
      );
    }
  }
  // A stored index names each field with its direction; an optional key
  // left undefined names nothing.
  const declaredIndexes: readonly Index[] = (options.indexes ?? []).map(
    ({ fields, unique, present }) => ({
      fields: Object.fromEntries(
        Object.entries(fields).flatMap(
          ([field, direction]): [string, 1 | -1][] =>
            direction === 1 || direction === -1 ? [[field, direction]] : [],
        ),
      ),
      ...(unique === undefined ? {} : { unique }),
      ...(present === undefined ? {} : { present }),
    }),
  );
  const maskable: readonly M[] = options.maskable ?? [];
  const serverFields: readonly S[] = options.serverFields ?? [];
  const hidden: readonly H[] = options.hidden ?? [];
  const lists: Record<string, readonly string[]> = {
    maskable,
    serverFields,
    hidden,
  };
  for (const [option, fields] of Object.entries(lists)) {
    for (const [index, field] of fields.entries()) {
      if (!names.includes(field) || fields.indexOf(field) !== index) {
        throw new Error(
          `Lattice: ${option} "${field}" is not a field of ${slug}, or is named twice`,
        );
      }
    }
  }
  // A hidden field has no read rule, and is a server field already.
  const listed: readonly string[] = [...maskable, ...serverFields];
  const both = hidden.find((field) => listed.includes(field));
  if (both !== undefined) {
    throw new Error(
      `Lattice: ${slug}.${both} is hidden, so it cannot also be maskable or a server field`,
    );
  }
  return define<Slug, Shape, Tenant, RelationsOf<Slug, Tenant, R>, M, S, H>(
    slug,
    options.schema,
    tenant,
    declaredIndexes,
    relationsOf(slug, tenant, options.relations),
    options.label ?? labelOf(slug),
    maskable,
    serverFields,
    hidden,
  );
}

/**
 * `present` lists fields of a unique index, at least one, each once. A
 * partial index that is not unique serves only queries that repeat its
 * filter, which a `Where` cannot say on MongoDB, so it is not offered.
 */
function checkPresent(slug: string, index: Index, keys: readonly string[]) {
  const { present } = index;
  if (present === undefined) return;
  const where = `an index on "${slug}"`;
  if (index.unique !== true) {
    throw new Error(`Lattice: ${where} has present but is not unique`);
  }
  if (present.length === 0) {
    throw new Error(`Lattice: ${where} has an empty present`);
  }
  for (const [at, field] of present.entries()) {
    if (!keys.includes(field) || present.indexOf(field) !== at) {
      throw new Error(
        `Lattice: ${where} has present "${field}", which is not one of its fields, or is named twice`,
      );
    }
  }
}

/** The generated operations, for the relation-name check. */
const actions = [
  'find',
  'count',
  'countBy',
  'get',
  'create',
  'update',
  'delete',
];

/**
 * A collection from a checked schema: its output, refs, indexes and events.
 * `collection()` checks a user's options and calls it; a join collection is
 * defined here directly.
 */
function define<
  Slug extends string,
  Shape extends z.core.$ZodShape,
  Tenant extends string,
  Relations extends AnyRelations,
  M extends string = never,
  S extends string = never,
  H extends string = never,
>(
  slug: Slug,
  schema: Schema<Shape>,
  tenant: Tenant | undefined,
  declaredIndexes: readonly Index[],
  relations: Relations,
  label: Label,
  maskable: readonly M[] = [],
  declaredServerFields: readonly S[] = [],
  hidden: readonly H[] = [],
): Collection<Slug, Shape, Tenant, Relations, M, S | H, H> {
  const { output, clientOutput } = outputsOf<Shape, Tenant, M, H>(
    slug,
    schema,
    tenant,
    maskable,
    hidden,
  );
  const serverFields: readonly (S | H)[] = [...declaredServerFields, ...hidden];
  const fields = Object.keys(output.shape);
  for (const index of declaredIndexes) {
    const keys = Object.keys(index.fields);
    if (keys.length === 0) {
      throw new Error(`Lattice: an index on "${slug}" names no fields`);
    }
    const unknown = keys.find((key) => !fields.includes(key));
    if (unknown !== undefined) {
      throw new Error(
        `Lattice: an index on "${slug}" names "${unknown}", which is not a field`,
      );
    }
    // Across tenants, a CONFLICT would tell one tenant what another holds.
    if (
      tenant !== undefined &&
      index.unique === true &&
      !keys.includes(tenant)
    ) {
      throw new Error(
        `Lattice: a unique index on "${slug}" leaves out the tenant field "${tenant}", so it would clash across tenants`,
      );
    }
    checkPresent(slug, index, keys);
  }
  const refs = refsOf(slug, schema.shape);
  for (const field of maskable) {
    // A populated ref would show the target document a mask hides, and a
    // unique index answers CONFLICT for a value another row holds.
    if (refs.some((ref) => ref.field === field)) {
      throw new Error(
        `Lattice: ${slug}.${field} is a ref; it cannot be maskable`,
      );
    }
    if (
      declaredIndexes.some(
        (index) => index.unique === true && field in index.fields,
      )
    ) {
      throw new Error(
        `Lattice: ${slug}.${field} is maskable, so it cannot be in a unique index: a CONFLICT would reveal its value`,
      );
    }
  }
  // A populated ref would show the target of a field no client may read.
  const hiddenRef = refs.find((ref) =>
    hidden.some((field) => field === ref.field),
  );
  if (hiddenRef !== undefined) {
    throw new Error(
      `Lattice: ${slug}.${hiddenRef.field} is a ref; it cannot be hidden`,
    );
  }
  // restrict, cascade and nullify look children up by their ref field,
  // within the tenant: each ref gets an index, unless a declared one starts
  // with the same keys, which serves the lookup as well.
  const refIndexes = refs.flatMap(({ field }): Index[] => {
    const lookup: Index = {
      fields:
        tenant === undefined ? { [field]: 1 } : { [tenant]: 1, [field]: 1 },
    };
    // MongoDB uses a partial index only for a query that repeats its filter,
    // and a lookup does not.
    const serving = declaredIndexes.filter(
      (other) => other.present === undefined,
    );
    if (serving.some((other) => startsWith(other, lookup))) return [];
    // A partial index with these exact keys takes the name MongoDB gives
    // them, so this one adds `id`, the order the lookup reads in.
    return declaredIndexes.some((other) => sameKeys(other, lookup))
      ? [{ fields: { ...lookup.fields, id: 1 } }]
      : [lookup];
  });
  return declared<Slug, Shape, Tenant, Relations, M, S | H, H>(
    slug,
    label,
    schema,
    tenantShapes(tenant).tenant,
    [...declaredIndexes, ...refIndexes],
    refs,
    relations,
    {
      output,
      clientOutput,
      queryOutput: queryOutputOf<Shape, Tenant, H>(output, hidden),
      maskable,
      hidden,
      serverFields,
      clientInput: clientInputOf(schema, serverFields),
    },
    events(slug, output, tenant),
    {},
  );
}

/**
 * The relations of collection `parent`, each with its derived join
 * collection. The overload states each relation's types, including the
 * join's computed field names; the implementation builds them in a loop,
 * which a mapped type cannot express.
 */
function relationsOf<
  P extends string,
  Tenant extends string,
  R extends Readonly<Record<string, AnyMany>>,
>(
  parent: P,
  tenant: Tenant | undefined,
  relations: R | undefined,
): RelationsOf<P, Tenant, R>;
function relationsOf(
  parent: string,
  tenant: string | undefined,
  relations: Readonly<Record<string, AnyMany>> | undefined,
): AnyRelations {
  return Object.fromEntries(
    Object.entries(relations ?? {}).map(([name, relation]) => [
      name,
      relationOf(parent, tenant, relation),
    ]),
  );
}

function relationOf(
  parent: string,
  tenant: string | undefined,
  relation: AnyMany,
): AnyRelation {
  const { join, link, parentField, targetField } = joinSchemas(
    parent,
    relation,
  );
  const fieldNames = Object.keys(relation.fields?.shape ?? {});
  const clash = fieldNames.find(
    (name) =>
      name === parentField ||
      name === targetField ||
      isReservedField(name) ||
      name === tenant ||
      isStoreName(name),
  );
  if (clash !== undefined) {
    throw new Error(
      `Lattice: "${relation.through}" link field "${clash}" is a ref field, a reserved name, the tenant or an invalid field name`,
    );
  }
  const keys = (...fields: string[]): Index['fields'] =>
    Object.fromEntries(
      [...(tenant === undefined ? [] : [tenant]), ...fields].map((field) => [
        field,
        1,
      ]),
    );
  // One link per pair, and a lookup from each side: list and a parent's
  // cascade read the pair index's prefix, a target's onDelete the other.
  const through = define(
    relation.through,
    join,
    tenant,
    [
      { fields: keys(parentField, targetField), unique: true },
      { fields: keys(targetField) },
    ],
    {},
    labelOf(relation.through),
  );
  const ops = operations(through.schema, through.output, through.queryOutput);
  return {
    target: relation.target,
    onDelete: relation.onDelete ?? 'restrict',
    through,
    parentField,
    targetField,
    list: {
      // A link's ref fields populate as on any read.
      input: ops.find.input.extend({
        id: z.string(),
        populate: z.array(z.enum([parentField, targetField])).optional(),
      }),
      output: ops.find.output,
    },
    set: {
      input: z.object({
        id: z.string(),
        links: z
          .array(link)
          .max(maxLinks)
          .superRefine((links, ctx) => {
            const seen = new Set<unknown>();
            links.forEach((value, index) => {
              const target = value[targetField];
              if (seen.has(target)) {
                ctx.addIssue({
                  code: 'custom',
                  path: [index, targetField],
                  message: `${targetField} repeats an earlier link`,
                });
              }
              seen.add(target);
            });
          }),
      }),
      output: z.object({ docs: z.array(through.output) }),
    },
  };
}

// A collection with other hooks keeps the same event classes: a catalog
// matches an event to its class with instanceof.
function declared<
  Slug extends string,
  Shape extends z.core.$ZodShape,
  Tenant extends string,
  Relations extends AnyRelations,
  M extends string,
  S extends string,
  H extends string,
>(
  slug: Slug,
  label: Label,
  schema: Schema<Shape>,
  tenant: Collection<Slug, Shape, Tenant>['tenant'],
  indexes: readonly Index[],
  refs: readonly RefField[],
  relations: Relations,
  schemas: {
    readonly output: Operations<Shape, Tenant>['get']['output'];
    readonly clientOutput: ClientOutput<Shape, Tenant, M, H>;
    readonly queryOutput: QueryOutput<Shape, Tenant, H>;
    readonly maskable: readonly M[];
    readonly hidden: readonly H[];
    readonly serverFields: readonly S[];
    readonly clientInput: ClientInput<Shape, S>;
  },
  events: Events<Slug, Shape, Tenant>,
  hooks: Hooks<Shape, Tenant, S>,
): Collection<Slug, Shape, Tenant, Relations, M, S, H> {
  return {
    slug,
    label,
    schema,
    tenant,
    indexes,
    refs,
    relations,
    ...schemas,
    events,
    ...hooks,
    hooks: (next) =>
      declared<Slug, Shape, Tenant, Relations, M, S, H>(
        slug,
        label,
        schema,
        tenant,
        indexes,
        refs,
        relations,
        schemas,
        events,
        { ...hooks, ...next },
      ),
  };
}

/** Whether two indexes have the same keys, in the same order and directions. */
function sameKeys(a: Index, b: Index): boolean {
  return (
    Object.keys(a.fields).length === Object.keys(b.fields).length &&
    startsWith(a, b)
  );
}

/** Whether index `a` starts with the keys of `b`, in the same order and directions. */
function startsWith(a: Index, b: Index): boolean {
  const left = Object.entries(a.fields);
  return Object.entries(b.fields).every(([field, direction], i) => {
    const other = left[i];
    return other !== undefined && other[0] === field && other[1] === direction;
  });
}
