import type { Logger } from '@hexok/logger';
import {
  INVALID_SPAN_CONTEXT,
  context as otel,
  SpanKind,
  trace,
} from '@opentelemetry/api';
import {
  type ContractProcedure,
  type ContractRouterBrand,
  type ErrorMap,
  type ExpandResult,
  type Expansion,
  type InferContractProcedure,
  type InferSchemaInput,
  type InferSchemaOutput,
  isContractProcedure,
  procedure,
  router,
} from '@ts-pf/contract';
import type { DocsMeta } from '@ts-pf/docs';
import type { McpEffect } from '@ts-pf/mcp/meta';
import { isPFError, isUnexpectedError, type PFError } from '@ts-pf/protocol';
import {
  createImplementer,
  type ImplementedProcedure,
  type ImplementedRouter,
  type MiddlewareFn,
} from '@ts-pf/server';
import { validate } from 'hexok';
import { z } from 'zod';
import {
  type Access,
  type AccessCheck,
  type AccessFns,
  type AccessMap,
  type AccessReturns,
  CallAccess,
  CollectionAccess,
  type FieldsMap,
  familyContext,
} from './access.js';
import { Attempt } from './attempt.js';
import {
  type Action,
  type AnyCollection,
  type AnyRelation,
  type Operations,
  operations,
  type ReservedOperation,
  reservedOperations,
} from './collection.js';
import {
  type Body,
  type Executable,
  generatedUseCase,
  operationBody,
  relationBody,
} from './crud.js';
import { type EffectOf, generatedMeta, methodMeta } from './describe.js';
import {
  codeOf,
  type LatticeCode,
  type LatticeError,
  latticeClientError,
  latticeCodes,
  latticeErrors,
  toClientError,
} from './errors.js';
import {
  type CallContext,
  callerFields,
  type Family,
  type FamilyContext,
  loggedByFamily,
} from './family.js';
import {
  applyMask,
  type MaskPlan,
  maskedCollections,
  maskPlan,
} from './mask.js';
import {
  committed,
  type Delivery,
  type EventPublisher,
  type EventsPort,
  Outbox,
  outboxCollection,
} from './outbox.js';
import {
  expansionOf,
  populateInput,
  populateKeys,
  type Withheld,
} from './populate.js';
import { type CascadeFields, type RefSlugs, referrersOf } from './relations.js';
import { type ClientDoc, type Repo, repo, type Transaction } from './repo.js';
import type { CollectionStore } from './store.js';
import type { TenantField } from './tenancy.js';
import { failed, tracer } from './tracing.js';

const actions = [
  'find',
  'count',
  'countBy',
  'get',
  'create',
  'update',
  'delete',
] as const satisfies readonly Action[];

/** The effects `@ts-pf/mcp` knows, which a method's `effect` must be one of. */
const effects = ['read', 'write', 'destructive'] satisfies readonly McpEffect[];

/**
 * Names a collection slug, a relation or a method cannot take: ts-pf
 * `Implementer` keys, whose members they would shadow in the router.
 */
export const reservedNames = [
  '$context',
  'use',
  'useAfter',
  'middleware',
  'router',
] as const;
type Reserved = (typeof reservedNames)[number];

/**
 * Slug endings a collection cannot take (0067). `_versions` is kept for a
 * collection's versions (0052): a later `versions` option adds
 * `<slug>_versions`, which holds the versions and drafts and their
 * operations. A slug that starts with `_` is Lattice's too.
 */
export const reservedSlugSuffixes = ['_versions'] as const;
type ReservedSlugSuffix = (typeof reservedSlugSuffixes)[number];

type Ctor<I> = abstract new (...args: never[]) => I;

type Schemas = { readonly input: z.ZodType; readonly output: z.ZodType };

/**
 * What a method's class says about itself, beside its schemas: one
 * sentence on what it does, and whether it reads, writes or destroys. They
 * become its procedure's `docs` and `mcp` meta (0033).
 */
type MethodDescription = {
  readonly summary: string;
  readonly effect: McpEffect;
};

type MethodStatics = Schemas & MethodDescription;

/** An override as declared: a class, or one per operation of a relation. */
type AnyOverride = Ctor<unknown> | Readonly<Record<string, Ctor<unknown>>>;

/**
 * A collection, its access functions, the generated operations it exposes,
 * and the classes attached to it. A join collection a relation derived is an
 * entry too, so its events, refs and indexes count. It exposes nothing.
 */
type Entry = {
  readonly collection: AnyCollection;
  readonly access: AccessMap;
  readonly fields: FieldsMap;
  readonly operations: readonly Action[];
  readonly methods: Readonly<Record<string, Ctor<unknown> & MethodStatics>>;
  readonly overrides: Readonly<Record<string, AnyOverride>>;
};

/** The relation operations Lattice generates. */
const relationOps = ['list', 'set'] as const;
type RelationOp = (typeof relationOps)[number];

/**
 * The operation each relation operation is exposed with: the one whose
 * access it runs (0066).
 */
const exposedWith = {
  list: 'get',
  set: 'update',
} as const satisfies Record<RelationOp, Action>;

/** The relation operations exposed with the operations `A`. */
type RelationOpOf<A extends Action> = {
  [Op in RelationOp]: (typeof exposedWith)[Op] extends A ? Op : never;
}[RelationOp];

/** The relation operations exposed with `listed`. */
function relationOpsOf(listed: readonly Action[]): readonly RelationOp[] {
  return relationOps.filter((op) => listed.includes(exposedWith[op]));
}

/** The relations an entry exposes: all of them, or none when it exposes neither operation. */
function relationsOf(entry: Entry): [string, AnyRelation][] {
  return relationOpsOf(entry.operations).length === 0
    ? []
    : Object.entries(entry.collection.relations);
}

/** Whether an entry exposes anything. One that does not has no slice. */
function hasSlice({ operations: listed, methods }: Entry): boolean {
  return listed.length > 0 || Object.keys(methods).length > 0;
}

/** The entries a collection's relations add: their join collections. */
type JoinEntries<C extends AnyCollection> = {
  [K in keyof C['relations'] as C['relations'][K]['through']['slug']]: {
    collection: C['relations'][K]['through'];
    operations: readonly never[];
    methods: Record<never, never>;
    overrides: Record<never, never>;
  };
};

/** The entries with a contract slice: those that expose anything. */
type Sliced<E extends Entries> = {
  [S in keyof E as [
    E[S]['operations'][number] | keyof E[S]['methods'],
  ] extends [never]
    ? never
    : S]: E[S];
};

type Entries = Record<string, Entry>;

type Ops<Col extends AnyCollection> = Operations<
  Col['schema']['shape'],
  TenantField<Col>,
  Col['clientInput']['shape'],
  Col['queryOutput']
>;

/**
 * What a collection's create takes: its input schema's input type, so a
 * defaulted field may be left out. An override of create declares it.
 */
export type CreateInput<C extends AnyCollection> = z.input<
  Ops<C>['create']['input']
>;

/**
 * What a collection's update takes: the `id`, and each field to change. It
 * applies no defaults, and `null` clears an optional field with no default.
 * An override of update declares it.
 */
export type UpdateInput<C extends AnyCollection> = z.input<
  Ops<C>['update']['input']
>;

/**
 * What a client receives from operation `A` of `Col`: its documents as
 * `clientOutput`, each maskable field optional.
 */
type ClientOut<Col extends AnyCollection, A extends Action> = A extends
  | 'count'
  | 'countBy'
  ? Ops<Col>[A]['output']
  : A extends 'find'
    ? z.ZodObject<{
        docs: z.ZodArray<Col['clientOutput']>;
        next: z.ZodNullable<z.ZodString>;
      }>
    : Col['clientOutput'];

/** The maskable fields of `Col`. */
type MaskableOf<Col extends AnyCollection> = Col['maskable'][number];

/**
 * The `fields` option of `.collection()`: a read rule for each maskable
 * field, given the actor, and required exactly when there is one.
 */
type FieldsOption<Actor, Col extends AnyCollection> = [
  MaskableOf<Col>,
] extends [never]
  ? { readonly fields?: never }
  : {
      readonly fields: {
        readonly [K in MaskableOf<Col>]: {
          readonly read: (args: {
            readonly actor: Actor;
          }) => boolean | Promise<boolean>;
        };
      };
    };

/**
 * What a class attached as method `N` of `Col` must be: its statics name
 * `Col` and `<slug>.<N>`, say what it does and its effect, and `execute`
 * takes and returns its own schemas' types. `execute` is a property here,
 * not a method, so its input is checked contravariantly: a method signature
 * is bivariant and would accept a narrower input.
 */
type MethodCheck<C, Col extends AnyCollection, N, Ctx> = N extends
  | Action
  | 'read'
  | Reserved
  | ReservedOperation
  | keyof Col['relations']
  | `${string}.${string}`
  ? Ctor<unknown> &
      MethodStatics & {
        readonly '~error': `"${N & string}" is a generated operation, an access key, a relation, a ts-pf implementer key, a reserved name, or has a dot`;
      }
  : C extends {
        readonly input: infer I extends z.ZodType;
        readonly output: infer O extends z.ZodType;
      }
    ? C extends MethodDescription
      ? Ctor<{
          execute: (ctx: Ctx, input: z.output<I>) => Promise<z.output<O>>;
        }> & {
          readonly token: `${Col['slug']}.${N & string}`;
          readonly collection: Col;
          readonly input: I;
          readonly output: O;
          readonly summary: string;
          readonly effect: McpEffect;
        }
      : Ctor<unknown> &
          MethodStatics & {
            readonly '~error': `method "${N & string}" needs a summary and an effect: what it does, and whether it reads, writes or is destructive`;
          }
    : Ctor<unknown> & MethodStatics;

