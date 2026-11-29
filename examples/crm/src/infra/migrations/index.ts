import m0001 from './0001-backfill-deal-archived.js';
import m0002 from './0002-backfill-membership-name.js';
import m0003 from './0003-number-deals.js';

/** The app's data migrations, in id order. `migrate()` runs each once. */
export const migrations = [m0001, m0002, m0003];
