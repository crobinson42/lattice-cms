import type { z } from 'zod';
import { unscoped, whereOf } from './access.js';
import type { AnyCollection } from './collection.js';
import { LatticeError, parse } from './errors.js';
import { type GroupableField, type GroupsOf, maxGroups } from './group.js';
import { defaultLimit, defaultSort, keyOf, type Sort } from './sort.js';
import {
  type CollectionStore,
  type FindQuery,
  type Patch,
  type StoredDoc,
  withoutUndefined,
} from './store.js';
import { type Scope, type TenantField, withoutTenant } from './tenancy.js';
import {
  type AnyWhere,
  both,
  checkCodeWhere,
  nullish,
  type Where,
} from './where.js';

/** A collection's stored document: its schema plus `id`, `createdAt` and `updatedAt`. */
export type Doc<C extends { readonly output: z.ZodType }> = z.output<
  C['output']
>;

/**
 * A collection's document as a client receives it: `Doc`, with each
 * maskable field optional, since the caller's rules may withhold it.
 */
export type ClientDoc<C extends { readonly clientOutput: z.ZodType }> =
  z.output<C['clientOutput']>;

/** A query of `Repo.find`. Each key is optional; the defaults are find's. */
export type RepoQuery<D> = {
  readonly where?: Where<D>;
  readonly sort?: Sort<D>;
  readonly limit?: number;
  /** The `next` cursor of the previous page. */
  readonly after?: string;
};

/** What `Repo.countBy` counts: the documents matching `where`, by `field`. */
export type RepoCountBy<D, F extends GroupableField<D>> = {
  readonly field: F;
  readonly where?: Where<D>;
  /** The most groups to return. */
  readonly limit?: number;
};

/**
 * What a `Repo` call runs under: the call's scope for this collection, from
 * `ctx.access.scope()`, or `unscoped` for trusted code that acts for no
 * caller. Required, so a forgotten filter cannot read every row (0023).
 */
export type RepoScope<C extends AnyCollection> =
  | Scope<C['slug']>
  | typeof unscoped;

/**
 * What `insert` runs under. A tenanted collection's new row needs its
 * tenant, so `unscoped` cannot insert into it: use the call's scope, or
 * `tenancy.scope(C, tenantId)`.
 */
export type InsertScope<C extends AnyCollection> = [TenantField<C>] extends [
  never,
]
  ? RepoScope<C>
  : Scope<C['slug']>;

/**
 * A typed view of the `CollectionStore` for one collection, for hand-written
 * use cases and event handlers. It is trusted: no hooks, no events and no
 * access. `insert` parses its data with the schema, as create does; `update`
 * writes its typed patch as given. Each call runs under
 * the scope it is given: a row outside it acts as missing. A tenant bypass
 * scope reads only: a write through it on a tenanted collection is
 * FORBIDDEN.
 */
export interface Repo<C extends AnyCollection> {
  get(id: string, scope: RepoScope<C>): Promise<Doc<C> | null>;
  /** The docs that exist and are in scope, in the order of `ids`. */
  getMany(ids: readonly string[], scope: RepoScope<C>): Promise<Doc<C>[]>;
  find(
    query: RepoQuery<Doc<C>>,
    scope: RepoScope<C>,
  ): Promise<{
    docs: Doc<C>[];
    next: string | null;
  }>;
  /** How many documents in scope match `where`. */
  count(where: Where<Doc<C>>, scope: RepoScope<C>): Promise<number>;
  /**
   * How many documents in scope that match `where` hold each value of
   * `field`, as the generated countBy counts. `limit` defaults to 1000.
   */
  countBy<F extends GroupableField<Doc<C>>>(
    query: RepoCountBy<Doc<C>, F>,
    scope: RepoScope<C>,
  ): Promise<GroupsOf<Doc<C>, F>>;
  /**
   * Parses `data` with the collection's schema, as create does: defaults
   * apply, unknown keys are dropped, and a failed check is VALIDATION. Then
   * stores it with `createdAt`, `updatedAt`, the scope's tenant, and a new
   * `id`, or `options.id`. An id that exists is CONFLICT.
   */
  insert(
    data: z.input<C['schema']>,
    scope: InsertScope<C>,
    options?: InsertOptions,
  ): Promise<Doc<C>>;
  /**
   * The next number of `field`'s sequence: 1, then 2, and so on. A tenanted
   * collection counts apart for each tenant, so `scope` needs one. It stores
   * nothing in a document: write the number in `field`. In a transaction, use
   * its repos. A rollback gives the number back, and another call can get
   * it, so do not use it outside the database until the commit. Outside a
   * transaction, a number whose insert fails is skipped.
   */
  next(
    field: C['serverFields'][number],
    scope: InsertScope<C>,
  ): Promise<number>;
  /**
   * Writes the fields in `patch` and bumps `updatedAt`; null when no doc in
   * scope has `id`, or it fails `options.if`. It never writes the tenant
   * field.
   */
  update(
    id: string,
    patch: Partial<z.output<C['schema']>>,
    scope: RepoScope<C>,
    options?: WriteOptions<Doc<C>>,
  ): Promise<Doc<C> | null>;
  /**
   * The removed doc, or null when no doc in scope has `id`, or it fails
   * `options.if`.
   */
  remove(
    id: string,
    scope: RepoScope<C>,
    options?: WriteOptions<Doc<C>>,
  ): Promise<Doc<C> | null>;
}

