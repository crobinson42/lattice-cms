import {
  type AnyWhere,
  after,
  type CountByQuery,
  cursorValues,
  encodeCursor,
  type FindQuery,
  type Groups,
  type Index,
  type Order,
  orderOf,
  type Page,
  type Patch,
  type StoredDoc,
  stored,
} from '@latticecms/core/store';
import type {
  ClientSession,
  Collection,
  CreateIndexesOptions,
  Db,
  Document,
} from 'mongodb';
import {
  isIndexNameTaken,
  isIndexUnderOtherName,
  OwnError,
  withoutValues,
  writing,
} from './errors.js';
import { and, mongoField, toFilter, toSort } from './filter.js';
import type { MongoDoc, MongoDocument } from './mapper.js';
import { traced } from './tracing.js';
import type { TransactionCalls } from './transaction-calls.js';

/**
 * Every BSON type but null, array and the deprecated ones, such as
 * undefined, for `Index.present`. A partial filter cannot say `$ne: null`,
 * and `$exists` keeps null. On an array field, `$type` matches by element,
 * so `[]` and `[null]` are left out, as is an array of arrays.
 */
const valueTypes = [
  'double',
  'string',
  'object',
  'binData',
  'objectId',
  'bool',
  'date',
  'regex',
  'javascript',
  'int',
  'timestamp',
  'long',
  'decimal',
  'minKey',
  'maxKey',
];

/** The Mongo collection `next` keeps its counters in. */
const sequences = '_sequences';

/** A counter: the last number `next` gave. */
type Counter = { readonly _id: string; readonly value: number };

/**
 * A counter's `_id`, such as `["tickets.number","org_1"]`. JSON, so no two
 * pairs share one, and a migration can write it. The README documents it.
 */
function counterId(sequence: string, tenantId: string | undefined): string {
  return JSON.stringify(
    tenantId === undefined ? [sequence] : [sequence, tenantId],
  );
}

/**
 * The port's operations on one database, optionally inside a transaction. The
 * store runs them without one, and a transaction's view of the store with
 * its session, so both share every query.
 */
export class MongoOperations {
  readonly #session: { readonly session?: ClientSession };

  constructor(
    private readonly db: Db,
    private readonly docs: MongoDoc,
    private readonly calls?: TransactionCalls,
  ) {
    this.#session = calls === undefined ? {} : { session: calls.session };
  }

