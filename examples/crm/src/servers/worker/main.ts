import { ConsoleLogger } from '@hexok/logger';
import { RedisQueue } from '@hexok/queue-redis';
import { OutboxRelay } from '@latticecms/store-mongo';
import { publishTo } from '../../infra/events/domain-event-queue.js';
import { mongoStore } from '../../infra/store.js';
import {
  ConfigWebhookEndpoints,
  configuredEndpoints,
} from '../../infra/webhooks/config-endpoints.js';
import { startWorker } from './worker.js';

const logger = new ConsoleLogger();
const redis = process.env.REDIS_URL;
if (redis === undefined) throw new Error('Set REDIS_URL');

const store = mongoStore(process.env);
// The queue the relay sends domain events to, and the handlers read.
const domainQueue = new RedisQueue({
  redis,
  keyPrefix: 'crm:domain:',
  logger: logger.child({ component: 'domain-queue' }),
});
// The webhook sender's own queue, as app-template keeps it.
const webhooksQueue = new RedisQueue({
  redis,
  keyPrefix: 'crm:webhooks:',
  delayedPrefix: 'crm:webhooks-delayed:',
  // Acknowledged entries count against maxLen until the age trim.
  retentionMs: 3_600_000,
  maxLen: 100_000,
  // The 15 s send deadline plus two 10 s hooks.
  stopTimeoutMs: 35_000,
  logger: logger.child({ component: 'webhooks-queue' }),
});
// Integration events, read by the company's other products: their prefix
// is shared, not the crm's own. Topics are `<contract>.<key>`, `crm.deals`.
const integrationQueue = new RedisQueue({
  redis,
  keyPrefix: 'integration:',
  logger: logger.child({ component: 'integration-queue' }),
});
// Plain http and private addresses only for a receiver on this machine.
const allowPrivate = process.env.WEBHOOKS_ALLOW_PRIVATE === '1';

await store.start();
await domainQueue.start();
await webhooksQueue.start();
await integrationQueue.start();
const worker = await startWorker({
  store,
  domainQueue,
  webhooksQueue,
  integrationQueue,
  endpoints: new ConfigWebhookEndpoints(
    configuredEndpoints(process.env.CRM_WEBHOOK_ENDPOINTS),
  ),
  logger,
  webhooks: { httpsOnly: !allowPrivate, allowPrivate },
});
// Last, so each handler is already reading when an event is published.
const relay = new OutboxRelay({
  store,
  publish: publishTo(domainQueue),
  logger: logger.child({ component: 'outbox' }),
});
await relay.start();

// Stop sending events, then taking them, let those in flight finish, then
// close the queues and the store.
async function shutdown(signal: string): Promise<void> {
  logger.info('worker stopping', { signal });
  await relay.stop();
  await worker.stop();
  await domainQueue.stop();
  await webhooksQueue.stop();
  await integrationQueue.stop();
  await store.stop();
}
process.once('SIGINT', () => void shutdown('SIGINT'));
process.once('SIGTERM', () => void shutdown('SIGTERM'));
