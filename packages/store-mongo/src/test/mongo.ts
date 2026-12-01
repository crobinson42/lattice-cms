import { randomUUID } from 'node:crypto';
import { type Document, MongoClient } from 'mongodb';
import { MongoMemoryServer } from 'mongodb-memory-server';
import type { TestProject } from 'vitest/node';

declare module 'vitest' {
  export interface ProvidedContext {
    /** The connection string of the test replica set. */
    mongoUrl: string;
    /** The connection string of a standalone server, which has no transactions. */
    standaloneUrl: string;
  }
}

let replSet: MongoMemoryServer | undefined;
let standalone: MongoMemoryServer | undefined;

/**
 * `start()`, again when the port it picked was taken. Each package's test
 * run picks a free port and mongod binds it a moment later, so runs that
 * start together, as turbo starts them, can pick the same one. On macOS the
 * check can also pass a port that another program has on 127.0.0.1.
 */
async function retried<T>(start: () => Promise<T>): Promise<T> {
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await start();
    } catch (error) {
      const taken =
        error instanceof Error && error.message.includes('already in use');
      if (!taken || attempt === 3) throw error;
    }
  }
}

/**
 * mongod replaces `/tmp/mongodb-<port>.sock` before it finds that another
 * program has the port. That would cut off the socket of a mongod there.
 */
const noSocket = '--nounixsocket';

/** Runs one admin command on its own client, and closes the client. */
async function run(url: string, command: Document): Promise<void> {
  const client = new MongoClient(url);
  try {
    await client.db('admin').command(command);
  } finally {
    await client.close();
  }
}

/**
 * Starts a single-node replica set, and gives its connection string. It does
 * not use MongoMemoryReplSet. When a start fails because another program has
 * the port, that class can connect to the port and send a forced shutdown,
 * which could stop someone else's mongod. `MongoMemoryServer` does that too
 * when its `replSet` option is set, so `--replSet` is an argument here. Then
 * `stop()` only signals processes it started.
 */
async function startReplicaSet() {
  // The port is ours only while our mongod runs. With a name of our own, a
  // mongod that gets it later refuses replSetInitiate, and clients that use
  // `url` don't select it.
  const name = `lattice-${randomUUID()}`;
  // This resolves once its own mongod listens.
  const server = await MongoMemoryServer.create({
    instance: { args: [noSocket, '--replSet', name] },
  });
  const url = `${server.getUri()}?replicaSet=${name}`;
  try {
    const { host } = new URL(url);
    await run(`${server.getUri()}?directConnection=true`, {
      replSetInitiate: { _id: name, members: [{ _id: 0, host }] },
    });
    // This waits until the node is primary.
    await run(url, { ping: 1 });
  } catch (error) {
    await server.stop();
    throw error;
  }
  return { server, url };
}

/**
 * Starts the run's servers, one after the other: a single-node replica set,
 * because transactions need one, and a standalone server for the cases that
 * run without them. Test files run in parallel workers, so a server each
 * file started itself could race another for a free port. The server version
 * is pinned in package.json (`config.mongodbMemoryServer.version`), and
 * MONGOMS_VERSION overrides it.
 */
export async function setup(project: TestProject): Promise<void> {
  const { server, url } = await retried(startReplicaSet);
  replSet = server;
  standalone = await retried(() =>
    MongoMemoryServer.create({ instance: { args: [noSocket] } }),
  );
  project.provide('mongoUrl', url);
  project.provide('standaloneUrl', standalone.getUri());
}

export async function teardown(): Promise<void> {
  await standalone?.stop();
  await replSet?.stop();
}
