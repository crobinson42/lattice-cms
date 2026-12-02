import type { Logger } from '@hexok/logger';
import type { ClientSession, Collection, Db } from 'mongodb';
import { type Lock, leaseLock } from './lease.js';
import { MigrationError } from './migration-error.js';
import { connectionOf, type MongoStore } from './mongo-store.js';

/** What a migration's `up` receives. */
export type MigrationContext = {
  /** The store's database, raw: a migration reads documents in their old shape. */
  readonly db: Db;
  /** The transaction's session, when the migration sets `transaction: true`. */
  readonly session?: ClientSession;
  /** Aborts when the migrations lock is lost. Pass it to long loops. */
  readonly signal: AbortSignal;
  /** A child of the runner's logger, with the migration's id and name. */
  readonly logger: Logger;
};

/**
 * One data migration. Forward only. `up` must be safe to run again after it
 * failed partway: the next run retries it.
 */
export type Migration = {
  /** 1, 2, 3 … in list order. */
  readonly id: number;
  readonly name: string;
  /** Runs `up` and its record in one transaction. Needs a replica set. */
  readonly transaction?: boolean;
  up(context: MigrationContext): Promise<void>;
};

export type MigrateOptions = {
  readonly logger: Logger;
  readonly lock?: {
    /** A lease's lifetime without renewal. Default 60 000. */
    readonly ttlMs?: number;
    /** How long to wait for another process's lease. Default 600 000. */
    readonly waitMs?: number;
  };
};

export type Ran = {
  readonly id: number;
  readonly name: string;
  readonly durationMs: number;
};

/** What `_migrations` keeps for each migration that ran. */
type MigrationRecord = {
  _id: number;
  name: string;
  ranAt: Date;
  durationMs: number;
};

/** The list's own checks: ids 1, 2, 3 … in order, none twice. */
function checkList(migrations: readonly Migration[]): void {
  const seen = new Set<number>();
  for (const { id } of migrations) {
    if (seen.has(id)) throw MigrationError.Duplicate({ id });
    seen.add(id);
  }
  migrations.forEach(({ id }, index) => {
    if (id !== index + 1) {
      throw MigrationError.Gap({ expected: index + 1, found: id });
    }
  });
}

/** The recorded migrations against the list: none missing, none renamed. */
function checkRecords(
  migrations: readonly Migration[],
  records: readonly MigrationRecord[],
): void {
  for (const record of records) {
    const listed = migrations[record._id - 1];
    if (listed === undefined) {
      throw MigrationError.Unknown({ id: record._id, name: record.name });
    }
    if (listed.name !== record.name) {
      throw MigrationError.Renamed({
        id: record._id,
        recorded: record.name,
        listed: listed.name,
      });
    }
  }
}

/**
 * `_migrations`, read on the primary with a majority, whatever the app's
 * client does: a record read from a secondary can be missing, and one a
 * failover undoes is missing from then on. Either way its migration would
 * count as pending.
 */
function recordsOf(db: Db): Collection<MigrationRecord> {
  return db.collection<MigrationRecord>('_migrations', {
    readConcern: { level: 'majority' },
    readPreference: 'primary',
    writeConcern: { w: 'majority' },
  });
}

/**
 * The listed migrations with no record, in id order, after the records'
 * checks. By id, not by count, so a missing record cannot hide a migration.
 */
async function unrecorded(
  migrations: readonly Migration[],
  records: Collection<MigrationRecord>,
): Promise<Migration[]> {
  const recorded = await records.find().sort({ _id: 1 }).toArray();
  checkRecords(migrations, recorded);
  const ran = new Set(recorded.map(({ _id }) => _id));
  return migrations.filter(({ id }) => !ran.has(id));
}

/**
 * The listed migrations that have not run, in id order. It runs `migrate`'s
 * checks of the list and of the records, takes no lock and writes nothing,
 * so a process that leaves migrating to a deploy step can refuse to start
 * while one is pending. The store must be started. A migration another
 * process is running still counts as pending until its record is written.
 */
