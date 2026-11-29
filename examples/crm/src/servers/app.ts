import type { CollectionStore, Outbox } from '@latticecms/core';
import type { DomainEventPublisher } from '../app/ports/events/domain-event-publisher.js';
import { LogActivity } from '../app/use-cases/activities/log-activity.js';
import { ArchiveDeal } from '../app/use-cases/deals/archive-deal.js';
import { CloseDeal } from '../app/use-cases/deals/close-deal.js';
import { CreateDeal } from '../app/use-cases/deals/create-deal.js';
import { UpdateDeal } from '../app/use-cases/deals/update-deal.js';
import type { DomainEvents } from '../domain/events/domain-events.js';
import { crm } from './rpc/contract.js';

export type AppPorts = {
  readonly store: CollectionStore;
  /** The outbox in the servers. A publisher in the scripts and most tests. */
  readonly events: DomainEventPublisher | Outbox<typeof DomainEvents>;
};

/** The implemented router, use cases and repos over these ports. */
export function createApp({ store, events }: AppPorts) {
  return crm.build({
    store,
    events,
    methods: ({ transaction }) => ({
      deals: { close: new CloseDeal({ transaction }) },
      activities: { log: new LogActivity({ transaction }) },
    }),
    overrides: ({ repos, generated, transaction }) => ({
      deals: {
        create: new CreateDeal({ transaction }),
        update: new UpdateDeal({ update: generated.deals.update }),
        delete: new ArchiveDeal({ deals: repos.deals }),
      },
    }),
  });
}

export type CrmApp = ReturnType<typeof createApp>;
