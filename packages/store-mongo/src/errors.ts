import { LatticeError } from '@latticecms/core';
import { Errors } from 'hexok';
import { BSON, MongoError, MongoServerError } from 'mongodb';

/**
 * A call at the wrong time in the store's lifecycle. The codes are
 * ioredis-lifecycle's, so an app matches every adapter's on `code`. Fix
 * the call order; do not retry. It is a fault, not a refusal: Lattice
 * treats only the catalogs an app lists in `family({ refusals })` as
 * refusals.
 */
export class MongoStoreError extends Errors('store-mongo', {
  NotStarted: {
    message: 'MongoStore: start() has not been called. Await start() first.',
  },
  Starting: {
    message: 'MongoStore: start() has not finished. Await start() first.',
  },
  Stopped: {
    message: 'MongoStore: stop() was called. Start it again to use it.',
  },
}) {}

/** An error this package wrote. Its message names keys, and no values. */
export class OwnError extends Error {}

/**
 * The driver's own error behind `error`, or `error` when there is none. Not a
 * static method: code that catches an error can reach those.
 */
export let originalOf: (error: unknown) => unknown;

/**
 * A call that failed in the driver, without the driver's message, `cause` or
 * `errorResponse`: each can quote a stored document or a query, and an error
 * reaches logs and spans. It is not a member of a hexok catalog: an app
 * matches a catalog's codes, and this error carries the driver's.
 */
export class MongoStoreCallError extends Error {
  static {
    // On the prototype, so the stack's first line has it too.
    MongoStoreCallError.prototype.name = 'MongoStoreCallError';
    // `in`, because `instanceof` is also true for an object made from one,
    // such as a proxy, which has no `#original`.
    originalOf = (error) =>
      typeof error === 'object' && error !== null && #original in error
        ? error.#original
        : error;
  }

  /** The name of the driver's error, such as `MongoServerError`. */
  readonly driverError: string;
  readonly code: number | undefined;
  readonly errorLabels: readonly string[];
  // Private to the language, so nothing that prints or copies an error's
  // properties finds it.
  readonly #original: unknown;

  constructor(call: string, original: unknown) {
    const driverError = nameOf(original);
    const code = codeOf(original);
    super(
      `MongoStore: ${call} failed with ${driverError}${code === undefined ? '' : ` (${explained(code)})`}. The driver's message is left out, because it can quote stored or queried values.`,
    );
    this.driverError = driverError;
    this.code = code;
    this.errorLabels =
      original instanceof MongoError ? original.errorLabels : [];
    this.#original = original;
  }
}

/**
 * The name of a driver or BSON error, whose classes set it. Any other error
 * can have a value in its name, such as one that a document's `toBSON` threw.
 */
function nameOf(error: unknown): string {
  if (error instanceof MongoError || error instanceof BSON.BSONError) {
    return error.name;
  }
  if (error instanceof TypeError) return 'TypeError';
  if (error instanceof RangeError) return 'RangeError';
  return error instanceof Error ? 'Error' : typeof error;
}

/**
 * The code, with what 171 means: the conformance suite has every store say
 * that a document has two array fields in one index.
 */
function explained(code: number): string {
  return code === 171 ? '171, cannot index parallel arrays' : String(code);
}

function codeOf(error: unknown): number | undefined {
  return error instanceof MongoError && typeof error.code === 'number'
    ? error.code
    : undefined;
}

/**
 * Runs `work`, and replaces any error but Lattice's own. BSON and Node
 * errors can quote a value too, so it does not look for the driver's.
 */
export async function withoutValues<T>(
  call: string,
  work: () => Promise<T>,
): Promise<T> {
  try {
    return await work();
  } catch (error) {
    if (
      LatticeError.is(error) ||
      error instanceof OwnError ||
      error instanceof MongoStoreCallError
    ) {
      throw error;
    }
    throw new MongoStoreCallError(call, error);
  }
}

/**
 * `createIndex` when an index with the same keys and identifying options
 * (unique, partial filter, sparse, collation) exists under another name, or
 * differs only in others, such as a TTL: IndexOptionsConflict (85).
 */
export function isIndexUnderOtherName(error: unknown): boolean {
  return error instanceof MongoServerError && error.code === 85;
}

/**
 * `createIndex` when an index that differs holds the requested name:
 * IndexKeySpecsConflict (86).
 */
export function isIndexNameTaken(error: unknown): boolean {
  return error instanceof MongoServerError && error.code === 86;
}

/** A duplicate key on a write: an id clash or a unique index. */
export function isDuplicateKey(error: unknown): error is MongoServerError {
  return error instanceof MongoServerError && error.code === 11000;
}

/**
 * Runs a write of the document `id`, turning a duplicate key into Lattice's
 * CONFLICT for that document. `id` is the document being written, which
 * the caller always knows. `fields` come from the error's `keyPattern`, the
 * clashing index's keys, with `_id` as `id`. The driver's message, which
 * quotes the values, is never read.
 */
export async function writing<T>(
  collection: string,
  id: string,
  write: () => Promise<T>,
): Promise<T> {
  try {
    return await write();
  } catch (error) {
    if (isDuplicateKey(error)) {
      const pattern: unknown = error.keyPattern;
      const fields = Object.keys(
        typeof pattern === 'object' && pattern !== null ? pattern : {},
      ).map((field) => (field === '_id' ? 'id' : field));
      throw LatticeError.CONFLICT({ collection, id, fields });
    }
    throw error;
  }
}
