import type { CreateInput, Doc, Repo, Transaction } from '@latticecms/core';
import { Deals } from '../../../domain/collections/deals.js';
import { type AppCtx, AppUseCase } from '../context.js';
import { refuseClosing } from './close-only.js';

/**
 * Replaces deals.create: the generated create, for a deal that is not
 * closed, with the organization's next number. One transaction, so a
 * create that fails gives its number back.
 */
export class CreateDeal extends AppUseCase('deals.create', {
  collection: Deals,
}) {
  constructor(
    private readonly deps: {
      transaction: Transaction<
        { deals: Repo<typeof Deals> },
        {
          deals: {
            create: (
              ctx: AppCtx,
              input: CreateInput<typeof Deals>,
              server: { number: number },
            ) => Promise<Doc<typeof Deals>>;
          };
        }
      >;
    },
  ) {
    super();
  }

  async execute(
    ctx: AppCtx,
    input: CreateInput<typeof Deals>,
  ): Promise<Doc<typeof Deals>> {
    refuseClosing(input);
    // A direct call's input is raw. Access and create get the same data.
    const data = Deals.clientInput.parse(input);
    const scope = await ctx.access.scope(Deals, 'create', data);
    return this.deps.transaction(async ({ repos: { deals }, generated }) => {
      const number = await deals.next('number', scope);
      return generated.deals.create(ctx, data, { number });
    });
  }
}