/** What a class that replaces relation operation `Op` of `Col.R` must be. */
type RelationOverrideCheck<
  Col extends AnyCollection,
  R extends keyof Col['relations'],
  Op extends RelationOp,
  Ctx,
> = Ctor<{
  execute: (
    ctx: Ctx,
    input: z.output<Col['relations'][R][Op]['input']>,
  ) => Promise<z.output<Col['relations'][R][Op]['output']>>;
}> & {
  readonly token: `${Col['slug']}.${R & string}.${Op}`;
  readonly collection: Col;
};

/**
 * An override keeps the summary and effect of the operation it replaces,
 * because clients see the same procedure. A class `X` that declares either
 * gains a key it lacks, so the error names the override.
 */
type Undescribed<X, Name extends string> = X extends
  | { readonly summary: unknown }
  | { readonly effect: unknown }
  ? {
      readonly '~error': `override "${Name}" keeps the generated summary and effect; remove its summary and effect statics`;
    }
  : unknown;

/**
 * What class `X`, replacing operation `A` of `Col`, must be. A relation's
 * operations are replaced by name: `{ categories: { set: Class } }`.
 */
type OverrideCheck<X, Col extends AnyCollection, A, Ctx> = A extends Action
  ? Ctor<{
      execute: (
        ctx: Ctx,
        input: z.output<Ops<Col>[A]['input']>,
      ) => Promise<z.output<Ops<Col>[A]['output']>>;
    }> & {
      readonly token: `${Col['slug']}.${A}`;
      readonly collection: Col;
    } & Undescribed<X, A>
  : A extends keyof Col['relations']
    ? {
        readonly [Op in RelationOp]?: RelationOverrideCheck<Col, A, Op, Ctx> &
          Undescribed<
            Op extends keyof X ? X[Op] : unknown,
            `${A & string}.${Op}`
          >;
      }
    : Ctor<unknown> & {
        readonly '~error': `"${A & string}" is not a generated operation or a relation`;
      };

// A rejected slug adds a key the collection lacks, so the error names it.
type SlugCheck<C extends AnyCollection, E extends Entries> = C extends {
  readonly slug: Reserved;
}
  ? { readonly '~error': `"${C['slug']}" is a ts-pf implementer key` }
  : C['slug'] extends `_${string}`
    ? {
        readonly '~error': `"${C['slug']}" starts with "_", which Lattice keeps for its own collections`;
      }
    : C['slug'] extends `${string}${ReservedSlugSuffix}`
      ? {
          readonly '~error': `"${C['slug']}" ends with "${ReservedSlugSuffix}", which Lattice keeps for a collection's versions`;
        }
      : C['slug'] extends keyof E
        ? { readonly '~error': `"${C['slug']}" is already a collection` }
        : [keyof JoinEntries<C> & (keyof E | C['slug'])] extends [never]
          ? unknown
          : {
              readonly '~error': `the join collection "${keyof JoinEntries<C> & (keyof E | C['slug']) & string}" is already a collection`;
            };

// A collection's tenant field needs an entry in the family's tenantOf. A
// rejected collection adds a key it lacks, so the error names it.
type TenantCheck<C extends AnyCollection, TenantFields extends string> = [
  TenantField<C>,
] extends [TenantFields]
  ? unknown
  : {
      readonly '~error': `"${C['slug']}" is tenanted by "${TenantField<C>}", but the family's tenantOf has no entry for it`;
    };

// A cascade deletes children on Lattice's own path, so a collection that
// overrides delete, such as with a soft delete, would lose rows it keeps.
// A rejected collection adds a key its options lack, so the error names the
// field.
type CascadeOverrideCheck<C extends AnyCollection, O> = 'delete' extends keyof O
  ? [CascadeFields<C['schema']['shape']>] extends [never]
    ? unknown
    : {
        readonly '~error': `${C['slug']} overrides delete, so ${C['slug']}.${CascadeFields<C['schema']['shape']> & string} cannot cascade; use restrict or nullify`;
      }
  : unknown;

/** Each operation and relation operation that `O` overrides and `A` leaves out. */
type Unexposed<O, A extends Action> =
  | Exclude<keyof O & Action, A>
  | {
      [R in Exclude<keyof O, Action>]: Exclude<
        keyof O[R] & RelationOp,
        RelationOpOf<A>
      > extends infer Op extends string
        ? `${R & string}.${Op}`
        : never;
    }[Exclude<keyof O, Action>];

/** The listed operations: `Action` when all are, so declarations stay short. */
type Listed<L extends readonly Action[]> = [Action] extends [L[number]]
  ? Action
  : L[number];

/**
 * Refuses an `operations` list that is not one literal: a widened
 * `Action[]` has no tuple type, and a list chosen by a condition is a union
 * of tuples. Either way the contract's types would hold operations that are
 * not served, and answer 404.
 */
type LiteralCheck<L extends readonly Action[]> = number extends L['length']
  ? LiteralError
  : IsUnion<L> extends true
    ? LiteralError
    : unknown;

type LiteralError = {
  readonly '~error': 'operations must be one literal list, such as ["find", "get"] or a tuple declared `as const`, not a widened Action[] or a choice between lists';
};

/** Whether `T` is a union: a list chosen by a condition is one. */
type IsUnion<T, U = T> = T extends unknown
  ? [U] extends [T]
    ? false
    : true
  : never;

// An override of an operation that is not exposed would never run. A
// rejected override adds a key its options lack, so the error names it.
type ExposedCheck<C extends AnyCollection, O, A extends Action> = [
  Unexposed<O, A>,
] extends [never]
  ? unknown
  : {
      readonly '~error': `${C['slug']} overrides "${Unexposed<O, A>}", which its operations do not expose`;
    };

// The events `P` takes. For a union it is what every member takes, as the
// parameter of a call to either one is, so a member that takes an event
// cannot hide one that refuses it.
type EventOf<P extends EventsPort> = (
  P extends Outbox<infer C>
    ? (event: Instance<C['events'][keyof C['events']]>) => void
    : P extends EventPublisher
      ? (event: Parameters<P['publish']>[0]) => void
      : never
) extends (event: infer Taken) => void
  ? Taken
  : never;

// Each event of `Col` that is not in `Taken`, by token.
type Refused<Col extends AnyCollection, Taken> = {
  [K in keyof Col['events']]: [Instance<Col['events'][K]>] extends [Taken]
    ? never
    : Instance<Col['events'][K]> extends { readonly token: infer T }
      ? T
      : never;
}[keyof Col['events']];

// Each event of every collection in `E` that is not in `Taken`.
type RefusedBy<E extends Entries, Taken> = {
  [S in keyof E]: Refused<E[S]['collection'], Taken>;
}[keyof E];

// Checked as a tuple, not through `P extends { publish(...) }`: publish is
// usually a method, and a method's parameter is bivariant, so a publisher of
// another catalog's events would pass. A rejected publisher adds a key it
// lacks, so the error names each token.
type EventsCheck<E extends Entries, P extends EventsPort> = [
  RefusedBy<E, EventOf<P>>,
] extends [never]
  ? unknown
  : {
      readonly '~error': `the events publisher does not take "${RefusedBy<E, EventOf<P>> & string}"`;
    };

// A rejected map adds a key it lacks, so the error names the code.
type DeclaredCheck<D> = [keyof D & LatticeCode] extends [never]
  ? unknown
  : {
      readonly '~error': `"${keyof D & LatticeCode & string}" is a Lattice error code`;
    };

/** The errors every procedure declares: Lattice's, then the app's. */
type Declared<D extends ErrorMap> = typeof latticeErrors & D;

/**
 * A procedure as ts-pf's `procedure.input(In).output(Out)` types it: a
 * caller sends the input schema's input type, so a defaulted field is
 * optional, and the handler receives its output type.
 */
type Procedure<
  In,
  Out,
  D extends ErrorMap,
  Fx extends McpEffect,
> = ContractProcedure<
  InferSchemaInput<In>,
  InferSchemaOutput<Out>,
  Declared<D>,
  MetaOf<Fx>,
  InferSchemaOutput<In>
>;

/**
 * A procedure's meta: its summary and MCP effect, generated or from a
 * method's statics. The effect is literal, so `@ts-pf/mcp`'s toolkit
 * filters by it in types as the server does. Written out, not named, so an
 * app's declarations name only what ts-pf exports (TS2883). The `lattice`
 * key is runtime only: clients read it from the catalog, and no type needs
 * it.
 */
type MetaOf<Fx extends McpEffect> = {
  readonly docs: DocsMeta;
  readonly mcp: { readonly effect: Fx };
};

type Flat<T> = { [K in keyof T]: T[K] } & {};

/** The ref fields of `Col`, and the slug each refers to. */
type RefsOf<Col extends AnyCollection> = RefSlugs<Col['schema']['shape']>;

/** A read that populates: `get` takes refs and relations, `find` refs only. */
type PopulatingRead = 'get' | 'find';

/** The `many()` relations a read of `Col` may populate. */
type RelationsOf<
  Col extends AnyCollection,
  R extends PopulatingRead,
> = R extends 'get' ? keyof Col['relations'] : never;

/**
 * What `populate` may name on read `R` of `Col`. A template literal, so an
 * error prints the union rather than the alias.
 */
