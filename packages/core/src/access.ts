import { isDeepStrictEqual } from 'node:util';
import { Adapter, Port, validate } from 'hexok';
import type { z } from 'zod';
import type { Action, AnyCollection } from './collection.js';
import { LatticeError } from './errors.js';
import {
  type CallContext,
  type Family,
  type FamilyContext,
  tenantFor,
} from './family.js';
import type { Doc } from './repo.js';
import { Scope, type Tenant, tenancy, tenantClause } from './tenancy.js';
import {
  type AnyWhere,
  both,
  checkCodeWhere,
  type FieldWhere,
  type Where,
} from './where.js';

/** What `Access.check` decides on: who does what to which collection. */
export type AccessRequest<Actor> = {
  readonly actor: Actor;
  readonly collection: string;
  /** A generated operation, or a method's name. */
  readonly action: Action | (string & {});
  /** The parsed input. Passed for `create` only. */
  readonly data?: unknown;
};

/**
 * Decides what a call may see and change (0005). `true` allows every row,
 * `false` refuses the call with FORBIDDEN, and a `Where` limits it to the
 * rows that match. The `Where` names the collection's fields; the port spans
 * every collection, so it is untyped here.
 */
export abstract class Access<Actor = unknown> extends Port('Access') {
  abstract check(request: AccessRequest<Actor>): Promise<boolean | AnyWhere>;
  /**
   * Which of `fields`, a collection's maskable fields, `actor` may read.
   * A field not in the answer is withheld from what the caller receives,
   * so an adapter that forgets a field withholds it.
   */
  abstract readable(request: {
    readonly actor: Actor;
    readonly collection: string;
    readonly fields: readonly string[];
  }): Promise<readonly string[]>;
}

/**
 * One access function as the default adapter stores it. A method signature,
 * so its parameter is bivariant: a function typed by the app's actor and a
 * collection's document fits.
 */
type AccessFunction = {
  fn(args: {
    readonly actor: unknown;
    readonly data?: unknown;
  }): boolean | AnyWhere | Promise<boolean | AnyWhere>;
}['fn'];

/** The access functions given at `.collection()`, by action or method name. */
export type AccessMap = Readonly<Record<string, AccessFunction>>;

/** One field rule as the default adapter stores it; bivariant, as above. */
type ReadRule = {
  fn(args: { readonly actor: unknown }): boolean | Promise<boolean>;
}['fn'];

/** The `fields` rules given at `.collection()`, by field. */
export type FieldsMap = Readonly<Record<string, { readonly read: ReadRule }>>;

/** The keys of `access` besides method names. `read` serves find, count, countBy and get. */
type AccessAction = 'read' | 'create' | 'update' | 'delete';

/** What an access function may return for `A`. Create has no row to filter. */
type Allowed<A, D> = A extends 'create' ? boolean : boolean | Where<D>;

/** What an access function receives for `A`. Create also gets its input. */
type AccessArgs<Actor, A, C extends AnyCollection> = A extends 'create'
  ? { readonly actor: Actor; readonly data: z.output<C['clientInput']> }
  : { readonly actor: Actor };

/**
 * The return types `R` of a collection's access functions, by key. Inferred
 * from the functions, so `AccessCheck` can read the keys of each `Where`:
 * TypeScript does not check excess properties on an object literal that an
 * arrow function returns.
 */
export type AccessReturns<R, C extends AnyCollection> = {
  [A in keyof R]: Allowed<A, Doc<C>>;
};

/** The `access` option of `.collection()`, typed by the app's actor. */
export type AccessFns<Actor, R, C extends AnyCollection> = {
  readonly [A in keyof R]: (
    args: AccessArgs<Actor, A, C>,
  ) => R[A] | Promise<R[A]>;
};

/** Each key of a returned `Where` that names no field and no operator. */
type Unknown<W, D> = W extends boolean
  ? never
  :
      | Exclude<keyof W, keyof D | 'and' | 'or'>
      | {
          [K in keyof W & keyof D]: Exclude<keyof W[K], keyof FieldWhere<D[K]>>;
        }[keyof W & keyof D]
      | (W extends { readonly and: readonly (infer I)[] }
          ? Unknown<I, D>
          : never)
      | (W extends { readonly or: readonly (infer I)[] }
          ? Unknown<I, D>
          : never);