/** Options of `Repo.insert`. */
export type InsertOptions = {
  /**
   * The new document's id, in place of a new UUID: for a row that shares
   * another's id, such as a projection of it.
   */
  readonly id?: string;
};

/** Options of `Repo.update` and `Repo.remove`. */
export type WriteOptions<D> = {
  /**
   * A condition the row must meet, checked in the same store call as the
   * write: a version, a state, a count. A row that fails it is left alone,
   * and the call returns null.
   */
  readonly if?: Where<D>;
};

/**
 * Runs `work` as one unit of store writes: a commit, or on a throw, nothing.
 * The store makes it as atomic as it can (`CollectionStore.transaction`),
 * and may run `work` again. `work` receives one object, whose every part
 * joins the transaction:
 *
 * - `repos`, bound to the transaction. They publish no events.
 * - `generated`, the overridden operations' bodies. Only the overrides
 *   factory's `transaction` has any.
 * - `events`, for the app's own events. These and the ones `generated` owes
 *   are held in the order the calls finish. With an outbox they are stored
 *   in the transaction. With a publisher they are published after the
 *   commit.
 *   `publish` throws once `work` has ended.
 *
 * A use case names what it needs: `Transaction<{ deals: Repo<typeof
 * Deals> }>`, the generated operations it calls as `G`, and the events it
 * publishes as `E`. The one `build()` gives fits it.
 */
export type Transaction<R, G = Record<never, never>, E = never> = <T>(
  work: (tx: {
    readonly repos: R;
    readonly generated: G;
    // A property, not a method, so its parameter is contravariant: a
    // transaction that refuses an event the use case names does not fit it.
    readonly events: { readonly publish: (event: E) => Promise<void> };
  }) => Promise<T>,
) => Promise<T>;

/**
 * The filter of a write. A bypass scope has no tenant, so it cannot write a
 * tenanted collection.
 */
function writable(
  collection: AnyCollection,
  scope: Scope | typeof unscoped,
): AnyWhere | undefined {
  const where = whereOf(collection.slug, scope);
  if (
    collection.tenant !== undefined &&
    scope !== unscoped &&
    scope.tenantId === undefined
  ) {
    throw LatticeError.FORBIDDEN();
  }
  return where;
}

/**
 * A new document: `data` with an `id`, `createdAt` and `updatedAt`. The id
 * is a new UUID unless server code gave one. A key set to undefined is left
 * out, as the store's insert does, so the document and its event have the
 * same top-level keys as the row.
 */
export function stamped<D extends object>(
  data: D,
  id: string = crypto.randomUUID(),
) {
  const now = new Date().toISOString();
  return withoutUndefined({ ...data, id, createdAt: now, updatedAt: now });
}

/** A given id, which must be a non-empty string, as a UUID is. */
function idOf(slug: string, id: string): string {
  if (typeof id !== 'string' || id === '') {
    throw new Error(
      `Lattice: an insert into "${slug}" was given the id ${JSON.stringify(id) ?? String(id)}; it must be a non-empty string`,
    );
  }
  return id;
}

/** A patch that also bumps `updatedAt`. */
export function touched<P extends Patch>(patch: P) {
  return { ...patch, updatedAt: new Date().toISOString() };
}

/** A store query with find's default sort and limit. */
export function findQuery(
  collection: AnyCollection,
  query: {
    readonly where?: AnyWhere | undefined;
    readonly sort?: readonly string[] | undefined;
    readonly limit?: number | undefined;
    readonly after?: string | undefined;
  },
): FindQuery {
  const { where, limit, after } = query;
  const sort = query.sort ?? defaultSort;
  const { shape } = collection.output;
  return {
    collection: collection.slug,
    sort,
    // The sort fields the schema lets a document lack.
    optional: sort
      .map((key) => keyOf(key).field)
      .filter((field) => {
        const schema = shape[field];
        return schema !== undefined && nullish(schema);
      }),
    limit: limit ?? defaultLimit,
    ...(where === undefined ? {} : { where }),
    ...(after === undefined ? {} : { after }),
  };
}