type PopulateKey<
  Col extends AnyCollection,
  R extends PopulatingRead,
> = `${(keyof RefsOf<Col> | RelationsOf<Col, R>) & string}`;

/** A populated ref's document: the target's, or `Withheld`. */
type Target<E extends Entries, Slug> =
  | (Slug extends keyof E ? ClientDoc<E[Slug]['collection']> : never)
  | Withheld;

/** A ref field's expanded type, one target or a list. Null and undefined stay the field's own. */
type Swap<V, T> = V extends string
  ? T
  : V extends readonly string[]
    ? T[]
    : never;

/** A populated link of `Rel`: its fields and its target document. */
type Link<E extends Entries, Rel extends AnyRelation> = Flat<
  Omit<
    ClientDoc<Rel['through']>,
    | 'id'
    | 'createdAt'
    | 'updatedAt'
    | Rel['parentField']
    | Rel['targetField']
    | TenantField<Rel['through']>
  > & { doc: Target<E, Rel['target']> }
>;

/** Each ref field of `Col`, populated. */
type ExpandedRefs<E extends Entries, Col extends AnyCollection> = {
  [K in keyof RefsOf<Col>]: Swap<
    ClientDoc<Col>[K & keyof ClientDoc<Col>],
    Target<E, RefsOf<Col>[K]>
  >;
};

/** Each relation read `R` of `Col` may populate, as its links. */
type ExpandedLinks<
  E extends Entries,
  Col extends AnyCollection,
  R extends PopulatingRead,
> = {
  [N in RelationsOf<Col, R>]: Link<E, Col['relations'][N]>[];
};

/** What `populate` gives on read `R` of `Col`: the expansion's `fields`. */
type Expanded<
  E extends Entries,
  Col extends AnyCollection,
  R extends PopulatingRead,
> = Flat<ExpandedRefs<E, Col> & ExpandedLinks<E, Col, R>>;

/**
 * `Col`'s document as read `R` sends it: each ref field plain or
 * populated, and each relation only when populated.
 */
type Wide<
  E extends Entries,
  Col extends AnyCollection,
  R extends PopulatingRead,
> = Flat<
  {
    [K in keyof ClientDoc<Col>]: K extends keyof ExpandedRefs<E, Col>
      ? ClientDoc<Col>[K] | ExpandedRefs<E, Col>[K]
      : ClientDoc<Col>[K];
  } & Partial<ExpandedLinks<E, Col, R>>
>;

/**
 * A read of `Col`, as `contractOf` builds it: its output follows `populate`
 * through ts-pf's expandable outputs (0022), at the root (`get`) or in
 * `docs` (`find`, `list`). Plain when `Col` has no ref field.
 */
type Read<
  E extends Entries,
  Col extends AnyCollection,
  In,
  R extends PopulatingRead,
  D extends ErrorMap,
> = [PopulateKey<Col, R>] extends [never]
  ? never
  : ContractProcedure<
      Flat<InferSchemaInput<In> & { populate?: PopulateKey<Col, R>[] }>,
      R extends 'get'
        ? Wide<E, Col, R>
        : { docs: Wide<E, Col, R>[]; next: string | null },
      Declared<D>,
      MetaOf<EffectOf<R>>,
      Flat<
        InferSchemaOutput<In> & {
          populate?: PopulateKey<Col, R>[] | undefined;
        }
      >,
      Expansion<
        'populate',
        R extends 'get' ? [] : ['docs'],
        Expanded<E, Col, R>
      >
    >;

/** `Read`, or the plain procedure when there is nothing to populate. */
type ReadOr<
  E extends Entries,
  Col extends AnyCollection,
  In,
  Out,
  R extends PopulatingRead,
  D extends ErrorMap,
> = [Read<E, Col, In, R, D>] extends [never]
  ? Procedure<In, Out, D, EffectOf<R>>
  : Read<E, Col, In, R, D>;

/**
 * Generated operation `A` of entry `S`. An overridden read is plain: the
 * override serves it, and Lattice's population runs in the generated read.
 */
type Operation<
  E extends Entries,
  S extends Entry,
  A extends Action,
  D extends ErrorMap,
> = A extends 'get' | 'find'
  ? A extends keyof S['overrides']
    ? Procedure<
        Ops<S['collection']>[A]['input'],
        ClientOut<S['collection'], A>,
        D,
        EffectOf<A>
      >
    : ReadOr<
        E,
        S['collection'],
        Ops<S['collection']>[A]['input'],
        ClientOut<S['collection'], A>,
        A,
        D
      >
  : Procedure<
      Ops<S['collection']>[A]['input'],
      ClientOut<S['collection'], A>,
      D,
      EffectOf<A>
    >;

/** Operation `Op` of relation `R` of entry `S`. An overridden list is plain. */
type RelationOperation<
  E extends Entries,
  S extends Entry,
  R extends keyof S['collection']['relations'],
  Op extends RelationOp,
  D extends ErrorMap,
> = Op extends 'list'
  ? R extends keyof S['overrides']
    ? 'list' extends keyof S['overrides'][R]
      ? Procedure<
          S['collection']['relations'][R]['list']['input'],
          S['collection']['relations'][R]['list']['output'],
          D,
          EffectOf<'list'>
        >
      : RelationList<E, S, R, D>
    : RelationList<E, S, R, D>
  : Procedure<
      S['collection']['relations'][R][Op]['input'],
      S['collection']['relations'][R][Op]['output'],
      D,
      EffectOf<Op>
    >;

type RelationList<
  E extends Entries,
  S extends Entry,
  R extends keyof S['collection']['relations'],
  D extends ErrorMap,
> = ReadOr<
  E,
  S['collection']['relations'][R]['through'],
  S['collection']['relations'][R]['list']['input'],
  S['collection']['relations'][R]['list']['output'],
  'find',
  D
>;

/** One collection's contract slice: the generated operations plus its methods. */
type Slice<E extends Entries, S extends Entry, D extends ErrorMap> = {
  [K in
    | S['operations'][number]
    | (keyof S['methods'] & string)]: K extends Action
    ? Operation<E, S, K, D>
    : Procedure<
        S['methods'][K]['input'],
        S['methods'][K]['output'],
        D,
        S['methods'][K]['effect']
      >;
} & ([RelationOpOf<S['operations'][number]>] extends [never]
  ? unknown
  : {
      [R in keyof S['collection']['relations']]: {
        [Op in RelationOpOf<S['operations'][number]>]: RelationOperation<
          E,
          S,
          R,
          Op,
          D
        >;
      };
    });

/** Each ref whose slug is not a collection of `E`, as `slug.field → target`. */
type Unresolved<E extends Entries> = {
  [S in keyof E]: {
    [K in keyof RefSlugs<E[S]['collection']['schema']['shape']>]: RefSlugs<
      E[S]['collection']['schema']['shape']
    >[K] extends keyof E
      ? never
      : `${S & string}.${K & string} refers to "${RefSlugs<E[S]['collection']['schema']['shape']>[K] & string}"`;
  }[keyof RefSlugs<E[S]['collection']['schema']['shape']>];
}[keyof E];

// Collections may be added in any order, so refs can point both ways: they
// are checked where the definition is used, on `contract` and `build()`. A
// rejected definition gains a key, so the error names each ref.
type SlugsCheck<E extends Entries> = [Unresolved<E>] extends [never]
  ? unknown
  : {
      readonly '~error': `${Unresolved<E>}, which is not a collection of this framework`;
    };

/** The generated ts-pf contract: one slice per collection. */
export type Contract<E extends Entries, D extends ErrorMap> = {
  [S in keyof Sliced<E>]: Slice<E, E[S], D>;
} & ContractRouterBrand;

/** The contract as `.contract` gives it: with an `'~error'` key while a ref is unresolved. */
// With every ref resolved it is `Contract<E, D>` itself, not an
// intersection, so a declaration file names the contract instead of
// spelling out every collection. It reads `SlugsCheck<E>`, which `build()`
// computes too: a second conditional over `Unresolved<E>` cost core about
// 20k instantiations.
type CheckedContract<E extends Entries, D extends ErrorMap> =
  SlugsCheck<E> extends infer Check
    ? unknown extends Check
      ? Contract<E, D>
      : Contract<E, D> & Check
    : never;

type Instance<C> = C extends Ctor<infer I> ? I : never;

/** The instance of a declared class, or of each relation operation's. */
type InstanceOf<V, Ctx> =
  V extends Ctor<infer I>
    ? I & Executable<Ctx>
    : { [Op in keyof V]: Instance<V[Op]> & Executable<Ctx> };

type Instances<E extends Entries, Kind extends 'methods' | 'overrides', Ctx> = {
  [S in keyof E as [keyof E[S][Kind]] extends [never] ? never : S]: {
    [N in keyof E[S][Kind]]: InstanceOf<E[S][Kind][N], Ctx>;
  };
};

/** Each collection's repo, by slug. */
/** The repos of every collection, by slug: `build().repos`. */
export type Repos<E extends Entries> = {
  [S in keyof E]: Repo<E[S]['collection']>;
};

/**
 * A generated operation's body, as an override calls it: the operation
 * without the family's guards, logging and spans, which the override's own
 * use case has run (0036). Typed as a direct caller sees the generated use
 * case.
 */
type GeneratedBody<
  Schemas_ extends {
    readonly input: z.core.$ZodType;
    readonly output: z.core.$ZodType;
  },
  Ctx,
> = (
  ctx: Ctx,
  input: z.input<Schemas_['input']>,
) => Promise<z.output<Schemas_['output']>>;

