import { LatticeError, type UpdateInput } from '@latticecms/core';
import type { Deals } from '../../../domain/collections/deals.js';

/**
 * A deal closes only through deals.close, which closes it once and
 * publishes DealClosed. So create and update refuse a won or lost stage
 * before they write. Typed from the deal's update input, which create's
 * input also fits, so a renamed stage breaks the build here.
 */
export function refuseClosing(
  input: Pick<UpdateInput<typeof Deals>, 'stage'>,
): void {
  if (input.stage === 'won' || input.stage === 'lost') {
    throw LatticeError.VALIDATION({
      issues: [{ path: ['stage'], message: 'Close a deal with deals.close' }],
    });
  }
}
