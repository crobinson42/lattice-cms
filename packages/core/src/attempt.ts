import { Adapter } from 'hexok';
import { LatticeError } from './errors.js';
import {
  CollectionStore,
  type CountByQuery,
  type FindQuery,
  type Index,
  type Patch,
  type StoredDoc,
} from './store.js';
import type { AnyWhere } from './where.js';

/** What a write owes: its value, and the events to deliver with it. */
export type Owed<T> = {
  readonly value: T;
  readonly owed: readonly object[];
};

/**
 * One run of a transaction's `work`: the calls it makes, and the events it
 * owes, in the order the calls finish. The store may run `work` again, and
 * each run is a new attempt that owes nothing yet.
 */
export class Attempt {
  /** The transaction's store, for its repos: each call is tracked. */
  readonly store: CollectionStore;
  readonly #owed: object[] = [];
  readonly #running = new Set<Promise<unknown>>();
  /** The first error that leaves writes the attempt cannot account for. */
  #broken: { readonly error: unknown } | undefined;
  #ended = false;

  constructor(store: CollectionStore) {
    this.store = new WatchedStore({
      store,
      read: (call) => this.track(call),
      write: (call) => this.track(() => this.#known(call)),
    });
  }

  /** Runs one call of `work`'s, which must settle before `work` ends. */
  async track<T>(call: () => Promise<T>): Promise<T> {
    if (this.#ended) throw outlived();
    const running = call();
    this.#running.add(running);
    try {
      return await running;
    } finally {
      this.#running.delete(running);
    }
  }

  /** Holds one of the app's own events. */
  async publish(event: object): Promise<void> {
    // A publish that was not awaited: its event would be lost.
    if (this.#ended) {
      throw new Error(
        'Lattice: an event was published after its transaction ended. Await every call inside it.',
      );
    }
    this.#owed.push(event);
  }

  /**
   * Runs a generated call's write and holds the events it owes. One that
   * fails after it wrote owes events nobody has, so the attempt cannot
   * commit, even when `work` catches the error.
   */
  async write<T>(
    store: CollectionStore,
    work: (store: CollectionStore) => Promise<Owed<T>>,
  ): Promise<T> {
    let wrote = false;
    const watched = new WatchedStore({
      store,
      read: (call) => call(),
      write: async (call) => {
        const result = await this.#known(call);
        // An update or remove that matched no row gives null.
        if (result !== null) wrote = true;
        return result;
      },
    });
    try {
      const { value, owed } = await work(watched);
      this.#owed.push(...owed);
      return value;
    } catch (error) {
      if (wrote) this.#broken ??= { error };
      throw error;
    }
  }

  /**
   * Runs one store write. A refused one, such as a CONFLICT, wrote nothing.
   * After any other error, such as a lost answer, it may have, so the
   * attempt cannot commit.
   */
  async #known<T>(call: () => Promise<T>): Promise<T> {
    try {
      return await call();
    } catch (error) {
      if (!LatticeError.is(error)) this.#broken ??= { error };
      throw error;
    }
  }

  /** Runs `work`. Throws when what it wrote must not commit. */
  async run<T>(work: () => Promise<T>): Promise<Owed<T>> {
    try {
      const value = await work();
      // The error itself: a store may retry on it.
      if (this.#broken !== undefined) throw this.#broken.error;
      // A call that was not awaited: its write could commit without its
      // event, or the event without the write.
      if (this.#running.size > 0) throw outlived();
      return { value, owed: this.#owed };
    } finally {
      this.#ended = true;
      // Before the store commits, rolls back or runs `work` again: what is
      // left of a call would join the next attempt, or none.
      await Promise.allSettled(this.#running);
    }
  }
}

function outlived(): Error {
  return new Error(
    'Lattice: a call outlived its transaction. Await every call inside it.',
  );
}

/** Runs one store call. */
type Around = <T>(call: () => Promise<T>) => Promise<T>;

/** A transaction's store, with each call run by `read` or `write`. */
class WatchedStore extends Adapter(CollectionStore) {
  constructor(
    private readonly deps: {
      readonly store: CollectionStore;
      readonly read: Around;
      readonly write: Around;
    },
  ) {
    super();
  }

  ensure(collection: string, indexes: readonly Index[]) {
    const { store, write } = this.deps;
    return write(() => store.ensure(collection, indexes));
  }

  find(query: FindQuery) {
    const { store, read } = this.deps;
    return read(() => store.find(query));
  }

  count(collection: string, where?: AnyWhere) {
    const { store, read } = this.deps;
    return read(() => store.count(collection, where));
  }

  countBy(query: CountByQuery) {
    const { store, read } = this.deps;
    return read(() => store.countBy(query));
  }

  get(collection: string, id: string, where?: AnyWhere) {
    const { store, read } = this.deps;
    return read(() => store.get(collection, id, where));
  }

  getMany(collection: string, ids: readonly string[], where?: AnyWhere) {
    const { store, read } = this.deps;
    return read(() => store.getMany(collection, ids, where));
  }

  insert(collection: string, doc: StoredDoc) {
    const { store, write } = this.deps;
    return write(() => store.insert(collection, doc));
  }

  update(collection: string, id: string, patch: Patch, where?: AnyWhere) {
    const { store, write } = this.deps;
    return write(() => store.update(collection, id, patch, where));
  }

  remove(collection: string, id: string, where?: AnyWhere) {
    const { store, write } = this.deps;
    return write(() => store.remove(collection, id, where));
  }

  next(sequence: string, tenantId?: string) {
    const { store, write } = this.deps;
    return write(() => store.next(sequence, tenantId));
  }

  /** The store is a transaction's already, so `work` joins it. */
  transaction<T>(work: (store: CollectionStore) => Promise<T>): Promise<T> {
    return work(this);
  }
}