/**
 * Create's body. On a collection with `serverFields` it also takes their
 * values, apart from the input: an override's `execute` receives the
 * caller's raw input, so spreading that into trusted values would let a
 * caller set a server field.
 */
type CreateBody<Col extends AnyCollection, Ctx> = (
  ctx: Ctx,
  input: CreateInput<Col>,
  ...server: [Col['serverFields'][number]] extends [never]
    ? []
    : [
        server?: {
          readonly [K in Col['serverFields'][number]]?: z.input<
            Col['schema']
          >[K];
        },
      ]
) => Promise<z.output<Ops<Col>['create']['output']>>;

/**
 * The body of each operation the app overrides, by slug, and of each
 * overridden relation operation by relation name: what an override may
 * call. An operation that is not overridden is not here.
 *
 * The variances are stated, because measuring them instantiates every
 * operation's input and output for a marker `E`, which cost an app over a
 * million instantiations. `Ctx` appears only in parameters, so it is `in`.
 * `E` decides the keys, the inputs and the outputs, so it is invariant: do
 * not loosen it.
 */
type Generated<in out E extends Entries, in Ctx> = {
  [S in keyof E as [keyof E[S]['overrides']] extends [never] ? never : S]: {
    [A in keyof E[S]['overrides'] & Action]: A extends 'create'
      ? CreateBody<E[S]['collection'], Ctx>
      : GeneratedBody<Ops<E[S]['collection']>[A], Ctx>;
  } & {
    [R in keyof E[S]['overrides'] & keyof E[S]['collection']['relations']]: {
      [Op in keyof E[S]['overrides'][R] & RelationOp]: GeneratedBody<
        E[S]['collection']['relations'][R][Op],
        Ctx
      >;
    };
  };
};

/**
 * What an instance factory receives: what exists before the use cases. The
 * overrides factory also receives the generated operations it may call.
 */
type Wiring<
  E extends Entries,
  Kind,
  P extends EventsPort,
  Ctx,
> = Kind extends 'overrides'
  ? {
      readonly repos: Repos<E>;
      readonly transaction: Transaction<
        Repos<E>,
        Generated<E, Ctx>,
        EventOf<P>
      >;
      readonly generated: Generated<E, Ctx>;
    }
  : {
      readonly repos: Repos<E>;
      readonly transaction: Transaction<
        Repos<E>,
        Record<never, never>,
        EventOf<P>
      >;
    };

/**
 * One kind of instance `build()` takes: a factory that returns one instance
 * per attached class, by slug and name. Required when a collection declared
 * that kind.
 */
type Factory<
  E extends Entries,
  Kind extends 'methods' | 'overrides',
  P extends EventsPort,
  Ctx,
> = [keyof Instances<E, Kind, Ctx>] extends [never]
  ? {
      readonly [K in Kind]?: (
        wiring: Wiring<E, Kind, P, Ctx>,
      ) => Record<never, never>;
    }
  : {
      readonly [K in Kind]: (
        wiring: Wiring<E, Kind, P, Ctx>,
      ) => Instances<E, Kind, Ctx>;
    };

/** What `build()` takes: the ports, and the method and override instances. */
type BuildOptions<E extends Entries, P extends EventsPort, Actor, Ctx> = {
  /**
   * Where every collection's documents live. A ref to a slug the definition
   * lacks is reported here, because the store is what every ref needs.
   */
  readonly store: CollectionStore & SlugsCheck<E>;
  /**
   * Decides access instead of the functions given at `.collection()`, such
   * as an adapter of another decision engine.
   */
  readonly access?: Access<Actor>;
  /**
   * The app's domain event publisher, or `outbox(DomainEvents)`. Generated
   * writes publish each collection's events through a publisher once they
   * commit. With an outbox, each write stores its events in its own
   * transaction, and a relay publishes them. An app with no subscribers
   * passes a publisher that does nothing.
   */
  readonly events: P & EventsCheck<E, P>;
} & Factory<E, 'methods', P, Ctx> &
  Factory<E, 'overrides', P, Ctx>;

/**
 * A generated use case as a direct caller sees it. Its `execute` parses its
 * own input, so it takes the schema's input type: defaulted fields may be
 * left out.
 */
type GeneratedUseCase<Col extends AnyCollection, A extends Action, Ctx> = {
  execute(
    ctx: Ctx,
    input: z.input<Ops<Col>[A]['input']>,
  ): Promise<z.output<Ops<Col>[A]['output']>>;
};

/** A generated relation operation as a direct caller sees it. */
type GeneratedRelationUseCase<
  Schemas_ extends {
    readonly input: z.core.$ZodType;
    readonly output: z.core.$ZodType;
  },
  Ctx,
> = {
  execute(
    ctx: Ctx,
    input: z.input<Schemas_['input']>,
  ): Promise<z.output<Schemas_['output']>>;
};

/**
 * A generated read as a direct caller sees it: its output follows
 * `populate`, as a client's does. It names only what ts-pf exports, so a
 * declaration file can spell it out.
 */
type ReadUseCase<Proc, Ctx> =
  InferContractProcedure<Proc> extends {
    readonly input: infer I;
    readonly output: infer O;
    readonly expand: infer X extends Expansion;
  }
    ? {
        execute<
          const P extends readonly (keyof X['fields'] & string)[] = readonly [],
        >(
          ctx: Ctx,
          input: I & { readonly populate?: P },
        ): Promise<ExpandResult<O, X, P>>;
      }
    : never;

/** The use case of generated operation `A`: a populating read, or plain. */
type OperationUseCase<
  E extends Entries,
  S extends Entry,
  A extends Action,
  Ctx,
> = [InferContractProcedure<Operation<E, S, A, ErrorMap>>['expand']] extends [
  never,
]
  ? GeneratedUseCase<S['collection'], A, Ctx>
  : ReadUseCase<Operation<E, S, A, ErrorMap>, Ctx>;

/** The instances of one collection's relation operations. */
type RelationUseCases<E extends Entries, S extends Entry, Ctx> = [
  RelationOpOf<S['operations'][number]>,
] extends [never]
  ? unknown
  : {
      [R in keyof S['collection']['relations']]: {
        [Op in RelationOpOf<
          S['operations'][number]
        >]: R extends keyof S['overrides']
          ? Op extends keyof S['overrides'][R]
            ? Instance<S['overrides'][R][Op]>
            : RelationUseCase<E, S, R, Op, Ctx>
          : RelationUseCase<E, S, R, Op, Ctx>;
      };
    };

/** The generated use case of relation operation `Op`: list populates. */
type RelationUseCase<
  E extends Entries,
  S extends Entry,
  R extends keyof S['collection']['relations'],
  Op extends RelationOp,
  Ctx,
> = Op extends 'list'
  ? ReadUseCase<RelationList<E, S, R, ErrorMap>, Ctx>
  : GeneratedRelationUseCase<S['collection']['relations'][R][Op], Ctx>;

/**
 * The instance that serves each procedure, generated, override or method:
 * `build().useCases`.
 */
export type UseCases<E extends Entries, Ctx> = {
  [S in keyof Sliced<E>]: {
    [A in E[S]['operations'][number]]: A extends keyof E[S]['overrides']
      ? Instance<E[S]['overrides'][A]>
      : OperationUseCase<E, E[S], A, Ctx>;
  } & {
    [N in keyof E[S]['methods']]: Instance<E[S]['methods'][N]>;
  } & RelationUseCases<E, E[S], Ctx>;
};

/**
 * The error a client receives for a LatticeError, as Lattice's procedures
 * send it, or undefined for any other. An app's own router sends Lattice's
 * errors through it, so both routes answer with one shape.
 */
type ClientError = {
  (error: LatticeError): PFError;
  (error: unknown): PFError | undefined;
};

/** What `build()` returns. */
export type Built<
  E extends Entries,
  D extends ErrorMap,
  P extends EventsPort,
  Actor,
  ActorInput = Actor,
> = {
  readonly app: ImplementedRouter<Contract<E, D>, CallContext<ActorInput>>;
  readonly useCases: UseCases<E, FamilyContext<Actor>>;
  readonly repos: Repos<E>;
  /** Runs work on the repos, and its events, as one store transaction. */
  readonly transaction: Transaction<Repos<E>, Record<never, never>, EventOf<P>>;
  readonly onError: typeof unexpectedErrors;
  readonly clientError: ClientError;
  /**
   * Creates the indexes each collection declares, collection by collection
   * in definition order, and never drops one. With an outbox, it first
   * creates the outbox's. Await it after the store has started and before
   * serving.
   */
  readonly ensure: () => Promise<void>;
  /**
   * The context for a direct `useCases.*.execute` call: the caller's, plus
   * the call's access. Access answers are kept on it, so make one per call
   * or per job.
   */
  readonly context: (base: CallContext<ActorInput>) => FamilyContext<Actor>;
};

/** Any procedure of the contract, a populated read's expansion included. */
type RuntimeProcedure = ContractProcedure<
  unknown,
  unknown,
  ErrorMap,
  Record<never, never>,
  unknown,
  Expansion
>;

/** A relation's node in a slice: its `list` and `set` procedures. */
type RuntimeRelation = Record<string, RuntimeProcedure>;

type RuntimeContract = Record<
  string,
  Record<string, RuntimeProcedure | RuntimeRelation>
>;

/** Whether a slice's node is a procedure, not a relation's node. */
function isProcedure(
  node: RuntimeProcedure | RuntimeRelation,
): node is RuntimeProcedure {
  return isContractProcedure(node);
}