type AccessError<R, M, C extends AnyCollection, K, Listed> =
  | {
      [A in keyof R]: A extends 'read' | (Listed & AccessAction) | keyof M
        ? [Unknown<R[A], Doc<C>>] extends [never]
          ? never
          : `access.${A & string} filters on "${Unknown<R[A], Doc<C>> & string}", which ${C['slug']} does not have`
        : `"${A & string}" is not an action of ${C['slug']}`;
    }[keyof R]
  | {
      [N in Exclude<
        keyof M,
        Given<R, K>
      >]: `${C['slug']}.${N & string} has no access function; it is always FORBIDDEN`;
    }[Exclude<keyof M, Given<R, K>>];

/** `access`'s keys: `K`, unless it widened to every string, as from `any`. */
type Given<R, K> = string extends K ? keyof R : K;

/**
 * Checks `.collection()`'s options: each `Where` names the collection's
 * fields, each key is an action or a method, and each method has a
 * function. `Listed` is the operations the collection exposes. `read` is
 * always a key, because populating a ref to the collection runs it (0048).
 * On the options object, not on `access`: a check on `access`
 * would depend on the functions it types, and `actor` would lose its type.
 * `K` is `access`'s keys, inferred apart from `R`: beside a method, a
 * generic helper's call leaves `R` uninferred, and each method would read as
 * having no function.
 */
export type AccessCheck<R, M, C extends AnyCollection, K, Listed> = [
  AccessError<R, M, C, K, Listed>,
] extends [never]
  ? unknown
  : { readonly '~error': AccessError<R, M, C, K, Listed> };

/**
 * The default adapter: the functions given at `.collection(C, { access })`.
 * `find`, `count`, `countBy` and `get` run `read`. A missing function denies.
 */
export class CollectionAccess extends Adapter(Access) {
  constructor(
    private readonly maps: ReadonlyMap<string, AccessMap>,
    private readonly fields: ReadonlyMap<string, FieldsMap> = new Map(),
  ) {
    super();
  }

  override async readable(request: {
    readonly actor: unknown;
    readonly collection: string;
    readonly fields: readonly string[];
  }): Promise<readonly string[]> {
    const rules = this.fields.get(request.collection) ?? {};
    const answers = await Promise.all(
      request.fields.map(async (field) => {
        // Own keys only, as for access; a missing rule withholds.
        const rule = Object.hasOwn(rules, field) ? rules[field] : undefined;
        return rule !== undefined &&
          (await rule.read({ actor: request.actor })) === true
          ? [field]
          : [];
      }),
    );
    return answers.flat();
  }

  override async check(request: AccessRequest<unknown>) {
    const { actor, collection, action, data } = request;
    const map = this.maps.get(collection);
    const name =
      action === 'find' ||
      action === 'get' ||
      action === 'count' ||
      action === 'countBy'
        ? 'read'
        : action;
    // Own keys only: an action named `toString` must not reach the prototype.
    const fn =
      map !== undefined && Object.hasOwn(map, name) ? map[name] : undefined;
    if (fn === undefined) return false;
    return fn(action === 'create' ? { actor, data } : { actor });
  }
}

/**
 * What trusted code passes to a `Repo` call instead of a `Scope`: event
 * handlers, workers and scripts that act for no caller. It reads and writes
 * every row.
 */
export const unscoped: unique symbol = Symbol('lattice.unscoped');

/** What one call's `CallAccess` asks its caller for. */
type Caller = {
  /** The access answer for `action` on `collection`. */
  check(
    collection: string,
    action: string,
    data: unknown,
  ): Promise<boolean | AnyWhere>;
  /**
   * The actor's tenant for a tenant field. Asked after the guards, so the
   * actor is valid.
   */
  tenant(field: string): Tenant | undefined;
  /** Logs a bypassed scope of a tenanted collection. */
  bypassed(collection: string, action: string): void;
  /** Which of a collection's maskable `fields` the actor may read. */
  readable(
    collection: string,
    fields: readonly string[],
  ): Promise<readonly string[]>;
};

/** The generated writes a bypass may not make on a tenanted collection. */
const writes: readonly string[] = ['create', 'update', 'delete'];

/**
 * The access and tenant of one call, on `ctx.access`. Each access answer is
 * kept for the life of the context, so a guard and `execute` check once
 * between them. Create keeps only each collection's last answer, for
 * equal `data`.
 */