  #collection(name: string): Collection<MongoDocument> {
    return this.db.collection<MongoDocument>(name);
  }

  #toDoc(doc: MongoDocument): StoredDoc {
    return this.docs.fromModel(doc);
  }

  /**
   * `work` as one span, named by the Mongo command it runs. Its errors carry
   * no values.
   */
  #traced<T>(
    operation: string,
    collection: string,
    work: () => Promise<T>,
  ): Promise<T> {
    return traced(this.db.databaseName, operation, collection, () =>
      withoutValues(`${operation} ${collection}`, work),
    );
  }

  /**
   * One call that takes the session. It is traced, unless its transaction has
   * ended.
   *
   * `prepare` runs now and returns what to send. In a transaction, the rest
   * waits its turn, when the caller may have changed its arguments, so it
   * must not read their objects or arrays. `in` and `nin` lists are copied.
   * Other nested values are not: the driver reads them when it sends them,
   * and only the driver knows how.
   *
   * There is no `await` before `run`, so the call has its place before `work`
   * can end. A call must not make another one, which would wait for it.
   */
  #call<T>(
    operation: string,
    collection: string,
    prepare: () => () => Promise<T>,
  ): Promise<T> {
    let send: () => Promise<T>;
    try {
      send = prepare();
    } catch (error) {
      // Thrown in its turn, for the same span and error as any failed call.
      send = async () => {
        throw error;
      };
    }
    const call = () => this.#traced(operation, collection, send);
    return this.calls === undefined ? call() : this.calls.run(call);
  }

  async ensure(collection: string, indexes: readonly Index[]): Promise<void> {
    return this.#traced('createIndexes', collection, async () => {
      const target = this.#collection(collection);
      // createIndex is a no-op for an index that exists, and rejects the same
      // index under another name or with other options Lattice does not
      // declare, such as a TTL (85), an index that differs under the
      // default name (86), or a unique one over duplicates (11000). Changing
      // an index is a migration, so ensure never drops one. An index is never
      // built inside a transaction, so it takes no session. It does not wait
      // its turn: a new index waits for a transaction that used the
      // collection, which would then wait for this call.
      for (const index of indexes) {
        const keys = Object.fromEntries(
          Object.entries(index.fields).map(([field, direction]) => [
            mongoField(field),
            direction,
          ]),
        );
        const fields = Object.keys(index.fields).join(', ');
        // The driver's message said which index failed, so this does.
        await withoutValues(
          `createIndexes ${collection} (${fields})`,
          async () => {
            try {
              await target.createIndex(keys, options(index));
            } catch (error) {
              if (isIndexUnderOtherName(error)) return;
              if (!isIndexNameTaken(error)) throw error;
              // The name MongoDB gives the keys, which the existing index holds.
              const name = Object.entries(keys)
                .map(([field, direction]) => `${field}_${direction}`)
                .join('_');
              throw new OwnError(
                `MongoStore: "${collection}" has an index "${name}" that differs from the declared one on ${fields}. Changing an index is a migration: drop it in one, since migrations run before ensure().`,
              );
            }
          },
        );
      }
    });
  }

  async find(query: FindQuery): Promise<Page> {
    const { collection } = query;
    return this.#call('find', collection, () => {
      const { limit } = query;
      const order = orderOf(query.sort, query.optional);
      // The keyset is a Where, so it is filtered like any other.
      const filter = and(
        toFilter(query.where),
        query.after === undefined
          ? undefined
          : toFilter(after(order, query.after)),
      );
      const pastValues =
        query.after !== undefined &&
        cursorValues(order, query.after)[0] === null;
      return async () => {
        // One more than the page tells whether another page follows.
        const window = await this.#sorted(
          collection,
          filter,
          order,
          limit + 1,
          pastValues,
        );
        const docs = window.slice(0, limit).map((doc) => this.#toDoc(doc));
        const last = docs.at(-1);
        return {
          docs,
          next:
            window.length > limit && last !== undefined
              ? encodeCursor(order, last)
              : null,
        };
      };
    });
  }

  /**
   * The first `limit` documents matching `filter`, in `order`, with a
   * missing value after every value (0037). Mongo already sorts a missing or
   * null value last on a descending key, so only an ascending key that may
   * be missing needs more than a plain sort:
   *
   * - None: a plain sort, which an index on the sort keys serves.
   * - The first key, and only it: two queries. Rows with a value, in a
   *   plain sort, which an index on the field serves; then, only when that
   *   page is not full, rows without one, ordered by the other keys.
   * - Any other: a computed "has no value" key in an aggregate. Its sort
   *   cannot use an index, so it sorts the matching rows in memory; it is
   *   the one order the other two cannot give.
   */
  async #sorted(
    collection: string,
    filter: Document,
    order: Order,
    limit: number,
    /** Whether the cursor's row had no value for the first key. */
    pastValues: boolean,
  ): Promise<MongoDocument[]> {
    const target = this.#collection(collection);
    const plain = (where: Document, keys: Order) =>
      target
        .find(where, this.#session)
        .sort(toSort(keys))
        .limit(limit)
        .toArray();
    const lagging = order.flatMap((key, index) =>
      key.optional && key.direction === 1
        ? [{ index, field: mongoField(key.field) }]
        : [],
    );
    const [first, ...rest] = order;
    if (lagging.length === 0 || first === undefined) {
      return plain(filter, order);
    }
    if (lagging.length === 1 && lagging[0]?.index === 0) {
      // Past the last row with a value, the first query can find nothing,
      // and would still walk every value in the index on each page.
      const valued = pastValues
        ? []
        : await plain(
            and(filter, toFilter({ [first.field]: { exists: true } })),
            order,
          );
      if (valued.length === limit) return valued;
      const missing = await target
        .find(
          and(filter, toFilter({ [first.field]: { exists: false } })),
          this.#session,
        )
        .sort(toSort(rest))
        .limit(limit - valued.length)
        .toArray();
      return [...valued, ...missing];
    }
    const flag = (index: number) => `__lattice_missing_${index}`;
    return target
      .aggregate<MongoDocument>(
        [
          { $match: filter },
          {
            $addFields: Object.fromEntries(
              lagging.map(({ index, field }) => [
                flag(index),
                {
                  $cond: [
                    { $eq: [{ $ifNull: [`$${field}`, null] }, null] },
                    1,
                    0,
                  ],
                },
              ]),
            ),
          },
          {
            $sort: Object.fromEntries(
              order.flatMap((key, index) => [
                ...(lagging.some((lag) => lag.index === index)
                  ? [[flag(index), 1]]
                  : []),
                [mongoField(key.field), key.direction],
              ]),
            ),
          },
          { $limit: limit },
          {
            $project: Object.fromEntries(
              lagging.map(({ index }) => [flag(index), 0]),
            ),
          },
        ],
        this.#session,
      )
      .toArray();
  }

  async count(collection: string, where?: AnyWhere): Promise<number> {
    return this.#call('aggregate', collection, () => {
      const filter = toFilter(where);
      return () =>
        this.#collection(collection).countDocuments(filter, this.#session);
    });
  }

  async countBy(query: CountByQuery): Promise<Groups> {
    const { collection, field, where, limit } = query;
    return this.#call('aggregate', collection, () => {
      const filter = toFilter(where);
      return async () => {
        const groups = await this.#collection(collection)
          .aggregate<{ _id: Groups['groups'][number]['key']; count: number }>(
            [
              { $match: filter },
              // The keys a document counts under: each distinct element of an
              // array, or the value. Missing, null and [] count under null.
              {
                $project: {
                  _id: 0,
                  keys: {
                    $let: {
                      vars: { value: `$${mongoField(field)}` },
                      in: {
                        $cond: [
                          { $isArray: '$$value' },
                          {
                            $cond: [
                              { $eq: [{ $size: '$$value' }, 0] },
                              [null],
                              { $setUnion: ['$$value', []] },
                            ],
                          },
                          [{ $ifNull: ['$$value', null] }],
                        ],
                      },
                    },
                  },
                },
              },
              { $unwind: '$keys' },
              { $group: { _id: '$keys', count: { $sum: 1 } } },
              { $sort: { count: -1, _id: 1 } },
              // One past the limit says whether there are more.
              { $limit: limit + 1 },
            ],
            this.#session,
          )
          .toArray();
        return {
          groups: groups
            .slice(0, limit)
            .map(({ _id, count }) => ({ key: _id, count })),
          more: groups.length > limit,
        };
      };
    });
  }

  async get(
    collection: string,
    id: string,
    where?: AnyWhere,
  ): Promise<StoredDoc | null> {
    return this.#call('find', collection, () => {
      const filter = byId(id, where);
      return async () => {
        const doc = await this.#collection(collection).findOne(
          filter,
          this.#session,
        );
        return doc === null ? null : this.#toDoc(doc);
      };
    });
  }

  async getMany(
    collection: string,
    ids: readonly string[],
    where?: AnyWhere,
  ): Promise<StoredDoc[]> {
    return this.#call('find', collection, () => {
      const wanted = [...ids];
      const filter = and({ _id: { $in: wanted } }, toFilter(where));
      return async () => {
        const found = await this.#collection(collection)
          .find(filter, this.#session)
          .toArray();
        const byKey = new Map(found.map((doc) => [doc._id, doc]));
        return wanted.flatMap((id) => {
          const doc = byKey.get(id);
          return doc === undefined ? [] : [this.#toDoc(doc)];
        });
      };
    });
  }

  async insert(collection: string, doc: StoredDoc): Promise<void> {
    return this.#call('insert', collection, () => {
      const target = this.#collection(collection);
      const model = this.docs.toModel(doc);
      return async () => {
        await writing(collection, model._id, () =>
          target.insertOne(model, this.#session),
        );
      };
    });
  }

  async update(
    collection: string,
    id: string,
    patch: Patch,
    where?: AnyWhere,
  ): Promise<StoredDoc | null> {
    return this.#call('findAndModify', collection, () => {
      const target = this.#collection(collection);
      const filter = byId(id, where);
      const changes = updateOf(patch);
      return async () => {
        if (changes === undefined) {
          const doc = await target.findOne(filter, this.#session);
          return doc === null ? null : this.#toDoc(doc);
        }
        const doc = await writing(collection, id, () =>
          target.findOneAndUpdate(filter, changes, {
            returnDocument: 'after',
            ...this.#session,
          }),
        );
        return doc === null ? null : this.#toDoc(doc);
      };
    });
  }

  async next(sequence: string, tenantId?: string): Promise<number> {
    return this.#call('findAndModify', sequences, () => async () => {
      const counter = await this.db
        .collection<Counter>(sequences)
        .findOneAndUpdate(
          { _id: counterId(sequence, tenantId) },
          { $inc: { value: 1 } },
          { upsert: true, returnDocument: 'after', ...this.#session },
        );
      if (counter === null) {
        throw new OwnError(`MongoStore: no counter for "${sequence}"`);
      }
      return counter.value;
    });
  }

  async remove(
    collection: string,
    id: string,
    where?: AnyWhere,
  ): Promise<StoredDoc | null> {
    return this.#call('findAndModify', collection, () => {
      const filter = byId(id, where);
      return async () => {
        const doc = await this.#collection(collection).findOneAndDelete(
          filter,
          this.#session,
        );
        return doc === null ? null : this.#toDoc(doc);
      };
    });
  }
}