/** The app's client errors: its declared map, and the mapper that builds them. */
type AppErrors<D extends ErrorMap> = {
  readonly declared: D;
  /** Returns the error a client receives. ts-pf sends one it returns unchanged as INTERNAL. */
  readonly map: (error: unknown) => unknown;
};

/** Instances by slug and name; a relation's by slug, relation and operation. */
type RuntimeInstances<Ctx> = Readonly<
  Record<
    string,
    | Readonly<
        Record<
          string,
          Executable<Ctx> | Readonly<Record<string, Executable<Ctx>>>
        >
      >
    | undefined
  >
>;

/**
 * A factory as the implementation of `build()` reads it. A method
 * signature, so its parameter compares bivariantly with the precise
 * factory the overload states.
 */
type FactoryFn<Actor, W> = {
  factory(wiring: W): RuntimeInstances<FamilyContext<Actor>>;
}['factory'];

/** What the methods factory receives, as the implementation builds it. */
type RuntimeWiring = {
  readonly repos: Readonly<Record<string, Repo<AnyCollection>>>;
  readonly transaction: Transaction<
    RuntimeWiring['repos'],
    Record<never, never>,
    object
  >;
};

/** Each overridden body, by slug, as the implementation builds them. */
type RuntimeGenerated = Readonly<
  Record<string, Readonly<Record<string, unknown>>>
>;

/** What the overrides factory receives: also each overridden body. */
type RuntimeOverrideWiring = RuntimeWiring & {
  readonly transaction: Transaction<
    RuntimeWiring['repos'],
    RuntimeGenerated,
    object
  >;
  readonly generated: RuntimeGenerated;
};

/**
 * An app's definition: its family, its error map and its collections, with
 * the methods and overrides attached to them. It holds no ports, so its
 * `contract` needs no store and no publisher. `build()` wires it.
 */
export class Framework<
  Actor,
  D extends ErrorMap,
  E extends Entries,
  TenantFields extends string = string,
  ActorInput = Actor,