export class CallAccess {
  /** Answers by collection slug, then action. */
  readonly #answers = new Map<
    string,
    Map<string, Promise<boolean | AnyWhere>>
  >();
  /** The tenants already asked for, by tenant field. */
  readonly #tenants = new Map<string, Tenant>();
  /** The bypassed scopes already logged, as `slug action`. */
  readonly #logged = new Set<string>();
  /** The maskable fields withheld from the caller, by collection slug. */
  readonly #withheld = new Map<string, Promise<ReadonlySet<string>>>();
  /** The last create answer by collection slug, with the data it was asked for. */
  readonly #created = new Map<
    string,
    { readonly data: unknown; readonly answer: Promise<boolean | AnyWhere> }
  >();

  /**
   * @param actor The call's actor as the family's schema parsed it, or a
   * failed parse. The family's first guard reads it: nothing after that
   * guard sees an actor the schema did not produce.
   */
  constructor(
    private readonly caller: Caller,
    private readonly actor:
      | { readonly ok: true; readonly value: unknown }
      | { readonly ok: false },
  ) {}

  /**
   * Whether `ctx.access` is a call's access whose actor parsed, and
   * `ctx.actor` is that parsed value. A context made any other way, or whose
   * actor was swapped after the parse, is refused. It reads `ctx.actor` only
   * after the parse succeeded: on a failed one, reading it throws.
   */
  static parsed(ctx: {
    readonly access: unknown;
    readonly actor: unknown;
  }): boolean {
    const { access } = ctx;
    return (
      access instanceof CallAccess &&
      access.actor.ok &&
      access.actor.value === ctx.actor
    );
  }

  /**
   * The scope of `action` on `collection`: the tenant clause ANDed with the
   * access `Where`. Throws FORBIDDEN when access says no; an unknown action
   * has no function, so it is refused too. A bypass reads across tenants,
   * and a generated write under it is FORBIDDEN. An actor with no tenant
   * for the collection's field is FORBIDDEN before access is asked. Create's
   * `data` is the parsed data it will write. It is not parsed here: a second
   * parse may change a value, and access would decide on one that is not
   * stored.
   */
  async scope<C extends AnyCollection>(
    collection: C,
    action: Action | (string & {}),
    data?: unknown,
  ): Promise<Scope<C['slug']>> {
    const { slug } = collection;
    const tenant = this.#tenantOf(collection);
    if (tenant === tenancy.none) throw LatticeError.FORBIDDEN();
    // A relation's set writes too: `<relation>.set`. Method names have no dot.
    if (
      tenant === tenancy.bypass &&
      (writes.includes(action) || action.endsWith('.set'))
    ) {
      throw LatticeError.FORBIDDEN();
    }
    const answer = await this.answer(slug, action, data);
    if (answer === false) throw LatticeError.FORBIDDEN();
    if (answer !== true) {
      checkCodeWhere(
        collection.output,
        answer,
        `the "${action}" access of "${slug}"`,
      );
    }
    if (tenant === tenancy.bypass) this.#logBypass(slug, action);
    return new Scope(
      slug,
      both(
        tenantClause(collection, tenant),
        answer === true ? undefined : answer,
      ),
      typeof tenant === 'string' ? tenant : undefined,
    );
  }

  /**
   * The fields of `collection` withheld from the caller of `access`: every
   * hidden field, and each maskable one `Access.readable` does not allow,
   * asked once per call. Static, like `stampOf`, so it is not on
   * `ctx.access`: the family guard and the router call it, and apps do not.
   */
  static withheld(
    access: CallAccess,
    collection: {
      readonly slug: string;
      readonly maskable: readonly string[];
      readonly hidden: readonly string[];
    },
  ): Promise<ReadonlySet<string>> {
    const { slug, maskable, hidden } = collection;
    if (maskable.length === 0) return Promise.resolve(new Set(hidden));
    let answer = access.#withheld.get(slug);
    if (answer === undefined) {
      answer = access.caller
        .readable(slug, maskable)
        .then(
          (readable) =>
            new Set([
              ...hidden,
              ...maskable.filter((field) => !readable.includes(field)),
            ]),
        );
      access.#withheld.set(slug, answer);
    }
    return answer;
  }

  /**
   * The tenant id a generated create stamps on `collection`. Undefined for
   * a global collection.
   */
  static stampOf(
    access: CallAccess,
    collection: AnyCollection,
  ): string | undefined {
    const tenant = access.#tenantOf(collection);
    return typeof tenant === 'string' ? tenant : undefined;
  }

