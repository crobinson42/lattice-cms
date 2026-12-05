// npm run declarations -w @latticecms/core: checks that an app with many
// collections emits its declarations without a hand-written type.
//
// It writes an app shaped like the larger products: 17 tenanted collections,
// each with a ref, 3 generated events and 2 of the app's own, one hexok
// EventCatalog over all 85, and the composed definition, its contract, the
// built app, its use cases and one populating read exported. tsc then emits
// declarations with skipLibCheck off.
//
// It fails on any tsc error, such as TS7056 (a type too long to write out),
// TS2883 or TS2742 (a type that cannot be named), or when app.d.ts is larger
// than its bound. Each export there should print as a named type
// (`Framework`, `Contract`, `Built`, `UseCases`), so app.d.ts grows with the
// entries map once per export, not with every procedure. It was 1,246 KB before
// those types were named, and 101 KB after. The catalog's events.d.ts is
// reported, not bounded: hexok's EventCatalog type repeats its events map.
// Each event prints by name (hexok's EventClass, core's CollectionEvent); a
// collection event's type arguments print the collection's shape, about 1 KB
// per event here. It was 466 KB on hexok 2.2, and 57 KB on 2.3.
//
// It needs core built (npm run build, or type-check, which builds first). It
// writes the app to .declarations/ beside this script's package, and removes
// it. One tsc run: about 3 s.
import { execFileSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const n = 17;
const appBound = 150_000;

const core = new URL('../', import.meta.url);
const dir = new URL('.declarations/', core);
const out = new URL('out/', dir);
const tsc = createRequire(import.meta.url).resolve('typescript/bin/tsc');

if (!existsSync(new URL('dist/index.d.ts', core))) {
  console.error('declarations: build core first (npm run build)');
  process.exit(1);
}

const names = Array.from({ length: n }, (_, i) => `C${i}`);

const collections = `import { collection, ref } from '@latticecms/core';
import { Event } from 'hexok';
import { z } from 'zod';
${names
  .map(
    (c, i) => `
export const ${c} = collection('c${i}', {
  schema: z.object({
    name: z.string().min(1),
    status: z.enum(['draft', 'open', 'closed']).default('draft'),
    amount: z.number().nonnegative().optional(),
    note: z.string().nullish(),
    tags: z.array(z.string()).default([]),
    meta: z.object({ source: z.string(), score: z.number().optional() }).optional(),${i === 0 ? '' : "\n    parentId: ref('c0').optional(),"}
    startsAt: z.iso.datetime().optional(),
  }),
  tenant: 'organizationId',
  indexes: [{ fields: { organizationId: 1, status: 1 } }],
});
export const ${c}Opened = Event('c${i}.opened', z.object({ id: z.string(), by: z.string() }));
export const ${c}Closed = Event('c${i}.closed', z.object({ id: z.string(), reason: z.string().optional() }));`,
  )
  .join('\n')}
`;

const events = `import { EventCatalog } from 'hexok';
import * as c from './collections.js';

export class AppEvents extends EventCatalog('app-events', {
${names
  .map(
    (name, i) => `  c${i}Created: c.${name}.events.created,
  c${i}Updated: c.${name}.events.updated,
  c${i}Deleted: c.${name}.events.deleted,
  c${i}Opened: c.${name}Opened,
  c${i}Closed: c.${name}Closed,`,
  )
  .join('\n')}
}) {}
`;

const app = `import { family, framework, MemoryStore, outbox, tenancy } from '@latticecms/core';
import { z } from 'zod';
import * as c from './collections.js';
import { AppEvents } from './events.js';

const actor = z.union([
  z.strictObject({ userId: z.string(), organizationId: z.string() }),
  z.strictObject({ userId: z.string(), support: z.literal(true) }),
]);
export const AppUseCase = family({
  actor,
  actorId: (a) => a.userId,
  tenantOf: {
    organizationId: (a) => ('support' in a ? tenancy.bypass : a.organizationId),
  },
});
const anyone = () => true;
const access = { read: anyone, create: anyone, update: anyone, delete: anyone };

export const app = framework({ family: AppUseCase })${names
  .map((name) => `\n  .collection(c.${name}, { access })`)
  .join('')};
export const contract = app.contract;
export const built = app.build({ store: new MemoryStore(), events: outbox(AppEvents) });
export const router = built.app;
export const useCases = built.useCases;
export const repos = built.repos;
export const findC1 = built.useCases.c1.find;
`;

mkdirSync(dir, { recursive: true });
writeFileSync(new URL('collections.ts', dir), collections);
writeFileSync(new URL('events.ts', dir), events);
writeFileSync(new URL('app.ts', dir), app);
writeFileSync(
  new URL('tsconfig.json', dir),
  JSON.stringify({
    extends: '../../../tsconfig.base.json',
    compilerOptions: {
      composite: false,
      incremental: false,
      declaration: true,
      emitDeclarationOnly: true,
      declarationMap: false,
      sourceMap: false,
      skipLibCheck: false,
      rootDir: '.',
      outDir: './out',
    },
    include: ['*.ts'],
  }),
);

// The emit's error, or the size of each file. Set inside the try, read after
// the finally has removed the app, so a failed run leaves nothing behind.
let failure;
let sizes = {};
try {
  execFileSync(
    process.execPath,
    [tsc, '-p', fileURLToPath(new URL('tsconfig.json', dir))],
    { encoding: 'utf8' },
  );
  sizes = Object.fromEntries(
    readdirSync(out).map((file) => [file, statSync(new URL(file, out)).size]),
  );
} catch (error) {
  failure = `${error.stdout ?? ''}${error.stderr ?? ''}` || String(error);
} finally {
  rmSync(dir, { recursive: true, force: true });
}
if (failure !== undefined) {
  console.error(
    `declarations: the app does not emit its declarations\n${failure}`,
  );
  process.exit(1);
}

for (const [file, size] of Object.entries(sizes)) {
  console.log(
    `${file.padEnd(18)} ${String(Math.round(size / 1000)).padStart(5)} KB`,
  );
}
const appSize = sizes['app.d.ts'];
if (appSize === undefined) {
  console.error('declarations: tsc wrote no app.d.ts');
  process.exit(1);
}
if (appSize > appBound) {
  console.error(
    `declarations: app.d.ts is over ${appBound / 1000} KB, so an export no longer prints as a named type; see the top of packages/core/scripts/declarations.mjs`,
  );
  process.exit(1);
}