> {
  #contract: CheckedContract<E, D> | undefined;

  constructor(
    private readonly family: Family<Actor, TenantFields, ActorInput>,
    private readonly errors: AppErrors<ErrorMap>,
    private readonly entries: readonly Entry[],
  ) {}

  /**
   * Adds a collection, and the methods and overrides attached to it. Its slug
   * becomes its contract slice.
   */
  collection<
    C extends AnyCollection,
    const R extends AccessReturns<R, C>,
    // `access`'s keys. `R` is lost when an access function is a generic
    // helper's call beside a method, so `AccessCheck` reads them from here.
    K extends PropertyKey,
    M extends {
      [N in keyof M]: MethodCheck<M[N], C, N, FamilyContext<Actor>>;
    } = Record<never, never>,
    O extends {
      [A in keyof O]: OverrideCheck<O[A], C, A, FamilyContext<Actor>>;
    } = Record<never, never>,
    // The listed operations, as a tuple: a widened `Action[]` would put
    // every operation in the contract's types (LiteralCheck).
    const L extends readonly Action[] = typeof actions,
  >(
    collection: C & SlugCheck<C, E> & TenantCheck<C, TenantFields>,
    options: {
      /**
       * Who may do what (0021): `read` (find, count, countBy, get, and
       * populating a ref to this collection), `create`, `update` and `delete`,
       * listed or not, and one per method. A missing function denies.
       */
      readonly access: AccessFns<Actor, R, C> & { readonly [P in K]: unknown };
      /**
       * The generated operations clients can call (0066): all of them when
       * left out, and none when empty. A relation's `list` is exposed with
       * `get`, and its `set` with `update`.
       */
      readonly operations?: L;
      readonly methods?: M;
      readonly overrides?: O;
    } & FieldsOption<Actor, C> &
      AccessCheck<R, M, C, K> &
      CascadeOverrideCheck<C, O> &
      ExposedCheck<C, O, L[number]> &
      LiteralCheck<L>,
  ): Framework<
    Actor,
    D,
    E &
      Record<
        C['slug'],
        {
          collection: C;
          operations: readonly Listed<L>[];
          methods: M;
          overrides: O;
        }
      > &
      JoinEntries<C>,
    TenantFields,
    ActorInput
  > {
    const { slug } = collection;
    const { tenant } = collection;
    if (tenant !== undefined && !Object.hasOwn(this.family.tenantOf, tenant)) {
      throw new Error(
        `Lattice: "${slug}" is tenanted by "${tenant}", but the family's tenantOf has no entry for it`,
      );
    }
    if (reservedNames.some((key) => key === slug)) {
      throw new Error(`Lattice: "${slug}" is a ts-pf implementer key`);
    }
    if (this.entries.some((entry) => entry.collection.slug === slug)) {
      throw new Error(`Lattice: "${slug}" is already a collection`);
    }
    const relations = Object.entries(collection.relations);
    const joins = relations.map(([, relation]) => relation.through);
    for (const { slug } of [collection, ...joins]) {
      if (slug.startsWith('_')) {
        throw new Error(
          `Lattice: "${slug}" starts with "_", which Lattice keeps for its own collections`,
        );
      }
      const suffix = reservedSlugSuffixes.find((end) => slug.endsWith(end));
      if (suffix !== undefined) {
        throw new Error(
          `Lattice: "${slug}" ends with "${suffix}", which Lattice keeps for a collection's versions`,
        );
      }
    }
    for (const join of joins) {
      if (
        join.slug === slug ||
        this.entries.some((entry) => entry.collection.slug === join.slug) ||
        joins.filter((other) => other.slug === join.slug).length > 1
      ) {
        throw new Error(
          `Lattice: the join collection "${join.slug}" is already a collection`,
        );
      }
    }
    for (const [name] of relations) {
      if (reservedNames.some((key) => key === name)) {
        throw new Error(
          `Lattice: relation "${slug}.${name}" is a ts-pf implementer key`,
        );
      }
    }
    const methods: Entry['methods'] = options.methods ?? {};
    for (const name of Object.keys(methods)) {
      if (
        [...reservedNames, ...actions, ...reservedOperations, 'read'].some(
          (key) => key === name,
        ) ||
        relations.some(([relation]) => relation === name) ||
        name.includes('.')
      ) {
        throw new Error(`Lattice: "${slug}.${name}" cannot be a method name`);
      }
      // Its summary is the tool description MCP sends a model, and the
      // admin's label for the action. Its effect gives MCP its hints. A
      // JavaScript caller, or a widened class, reaches here unchecked.
      const summary = methods[name]?.summary;
      const effect: unknown = methods[name]?.effect;
      if (
        typeof summary !== 'string' ||
        summary.trim() === '' ||
        !effects.some((known) => known === effect)
      ) {
        throw new Error(
          `Lattice: method "${slug}.${name}" needs a summary and an effect: one sentence on what it does, and whether it is 'read', 'write' or 'destructive'`,
        );
      }
    }
    const listed: readonly Action[] = options.operations ?? actions;
    for (const name of listed) {
      if (!actions.includes(name)) {
        throw new Error(
          `Lattice: "${slug}" lists "${name}", which is not a generated operation`,
        );
      }
    }
    const overrides: Entry['overrides'] = options.overrides ?? {};
    for (const [action, override] of Object.entries(overrides)) {
      const classes: [string, Ctor<unknown>][] =
        typeof override === 'function'
          ? [[action, override]]
          : Object.entries(override).map(
              ([op, cls]): [string, Ctor<unknown>] => [`${action}.${op}`, cls],
            );
      for (const [name, cls] of classes) {
        if ('summary' in cls || 'effect' in cls) {
          throw new Error(
            `Lattice: override "${slug}.${name}" keeps the generated summary and effect; remove its summary and effect statics`,
          );
        }
      }
    }
    const fields: FieldsMap = options.fields ?? {};
    const given = Object.keys(fields);
    const { maskable } = collection;
    if (
      given.length !== maskable.length ||
      !maskable.every((field) => Object.hasOwn(fields, field))
    ) {
      throw new Error(
        `Lattice: ${slug} needs exactly one fields rule for each maskable field (${maskable.join(', ') || 'none'}); it has ${given.join(', ') || 'none'}`,
      );
    }
    // The generated create with nothing to write a required server field:
    // every call would fail. With a hook or an override, the write checks.
    const unset = collection.serverFields.find((field) => {
      const schema = collection.schema.shape[field];
      return schema !== undefined && !z.safeParse(schema, undefined).success;
    });
    if (
      unset !== undefined &&
      listed.includes('create') &&
      overrides.create === undefined &&
      collection.beforeChange === undefined
    ) {
      throw new Error(
        `Lattice: ${slug} exposes create, and nothing sets its server field "${unset}"; override create, set it in beforeChange, or give it a default`,
      );
    }
    const cascading = collection.refs.find((ref) => ref.onDelete === 'cascade');
    if (overrides.delete !== undefined && cascading !== undefined) {
      throw new Error(
        `Lattice: ${slug} overrides delete, so ${slug}.${cascading.field} cannot cascade; use restrict or nullify`,
      );
    }
    // A relation's list runs the parent's read, and its set the parent's
    // update (0028).
    const declared: AccessMap = options.access;
    const access: AccessMap = Object.fromEntries([
      ...Object.entries(declared),
      ...relations.flatMap(([name]): [string, AccessMap[string]][] => [
        ...(declared.read === undefined
          ? []
          : [
              [`${name}.list`, declared.read] satisfies [
                string,
                AccessMap[string],
              ],
            ]),
        ...(declared.update === undefined
          ? []
          : [
              [`${name}.set`, declared.update] satisfies [
                string,
                AccessMap[string],
              ],
            ]),
      ]),
    ]);
    for (const action of Object.keys(overrides)) {
      if (
        !actions.some((key) => key === action) &&
        !relations.some(([relation]) => relation === action)
      ) {
        throw new Error(
          `Lattice: "${slug}.${action}" is not a generated operation or a relation`,
        );
      }
    }
    const hidden: readonly string[] = [
      ...actions.filter((action) => !listed.includes(action)),
      ...relations.flatMap(([name]) =>
        relationOps
          .filter((op) => !listed.includes(exposedWith[op]))
          .map((op) => `${name}.${op}`),
      ),
    ];
    for (const [action, override] of Object.entries(overrides)) {
      const names =
        typeof override === 'function'
          ? [action]
          : Object.keys(override).map((op) => `${action}.${op}`);
      for (const name of names) {
        if (hidden.includes(name)) {
          throw new Error(
            `Lattice: ${slug} overrides "${name}", which its operations do not expose`,
          );
        }
      }
    }
    return new Framework<
      Actor,
      D,
      E &
        Record<
          C['slug'],
          {
            collection: C;
            operations: readonly Listed<L>[];
            methods: M;
            overrides: O;
          }
        > &
        JoinEntries<C>,
      TenantFields,
      ActorInput
    >(this.family, this.errors, [
      ...this.entries,
      {
        collection,
        access,
        fields,
        // In one order, however the app lists them.
        operations: actions.filter((action) => listed.includes(action)),
        methods,
        overrides,
      },
      ...joins.map((join) => ({
        collection: join,
        access: {},
        fields: {},
        operations: [],
        methods: {},
        overrides: {},
      })),
    ]);
  }

  /**
   * The ts-pf contract: one slice per collection. Built on first read and
   * the same object after, so clients and codegen import it with no ports.
   */
  get contract(): CheckedContract<E, D> {
    checkSlugs(this.entries);
    this.#contract ??= contractOf<E, D>(this.entries, this.errors.declared);
    return this.#contract;
  }

  /**
   * Wires the definition to its ports: the implemented router, the use
   * cases, the repos, and the edge's `onError`. `methods` and `overrides`
   * build the declared instances from the repos. The overload states the
   * precise types; the implementation works on the runtime shape, which a
   * loop over collections cannot express as a mapped type.
   */
  build<P extends EventsPort>(
    options: BuildOptions<E, P, Actor, FamilyContext<Actor>>,
  ): Built<E, D, P, Actor, ActorInput>;
  build(options: {
    readonly store: CollectionStore;
    readonly events: EventsPort;
    readonly access?: Access<Actor>;
    readonly methods?: FactoryFn<Actor, RuntimeWiring>;
    readonly overrides?: FactoryFn<Actor, RuntimeOverrideWiring>;
  }): {
    readonly app: ImplementedRouter<unknown, CallContext<ActorInput>>;
    readonly useCases: Readonly<
      Record<string, Readonly<Record<string, unknown>>>
    >;
    readonly repos: RuntimeWiring['repos'];
    readonly transaction: RuntimeWiring['transaction'];
    readonly onError: typeof unexpectedErrors;
    readonly clientError: ClientError;
    readonly ensure: () => Promise<void>;
    readonly context: (base: CallContext<ActorInput>) => FamilyContext<Actor>;
  } {
    checkSlugs(this.entries);
    const { store, events } = options;
    const referrers = referrersOf(
      this.entries.map((entry) => entry.collection),
    );
    const collections = new Map(
      this.entries.map(({ collection }) => [collection.slug, collection]),
    );
    const access =
      options.access ??
      new CollectionAccess(
        new Map(
          this.entries.map((entry) => [entry.collection.slug, entry.access]),
        ),
        new Map(
          this.entries.map((entry) => [entry.collection.slug, entry.fields]),
        ),
      );
    const context = (base: CallContext<ActorInput>): FamilyContext<Actor> =>
      familyContext(access, base, this.family);
    const reposOf = (on: CollectionStore) =>
      Object.fromEntries(
        this.entries.map(({ collection }) => [
          collection.slug,
          repo(on, collection),
        ]),
      );
    const repos = reposOf(store);
    type Ctx = FamilyContext<Actor>;
    // Every generated operation, with its body and the class that overrides
    // it, if any: a generated use case runs the body, and an override may
    // call it as `generated` (0036). Whether an operation is overridden is
    // decided here, once, for both.
    const slices = this.entries.flatMap((entry) => {
      if (!hasSlice(entry)) return [];
      const { collection, overrides } = entry;
      const ops = operations(
        collection.clientInput,
        collection.output,
        collection.queryOutput,
      );
      const operationsOf = entry.operations.map((action) => {
        // A read takes `populate`: one schema, for its input and its body.
        const populate = populateInput(
          action === 'get' || action === 'find'
            ? populateKeys(collection, action)
            : [],
        );
        const declared = overrides[action];
        return {
          action,
          input: ops[action].input.extend(populate.shape),
          bodyOn: (on: CollectionStore, publisher: Delivery) =>
            operationBody(
              this.family,
              on,
              publisher,
              collection,
              ops,
              action,
              populate,
              referrers,
              collections,
            ),
          override: typeof declared === 'function' ? declared : undefined,
        };
      });
      const relations = relationsOf(entry).map(([name, relation]) => {
        const declared = overrides[name];
        const opOverrides =
          declared === undefined || typeof declared === 'function'
            ? {}
            : declared;
        return {
          name,
          relation,
          ops: relationOpsOf(entry.operations).map((op) => ({
            op,
            bodyOn: (on: CollectionStore, publisher: Delivery) =>
              relationBody(
                this.family,
                on,
                publisher,
                collection,
                name,
                relation,
                op,
                collections,
              ),
            override: opOverrides[op],
          })),
        };
      });
      return [{ entry, ops, operationsOf, relations }];
    });
    // Only the overridden operations' bodies, on a store and its events:
    // what each override may call. A transaction tracks each call.
    const generatedOn = (
      on: CollectionStore,
      publisher: Delivery,
      tracked: (body: Body<Ctx>) => Body<Ctx> = (body) => body,
    ): RuntimeGenerated =>
      Object.fromEntries(
        slices.flatMap(({ entry, operationsOf, relations }) => {
          const declared = {
            ...Object.fromEntries(
              operationsOf
                .filter(({ override }) => override !== undefined)
                .map(({ action, bodyOn }) => [
                  action,
                  tracked(bodyOn(on, publisher)),
                ]),
            ),
            ...Object.fromEntries(
              relations.flatMap(({ name, ops }) => {
                const overridden = ops.filter(
                  ({ override }) => override !== undefined,
                );
                return overridden.length === 0
                  ? []
                  : [
                      [
                        name,
                        Object.fromEntries(
                          overridden.map(({ op, bodyOn }) => [
                            op,
                            tracked(bodyOn(on, publisher)),
                          ]),
                        ),
                      ],
                    ];
              }),
            ),
          };
          return Object.keys(declared).length === 0
            ? []
            : [[entry.collection.slug, declared]];
        }),
      );
    // Everything a transaction's work publishes is held, in the order the
    // calls finish: its own events, and the ones its generated bodies owe.
    const transactionWith =
      <G>(
        generated: (
          on: CollectionStore,
          attempt: Attempt,
          tracked: (body: Body<Ctx>) => Body<Ctx>,
        ) => G,
      ): Transaction<RuntimeWiring['repos'], G, object> =>
      (work) =>
        committed(store, events, true, (tx) => {
          const attempt = new Attempt(tx);
          return attempt.run(() =>
            work({
              repos: reposOf(attempt.store),
              generated: generated(
                tx,
                attempt,
                (body) =>
                  (...args) =>
                    attempt.track(() => body(...args)),
              ),
              events: { publish: (event) => attempt.publish(event) },
            }),
          );
        });
    const transaction: RuntimeWiring['transaction'] = transactionWith(
      () => ({}),
    );
    const overrideTransaction: RuntimeOverrideWiring['transaction'] =
      transactionWith(generatedOn);
    const methodInstances = options.methods?.({ repos, transaction });
    const overrideInstances = options.overrides?.({
      repos,
      transaction: overrideTransaction,
      generated: generatedOn(store, events),
    });
    // Each operation and method's use case, and each relation operation's,
    // by slug: the procedures of a slice and its nested relation nodes.
    const operationUseCases: Record<
      string,
      Record<string, Executable<Ctx>>
    > = {};
    const relationUseCases: Record<
      string,
      Record<string, Record<string, Executable<Ctx>>>
    > = {};
    for (const { entry, ops, operationsOf, relations } of slices) {
      const { collection, methods } = entry;
      const { slug } = collection;
      const sliceUseCases: Record<string, Executable<Ctx>> = {};
      for (const { action, input, bodyOn, override } of operationsOf) {
        sliceUseCases[action] =
          override === undefined
            ? generatedUseCase(
                this.family,
                `${slug}.${action}`,
                { collection, input, output: ops[action].output },
                bodyOn(store, events),
              )
            : instanceOf(
                'override',
                [slug, action],
                override,
                overrideInstances,
              );
      }
      for (const [name, method] of Object.entries(methods)) {
        sliceUseCases[name] = instanceOf(
          'method',
          [slug, name],
          method,
          methodInstances,
        );
      }
      operationUseCases[slug] = sliceUseCases;
      const sliceRelations: Record<
        string,
        Record<string, Executable<Ctx>>
      > = {};
      for (const { name, relation, ops: relationOperations } of relations) {
        const opUseCases: Record<string, Executable<Ctx>> = {};
        for (const { op, bodyOn, override } of relationOperations) {
          opUseCases[op] =
            override === undefined
              ? generatedUseCase(
                  this.family,
                  `${slug}.${name}.${op}`,
                  { collection, ...relation[op] },
                  bodyOn(store, events),
                )
              : instanceOf(
                  'override',
                  [slug, name, op],
                  override,
                  overrideInstances,
                );
        }
        sliceRelations[name] = opUseCases;
      }
      relationUseCases[slug] = sliceRelations;
    }

    // One implementer per slice and per relation node, each typed by its own
    // procedures: ts-pf's types read a node that may be a procedure or a
    // router as a procedure. The root router places each procedure at its
    // path and checks the tree against the whole contract.
    const contract: RuntimeContract = this.contract;
    // Masking reads each output schema once, here. With no maskable or
    // hidden field in the app, nothing can be masked, so no schema needs
    // reading.
    const masking = this.entries.some(
      ({ collection }) =>
        collection.maskable.length > 0 || collection.hidden.length > 0,
    );
    const maskOf = (
      path: readonly string[],
      procedure: RuntimeProcedure,
    ): Mask | undefined => {
      if (!masking) return undefined;
      const where = path.join('.');
      const { output } = procedure['~pf'];
      if (!(output instanceof z.core.$ZodType)) {
        throw new Error(
          `Lattice: the output of "${where}" is not a Zod schema, which Lattice cannot see through to mask a field`,
        );
      }
      const plan = maskPlan(output, where);
      if (plan === undefined) return undefined;
      return {
        plan,
        collections: [...maskedCollections(plan)].flatMap((slug) => {
          const found = collections.get(slug);
          return found === undefined ? [] : [found];
        }),
      };
    };
    type Implemented = ImplementedProcedure<
      RuntimeProcedure,
      CallContext<ActorInput>
    >;
    const tree: Record<
      string,
      Record<string, Implemented | Record<string, Implemented>>
    > = {};
    const implement = (
      path: readonly string[],
      procedures: Readonly<Record<string, RuntimeProcedure>>,
      useCasesOf: Readonly<Record<string, Executable<Ctx>>> | undefined,
    ): Record<string, Implemented> => {
      const impl =
        createImplementer(procedures).$context<CallContext<ActorInput>>();
      const node: Record<string, Implemented> = {};
      for (const [name, procedure] of Object.entries(procedures)) {
        const builder = impl[name];
        const useCase = useCasesOf?.[name];
        if (builder === undefined || useCase === undefined) {
          throw new Error(
            `Lattice: no procedure "${[...path, name].join('.')}"`,
          );
        }
        const mask = maskOf([...path, name], procedure);
        // A fresh context per call: a createLocalClient context object is
        // shared by every call, and access answers are kept on the context.
        // Every procedure's output is masked here, generated or not, so an
        // override or a method cannot skip it.
        node[name] = builder.handler(async ({ input, context: base }) => {
          const ctx = context(base);
          const output = await useCase.execute(ctx, input);
          return mask === undefined ? output : masked(mask, output, ctx);
        });
      }
      return node;
    };
    for (const [slug, slice] of Object.entries(contract)) {
      const procedures: Record<string, RuntimeProcedure> = {};
      const nodes: Record<string, Record<string, RuntimeProcedure>> = {};
      for (const [name, node] of Object.entries(slice)) {
        if (isProcedure(node)) procedures[name] = node;
        else nodes[name] = node;
      }
      const sliceTree: Record<
        string,
        Implemented | Record<string, Implemented>
      > = implement([slug], procedures, operationUseCases[slug]);
      for (const [name, node] of Object.entries(nodes)) {
        sliceTree[name] = implement(
          [slug, name],
          node,
          relationUseCases[slug]?.[name],
        );
      }
      tree[slug] = sliceTree;
    }
    const useCases = Object.fromEntries(
      Object.entries(operationUseCases).map(([slug, sliceUseCases]) => [
        slug,
        { ...sliceUseCases, ...relationUseCases[slug] },
      ]),
    );
    const tenants = new Map(
      this.entries.flatMap(({ collection }) =>
        collection.tenant === undefined
          ? []
          : [[collection.slug, collection.tenant] as const],
      ),
    );
    const errors = clientCalls(this.family, this.errors.map, tenants);
    function clientError(error: LatticeError): PFError;
    function clientError(error: unknown): PFError | undefined;
    function clientError(error: unknown): PFError | undefined {
      return latticeClientError(error, tenants);
    }
    return {
      app: rootRouter<CallContext<ActorInput>>(
        createImplementer(contract)
          .$context<CallContext<ActorInput>>()
          .use(errors),
        tree,
      ),
      useCases,
      repos,
      transaction,
      onError: unexpectedErrors,
      clientError,
      ensure: async () => {
        if (events instanceof Outbox) {
          // A relay reads the new rows, which have no retryAt, in order, and
          // apart from them the rows whose retry is due. This serves both.
          await store.ensure(outboxCollection, [
            { fields: { retryAt: 1, createdAt: 1, position: 1 } },
          ]);
        }
        for (const { collection } of this.entries) {
          if (collection.indexes.length === 0) continue;
          await store.ensure(collection.slug, collection.indexes);
        }
      },
      context,
    };
  }
}

