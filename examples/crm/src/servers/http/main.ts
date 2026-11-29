import { ConsoleLogger } from '@hexok/logger';
import { outbox } from '@latticecms/core';
import { DomainEvents } from '../../domain/events/domain-events.js';
import { redisSessions } from '../../infra/auth/sessions.js';
import { supportUserIds } from '../../infra/auth/support.js';
import { mongoStore } from '../../infra/store.js';
import { start } from './server.js';

const logger = new ConsoleLogger();
const store = mongoStore(process.env);
const redisUrl = process.env.REDIS_URL;
if (redisUrl === undefined) throw new Error('Set REDIS_URL');

// Sessions read their config now, so a missing secret fails at startup.
const { sessions, store: sessionStore } = redisSessions({
  env: process.env,
  redisUrl,
  logger,
});
await sessionStore.start();
const running = await start({
  store,
  // Stored with each write. The worker's relay sends them to its queue.
  events: outbox(DomainEvents),
  sessions,
  support: supportUserIds(process.env),
  logger,
  port: Number(process.env.PORT ?? 3000),
  // dist/servers/http/main.js serves dist/web, which `npm run build` makes.
  web: new URL('../../web/', import.meta.url),
});

// Stop taking requests, let those in flight finish, then close the stores.
async function shutdown(signal: string): Promise<void> {
  logger.info('http stopping', { signal });
  await running.stop();
  await sessionStore.stop();
}
process.once('SIGINT', () => void shutdown('SIGINT'));
process.once('SIGTERM', () => void shutdown('SIGTERM'));
