import type { Migration } from '@latticecms/store-mongo';

/**
 * Deals written before `number` existed have none, though the schema
 * requires it, and the unique index allows one such deal in each
 * organization. Each organization's are numbered from its own counter, the
 * one deals.create uses, oldest first. A deal that has a number keeps it,
 * even when two runs overlap: each write checks again. So a run that stopped
 * part way goes on from there. A number taken and not written is a gap.
 */
export default {
  id: 3,
  name: 'number-deals',
  async up({ db, signal, logger }) {
    // Lattice's ids are strings.
    type Stored = { _id: string; organizationId: string; number?: number };
    const deals = db.collection<Stored>('deals');
    const counters = db.collection<{ _id: string; value: number }>(
      '_sequences',
    );
    const unset = { number: { $exists: false } };
    let numbered = 0;
    const unnumbered = deals
      .find(unset)
      .project<Stored>({ organizationId: 1 })
      .sort({ createdAt: 1, _id: 1 });
    for await (const { _id, organizationId } of unnumbered) {
      signal.throwIfAborted();
      // The store's own counter: its README documents the _id.
      const counter = await counters.findOneAndUpdate(
        { _id: JSON.stringify(['deals.number', organizationId]) },
        { $inc: { value: 1 } },
        { upsert: true, returnDocument: 'after' },
      );
      if (counter === null) throw new Error('no counter');
      const { modifiedCount } = await deals.updateOne(
        { _id, ...unset },
        { $set: { number: counter.value } },
      );
      numbered += modifiedCount;
    }
    logger.info('deals numbered', { numbered });
  },
} satisfies Migration;