/** Throws on a ref whose slug is not a collection of `entries`. */
function checkSlugs(entries: readonly Entry[]): void {
  const slugs = new Set(entries.map((entry) => entry.collection.slug));
  for (const { collection } of entries) {
    for (const { field, slug } of collection.refs) {
      if (!slugs.has(slug)) {
        throw new Error(
          `Lattice: ${collection.slug}.${field} refers to "${slug}", which is not a collection of this framework`,
        );
      }
    }
  }
}

/**
 * The contract of `entries`: Lattice's declared errors and the app's on
 * every procedure. The overload states its type; the implementation builds
 * it in a loop over collections, which a mapped type cannot express.
 */
function contractOf<E extends Entries, D extends ErrorMap>(
  entries: readonly Entry[],
  declared: ErrorMap,
): CheckedContract<E, D>;
function contractOf(
  entries: readonly Entry[],
  declared: ErrorMap,
): RuntimeContract {
  const call = procedure.errors({ ...latticeErrors, ...declared });
  // What a client receives of each collection's documents: each maskable
  // field optional. Where and sort stay on the stored output, so a caller
  // allowed to read a field can filter by it.
  const outputs = new Map(
    entries.map(({ collection }) => [collection.slug, collection.clientOutput]),
  );
  /** A page of `doc`s, as find and list return them. */
  const page = (doc: z.ZodObject) =>
    z.object({ docs: z.array(doc), next: z.string().nullable() });
  const slices: RuntimeContract = {};
  for (const entry of entries) {
    if (!hasSlice(entry)) continue;
    const { collection, operations: listed, methods, overrides } = entry;
    const slice: Record<string, RuntimeProcedure | RuntimeRelation> = {};
    const ops = operations(
      collection.clientInput,
      collection.output,
      collection.queryOutput,
    );
    const doc = collection.clientOutput;
    const { slug, label } = collection;
    for (const action of listed) {
      const output =
        action === 'count' || action === 'countBy'
          ? ops[action].output
          : action === 'find'
            ? page(doc)
            : doc;
      slice[action] = call
        .meta(generatedMeta({ slug, label, op: action, populate: [] }))
        .input(ops[action].input)
        .output(output);
    }
    // A read's output follows its `populate` list, through ts-pf's
    // expandable outputs (0022): the output is the wide document.
    // An overridden read is plain: Lattice populates in the generated one.
    if (
      listed.includes('get') &&
      overrides.get === undefined &&
      populateKeys(collection, 'get').length > 0
    ) {
      const { fields, wide } = expansionOf(collection, outputs, 'get');
      slice.get = call
        .meta(
          generatedMeta({
            slug,
            label,
            op: 'get',
            populate: populateKeys(collection, 'get'),
          }),
        )
        .input(
          ops.get.input.extend(
            populateInput(populateKeys(collection, 'get')).shape,
          ),
        )
        .output(wide)
        .expand({ key: 'populate', fields });
    }
    if (
      listed.includes('find') &&
      overrides.find === undefined &&
      populateKeys(collection, 'find').length > 0
    ) {
      const { fields, wide } = expansionOf(collection, outputs, 'find');
      slice.find = call
        .meta(
          generatedMeta({
            slug,
            label,
            op: 'find',
            populate: populateKeys(collection, 'find'),
          }),
        )
        .input(
          ops.find.input.extend(
            populateInput(populateKeys(collection, 'find')).shape,
          ),
        )
        .output(page(wide))
        .expand({ key: 'populate', at: ['docs'], fields });
    }
    for (const [name, method] of Object.entries(methods)) {
      const { summary, effect } = method;
      slice[name] = call
        .meta(methodMeta({ slug, label, name, summary, effect }))
        .input(method.input)
        .output(method.output);
    }
    for (const [name, relation] of relationsOf(entry)) {
      const declared = overrides[name];
      const { fields, wide } = expansionOf(relation.through, outputs, 'find');
      const plain = typeof declared === 'object' && declared.list !== undefined;
      const list = call.meta(
        generatedMeta({
          slug,
          label,
          op: 'list',
          relation: name,
          target: relation.target,
          populate: plain ? [] : Object.keys(fields),
        }),
      );
      const node: Record<RelationOp, RuntimeProcedure> = {
        list: plain
          ? list.input(relation.list.input).output(relation.list.output)
          : list
              .input(relation.list.input)
              .output(page(wide))
              .expand({ key: 'populate', at: ['docs'], fields }),
        set: call
          .meta(
            generatedMeta({
              slug,
              label,
              op: 'set',
              relation: name,
              target: relation.target,
              populate: [],
            }),
          )
          .input(relation.set.input)
          .output(relation.set.output),
      };
      slice[name] = Object.fromEntries(
        relationOpsOf(listed).map((op) => [op, node[op]]),
      );
    }
    slices[collection.slug] = slice;
  }
  return router(slices);
}