  /** The caller's tenant on `collection`, or undefined when it is global. */
  #tenantOf(collection: AnyCollection): Tenant | undefined {
    const field = collection.tenant;
    if (field === undefined) return undefined;
    const kept = this.#tenants.get(field);
    if (kept !== undefined) return kept;
    const value = this.caller.tenant(field);
    // Fail closed: a null tenant would match rows with no tenant (Mongo's
    // null rule), and an empty one would stamp rows no tenant owns. An app
    // bug, not a client refusal, so a plain Error.
    if (
      value !== tenancy.bypass &&
      value !== tenancy.none &&
      (typeof value !== 'string' || value === '')
    ) {
      throw new Error(
        `Lattice: tenantOf.${field} returned ${JSON.stringify(value) ?? String(value)} for "${collection.slug}"; it must return a non-empty string, tenancy.bypass or tenancy.none`,
      );
    }
    this.#tenants.set(field, value);
    return value;
  }

  #logBypass(slug: string, action: string): void {
    const key = `${slug} ${action}`;
    if (this.#logged.has(key)) return;
    this.#logged.add(key);
    this.caller.bypassed(slug, action);
  }

  private answer(
    slug: string,
    action: string,
    data: unknown,
  ): Promise<boolean | AnyWhere> {
    if (action === 'create') {
      // Create's answer depends on its data. The family guard and the
      // create body both ask (0036): with equal data, the function runs
      // once; an override that changed the data is asked again. So is a
      // create whose schema has a default that differs per parse, such as a
      // generated id or a timestamp: the two parses are unequal, which costs
      // a second run and nothing else. The key is a copy, because the body
      // hands its data to beforeChange, which may change it in place.
      const kept = this.#created.get(slug);
      if (kept !== undefined && isDeepStrictEqual(kept.data, data)) {
        return kept.answer;
      }
      const answer = this.caller.check(slug, action, data);
      this.#created.set(slug, { data: structuredClone(data), answer });
      return answer;
    }
    let answers = this.#answers.get(slug);
    if (answers === undefined) {
      answers = new Map();
      this.#answers.set(slug, answers);
    }
    const kept = answers.get(action);
    if (kept !== undefined) return kept;
    const answer = this.caller.check(slug, action, undefined);
    answers.set(action, answer);
    return answer;
  }
}

/**
 * The context of one call. The actor is parsed once, here, with the
 * family's schema, and everything downstream gets the parsed value: access
 * functions, `tenantOf`, `actorId`, the log lines, `execute` and events. So
 * a key the schema strips, or a value it transforms, never reaches them.
 * An actor that does not parse gives a context whose actor throws
 * UNAUTHORIZED, and the family's first guard refuses the call before
 * anything reads it.
 */
export function familyContext<Actor, ActorInput>(
  access: Access<Actor>,
  base: CallContext<ActorInput>,
  family: Pick<
    Family<Actor, string, ActorInput>,
    'actor' | 'actorId' | 'tenantOf'
  >,
): FamilyContext<Actor> {
  const parsed = validate(family.actor, base.actor);
  if (!parsed.ok) return unparsedContext(base);
  const actor = parsed.value;
  const { logger } = base;
  const caller: Caller = {
    check: (collection, action, data) =>
      access.check({
        actor,
        collection,
        action,
        ...(action === 'create' ? { data } : {}),
      }),
    tenant: (field) => tenantFor(family, field, actor),
    bypassed: (collection, action) =>
      logger.info('tenancy.bypass', {
        actorId: family.actorId(actor),
        collection,
        action,
        tenancy: 'bypass',
      }),
    readable: (collection, fields) =>
      access.readable({ actor, collection, fields }),
  };
  return {
    ...base,
    actor,
    access: new CallAccess(caller, { ok: true, value: actor }),
  };
}

/**
 * The context of a call whose actor did not parse. The family's first guard
 * refuses it UNAUTHORIZED before anything runs, so it has no actor to give:
 * reading the actor, or asking its access anything, throws the same.
 */
function unparsedContext<Actor>(
  base: CallContext<unknown>,
): FamilyContext<Actor> {
  const refuse = (): never => {
    throw LatticeError.UNAUTHORIZED();
  };
  return {
    ...base,
    get actor(): Actor {
      return refuse();
    },
    access: new CallAccess(
      { check: refuse, tenant: refuse, bypassed: refuse, readable: refuse },
      { ok: false },
    ),
  };
}

/** The filter a `Repo` call runs under. A scope for another collection throws. */
export function whereOf(
  slug: string,
  scope: Scope | typeof unscoped,
): AnyWhere | undefined {
  if (scope === unscoped) return undefined;
  if (scope.collection !== slug) {
    throw new Error(
      `Lattice: the "${slug}" repo was given a scope for "${scope.collection}"`,
    );
  }
  return scope.where;
}