/** The document `id`, if it is inside `where`. */
function byId(id: string, where: AnyWhere | undefined): Document {
  return and({ _id: id }, toFilter(where));
}

/**
 * A patch as a Mongo update: `$set` for each value, as `stored` gives it, and
 * `$unset` for each key set to undefined. `id` is never written, even when a JavaScript caller
 * passes one. Undefined when the patch changes nothing.
 */
function updateOf(patch: Patch): Document | undefined {
  const set: Record<string, unknown> = {};
  const unset: Record<string, ''> = {};
  for (const [field, value] of Object.entries(patch)) {
    if (field === 'id') continue;
    if (value === undefined) unset[field] = '';
    else set[field] = stored(value);
  }
  const update: Document = {};
  if (Object.keys(set).length > 0) update.$set = set;
  if (Object.keys(unset).length > 0) update.$unset = unset;
  return Object.keys(update).length === 0 ? undefined : update;
}

/** `createIndex`'s options for an index: unique, and `present` as a partial filter. */
function options(index: Index): CreateIndexesOptions {
  return {
    ...(index.unique === true ? { unique: true } : {}),
    ...(index.present === undefined
      ? {}
      : {
          partialFilterExpression: Object.fromEntries(
            index.present.map((field) => [
              mongoField(field),
              { $type: valueTypes },
            ]),
          ),
        }),
  };
}