/**
 * The edge's `onError`, such as `FetchHandler`'s: it logs each unexpected
 * error (ts-pf's `isUnexpectedError`) that no family logged as a failure. A
 * throw inside `execute` reaches the edge unchanged, and the family has
 * logged it once already. Logged here: a throw the family never saw, such as
 * the context factory's or ts-pf's output check, and a refusal the app's
 * map keeps from clients, which the family logged only at info. Typed
 * structurally, so core needs no `@ts-pf/server-http`: it fits
 * `FetchHandlerOnError`, which also passes the request.
 */
function unexpectedErrors(logger: Logger): (error: unknown) => void {
  return (error) => {
    if (!isUnexpectedError(error) || loggedByFamily(error) === 'failed') {
      return;
    }
    if (error instanceof Error) logger.error(error);
    else logger.error('Unexpected error', { thrown: error });
  };
}

/**
 * The instance passed to `build()` for one declared class. The type check is
 * structural, so it accepts a different class with the same members;
 * `instanceof` catches that here.
 */
function instanceOf<Ctx>(
  kind: 'method' | 'override',
  path: readonly [string, string] | readonly [string, string, string],
  declared: Ctor<unknown>,
  instances: RuntimeInstances<Ctx> | undefined,
): Executable<Ctx> {
  const [slug, name, op] = path;
  const found = instances?.[slug]?.[name];
  // A relation's instances are one more level down, by operation.
  const instance =
    op === undefined || found === undefined || isExecutable(found)
      ? found
      : found[op];
  const at = path.join('.');
  if (instance === undefined || !isExecutable(instance)) {
    throw new Error(`Lattice: no instance for ${kind} "${at}"`);
  }
  if (!(instance instanceof declared)) {
    throw new Error(
      `Lattice: "${at}" instance is not an instance of ${declared.name}`,
    );
  }
  return instance;
}

/**
 * Whether a value is an implementer node, which has `router()`. The
 * predicate claims that `router()` returns the implemented router, as its
 * signature in ts-pf says, but checks only that `router` is a function.
 * The claim is not left unguarded: ts-pf's `router()` checks the tree
 * against the whole contract at runtime, and throws on a missing or extra
 * implementation (build.test.ts proves it). The predicate goes with
 * `rootRouter()`.
 */
function hasRouter<Ctx>(
  value: object,
): value is { router(tree: object): ImplementedRouter<unknown, Ctx> } {
  return 'router' in value && typeof value.router === 'function';
}

/**
 * The finished root router. The runtime contract's slice node is
 * `RuntimeProcedure | RuntimeRelation`, and ts-pf (1.0) types a node that
 * may be a procedure as one: `IsContractProcedure` of the union is true, so
 * `RouterImplCheck` wants an implemented procedure where a relation's
 * router sits. The root implementer's `router()` is therefore called
 * through its runtime shape, and its result typed by `hasRouter`. At
 * runtime ts-pf still checks the tree against the whole contract, sets each
 * procedure's path and adds the root middleware. This function and
 * `hasRouter` go when ts-pf ships a `RouterImplCheck` that decides a mixed
 * node by the implementation's node, or a public guard for an implemented
 * router. Exported for its test only; it is not in index.ts.
 */
export function rootRouter<Ctx>(
  implementer: object,
  tree: object,
): ImplementedRouter<unknown, Ctx> {
  if (!hasRouter<Ctx>(implementer)) {
    throw new Error('Lattice: the ts-pf implementer has no router()');
  }
  return implementer.router(tree);
}

/** Whether an instance entry is a use case, not a relation's map of them. */
function isExecutable<Ctx>(
  value: Executable<Ctx> | Readonly<Record<string, Executable<Ctx>>>,
): value is Executable<Ctx> {
  return 'execute' in value && typeof value.execute === 'function';
}

/**
 * The middleware on every procedure, and the only one, so the outermost.
 *
 * - It traces the call: one span per procedure, active while the procedure
 *   runs, so the use case's span and the store's spans nest under it. Its
 *   outcome is what the client receives, except that an error the family
 *   logged as a fault fails here too.
 * - It replaces a thrown error with the one the client receives
 *   (`toClientError`).
 * - It logs each refusal no family logged, once, at info: a guard's, and
 *   ts-pf's own input check, which runs after `.use()` middleware. An error
 *   sent as INTERNAL is the edge's `onError` to log.
 *
 * One middleware, because the span and the log both read the error the
 * client receives.
 */
function clientCalls<Actor, ActorInput>(
  family: Family<Actor, string, ActorInput>,
  map: (error: unknown) => unknown,
  tenants: ReadonlyMap<string, string>,
): MiddlewareFn<CallContext<ActorInput>> {
  return async ({ context, next, path }) => {
    const span = tracer.startSpan(path.join('/'), { kind: SpanKind.SERVER });
    // A real span, sampled or not, is made active, so the use case's span
    // and the store's nest under it and share its sampling. The no-op API's
    // span has no context to pass on, so without an SDK the call makes none.
    const recording = span.isRecording();
    // By identity: the no-op span carries the API's one invalid context.
    const active = span.spanContext() !== INVALID_SPAN_CONTEXT;
    if (recording) {
      span.setAttributes({
        'rpc.system': 'ts-pf',
        'rpc.service': path[0] ?? '',
        'rpc.method': path.slice(1).join('/'),
      });
    }
    try {
      const output = await (active
        ? otel.with(trace.setSpan(otel.active(), span), next)
        : next());
      if (recording) span.setAttribute('lattice.outcome', 'ok');
      return output;
    } catch (error) {
      const sent = toClientError(error, map, tenants);
      // The family's verdict stands: an error it logged as a fault fails
      // here too, even when the map sends it to the client.
      if (
        !isPFError(sent) ||
        sent.code === 'INTERNAL' ||
        loggedByFamily(error) === 'failed'
      ) {
        failed(span, error);
        throw sent;
      }
      // A refusal is the caller's, not a failure: the status stays UNSET.
      if (recording) {
        span.setAttributes({
          'lattice.outcome': 'refused',
          'lattice.code': sent.code,
        });
      }
      // An error no family saw is judged by what the client receives:
      // ts-pf's own input check, or an access rule that throws while the
      // output is masked.
      if (loggedByFamily(error) === undefined) {
        const [collection, action] = path;
        // The guards may not have checked the actor yet.
        const actor = validate(family.actor, context.actor);
        context.logger.info(path.join('.'), {
          collection,
          action,
          ...(actor.ok
            ? callerFields(family, tenants.get(path[0] ?? ''), actor.value)
            : {}),
          outcome: 'refused',
          ...(codeOf(error) ?? { code: sent.code }),
        });
      }
      throw sent;
    } finally {
      span.end();
    }
  };
}

/**
 * Starts an app's definition: the family every generated and hand-written
 * use case extends, and the app's client errors. It takes no ports;
 * `build()` does.
 */
export function framework<
  Actor,
  TenantFields extends string,
  D extends ErrorMap = Record<never, never>,
  ActorInput = Actor,
>(options: {
  family: Family<Actor, TenantFields, ActorInput>;
  /**
   * The app's client errors, such as app-template's `clientErrors` and
   * `toRpcError`. Every procedure declares them next to Lattice's codes. An
   * app with no domain errors leaves this out.
   */
  errors?: {
    readonly declared: D & DeclaredCheck<D>;
    readonly map: (error: unknown) => unknown;
  };
}): Framework<Actor, D, Record<never, never>, TenantFields, ActorInput> {
  const errors = options.errors ?? { declared: {}, map: (error) => error };
  for (const code of Object.keys(errors.declared)) {
    if (latticeCodes.includes(code)) {
      throw new Error(`Lattice: "${code}" is a Lattice error code`);
    }
  }
  return new Framework<
    Actor,
    D,
    Record<never, never>,
    TenantFields,
    ActorInput
  >(options.family, errors, []);
}

/** A procedure's mask: where its output holds maskable fields, and whose. */
type Mask = {
  readonly plan: MaskPlan;
  readonly collections: readonly AnyCollection[];
};

/**
 * `output` without the fields the caller's rules withhold, asked once per
 * call per collection. A field of a collection outside the app is withheld.
 */
async function masked(
  mask: Mask,
  output: unknown,
  ctx: { readonly access: CallAccess },
): Promise<unknown> {
  const withheld = new Map(
    await Promise.all(
      mask.collections.map(
        async (collection): Promise<[string, ReadonlySet<string>]> => [
          collection.slug,
          await CallAccess.withheld(ctx.access, collection),
        ],
      ),
    ),
  );
  return applyMask(
    mask.plan,
    output,
    ({ collection, field }) => withheld.get(collection)?.has(field) ?? true,
  );
}
