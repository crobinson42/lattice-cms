import type { ClientSession } from 'mongodb';
import { OwnError } from './errors.js';

/**
 * The calls of one run of a transaction's `work`. The driver does not support
 * two at once in a transaction, so each waits for the one before it. Callers
 * need not know: an app can use `Promise.all`, and core reads each populated
 * collection at the same time.
 */
export class TransactionCalls {
  /** Settles when every call so far has. It never rejects. */
  #last: Promise<unknown> = Promise.resolve();
  #ended = false;

  constructor(readonly session: ClientSession) {}

  /** Runs `call` after every call before it, failed ones too. */
  async run<T>(call: () => Promise<T>): Promise<T> {
    this.check();
    const running = this.#last.then(call);
    this.#last = running.catch(() => undefined);
    return running;
  }

  /** Throws once `work` has ended. */
  check(): void {
    if (this.#ended) {
      throw new OwnError(
        'MongoStore: this transaction has ended. Await every call inside it.',
      );
    }
  }

  /**
   * Refuses new calls, and waits for the rest. The driver may run `work`
   * again on the same session, where a call still to run would join the new
   * run's transaction.
   */
  async end(): Promise<void> {
    this.#ended = true;
    await this.#last;
  }
}