/**
 * The repo of `collection`. The store holds untyped documents (`StoredDoc`); a
 * repo trusts that each one has its collection's type, as the writes that
 * put it there did. The overload states that type; the implementation is
 * typed for any collection, so no value is cast.
 */
export function repo<C extends AnyCollection>(
  store: CollectionStore,
  collection: C,
): Repo<C>;
export function repo(
  store: CollectionStore,
  collection: AnyCollection,
): Omit<Repo<AnyCollection>, 'insert' | 'next'> & {
  // Any collection: a global one's insert and next take `unscoped` too.
  insert(
    data: z.input<AnyCollection['schema']>,
    scope: RepoScope<AnyCollection>,
    options?: InsertOptions,
  ): Promise<Doc<AnyCollection>>;
  next(field: string, scope: RepoScope<AnyCollection>): Promise<number>;
} {
  const { slug } = collection;
  // The tenant a new row or number belongs to: undefined on a global
  // collection. A row has no filter to meet yet, but a scope for another
  // collection is still refused.
  const stamp = (
    scope: RepoScope<AnyCollection>,
    method: 'insert' | 'next',
  ): string | undefined => {
    writable(collection, scope);
    if (collection.tenant === undefined) return undefined;
    if (scope === unscoped) {
      throw new Error(
        `Lattice: "${slug}" is tenanted, so ${method} needs a scope with a tenant, such as tenancy.scope()`,
      );
    }
    return scope.tenantId;
  };
  // A Where that code built is checked as an access answer is: an undefined
  // operand would drop its clause, so a guard would pass, or a find widen.
  const checked = (where: AnyWhere | undefined, source: string) => {
    if (where !== undefined) {
      checkCodeWhere(collection.output, where, `${source} on "${slug}"`);
    }
    return where;
  };
  // A store passes the limit to its database, so a bad one would fail there
  // in one store and return a wrong page in another.
  const counted = (limit: number | undefined, source: string) => {
    if (limit !== undefined && !(Number.isInteger(limit) && limit >= 1)) {
      throw new Error(
        `${source} on "${slug}": limit must be a positive integer, got ${limit}`,
      );
    }
    return limit;
  };
  // Each method is async, so a scope for another collection rejects, as a
  // store failure would, rather than throwing before a promise exists.
  return {
    async get(id, scope) {
      return store.get(slug, id, whereOf(slug, scope));
    },
    async getMany(ids, scope) {
      return store.getMany(slug, ids, whereOf(slug, scope));
    },
    async find(query, scope) {
      const where = both(
        checked(query.where, 'a repo find'),
        whereOf(slug, scope),
      );
      const limit = counted(query.limit, 'a repo find');
      return store.find(findQuery(collection, { ...query, where, limit }));
    },
    async count(where, scope) {
      return store.count(
        slug,
        both(checked(where, 'a repo count'), whereOf(slug, scope)),
      );
    },
    async countBy(query, scope) {
      const where = both(
        checked(query.where, 'a repo countBy'),
        whereOf(slug, scope),
      );
      return store.countBy({
        collection: slug,
        field: query.field,
        limit: counted(query.limit, 'a repo countBy') ?? maxGroups,
        ...(where === undefined ? {} : { where }),
      });
    },
    async insert(data, scope, options) {
      const tenantId = stamp(scope, 'insert');
      const { tenant } = collection;
      // The tenant comes from the scope, after the parse: the schema has none.
      const parsed = parse(collection.schema, data);
      const doc: StoredDoc = stamped(
        tenant === undefined ? parsed : { ...parsed, [tenant]: tenantId },
        options?.id === undefined ? undefined : idOf(slug, options.id),
      );
      await store.insert(slug, doc);
      return doc;
    },
    async next(field, scope) {
      const tenantId = stamp(scope, 'next');
      if (!collection.serverFields.includes(field)) {
        throw new Error(
          `Lattice: "${field}" is not in the serverFields of ${slug}, so it has no sequence`,
        );
      }
      return store.next(`${slug}.${field}`, tenantId);
    },
    async update(id, patch, scope, options) {
      const where = both(
        writable(collection, scope),
        checked(options?.if, 'a repo update’s if'),
      );
      const changes = touched(withoutTenant(collection, patch));
      return store.update(slug, id, changes, where);
    },
    async remove(id, scope, options) {
      const where = both(
        writable(collection, scope),
        checked(options?.if, 'a repo remove’s if'),
      );
      return store.remove(slug, id, where);
    },
  };
}