export async function pendingMigrations(
  store: MongoStore,
  migrations: readonly Migration[],
): Promise<readonly { readonly id: number; readonly name: string }[]> {
  const { db } = connectionOf(store);
  checkList(migrations);
  const pending = await unrecorded(migrations, recordsOf(db));
  return pending.map(({ id, name }) => ({ id, name }));
}

/** Whether the deployment runs transactions: a replica set or a mongos. */
async function hasTransactions(db: Db): Promise<boolean> {
  const hello = await db.admin().command({ hello: 1 });
  return typeof hello.setName === 'string' || hello.msg === 'isdbgrid';
}

/**
 * Runs each pending migration once, in id order, under a lease lock in the
 * store's database (0027). The store must be started. A second process
 * waits for the lock, then finds nothing left to run. A migration that
 * throws is not recorded: the error passes through, and the next run
 * retries it.
 */
export async function migrate(
  store: MongoStore,
  migrations: readonly Migration[],
  options: MigrateOptions,
): Promise<{ readonly ran: readonly Ran[] }> {
  const { client, db } = connectionOf(store);
  const { logger } = options;
  checkList(migrations);
  const waitMs = options.lock?.waitMs ?? 600_000;
  const lock: Lock = leaseLock(db, {
    collection: '_migrations_lock',
    id: 'migrations',
    ttlMs: options.lock?.ttlMs ?? 60_000,
    deadline: { waitMs, error: () => MigrationError.LockTimeout({ waitMs }) },
    lost: () => MigrationError.LockLost(),
    onWait: (heldSince) =>
      logger.info('migrations waiting for lock', {
        ...(heldSince === undefined
          ? {}
          : { heldSince: heldSince.toISOString() }),
      }),
  });
  const records = recordsOf(db);

  return lock.run(async ({ signal, held }) => {
    const pending = await unrecorded(migrations, records);
    const transactional = pending.find((migration) => migration.transaction);
    if (transactional !== undefined && !(await hasTransactions(db))) {
      throw MigrationError.NoTransactions({ id: transactional.id });
    }
    if (pending.length === 0) {
      logger.info('migrations up to date', { last: migrations.length });
      return { ran: [] };
    }

    const ran: Ran[] = [];
    for (const migration of pending) {
      if (!held()) throw MigrationError.LockLost();
      const { id, name } = migration;
      const context = { db, signal, logger: logger.child({ id, name }) };
      const started = performance.now();
      const record = (durationMs: number): MigrationRecord => ({
        _id: id,
        name,
        ranAt: new Date(),
        durationMs,
      });
      try {
        if (migration.transaction === true) {
          await client.withSession((session) =>
            session.withTransaction(
              async () => {
                // The driver may run this again, after the lock was lost.
                if (!held()) throw MigrationError.LockLost();
                await migration.up({ ...context, session });
                if (!held()) throw MigrationError.LockLost();
                await records.insertOne(record(since(started)), { session });
              },
              // MongoDB refuses a transaction's reads on a secondary.
              { readPreference: 'primary', writeConcern: { w: 'majority' } },
            ),
          );
        } else {
          await migration.up(context);
          // The lock was lost while it ran: another process may run it
          // too, so it is not recorded here. up is safe to re-run.
          if (!held()) throw MigrationError.LockLost();
          await records.insertOne(record(since(started)));
        }
      } catch (error) {
        const fields = {
          id,
          name,
          durationMs: since(started),
          outcome: 'failed',
        };
        if (error instanceof Error) logger.error(error, fields);
        else logger.error('migration', { ...fields, thrown: String(error) });
        throw error;
      }
      const durationMs = since(started);
      logger.info('migration', { id, name, durationMs, outcome: 'ok' });
      ran.push({ id, name, durationMs });
    }
    return { ran };
  });
}

function since(started: number): number {
  return Math.round(performance.now() - started);
}
