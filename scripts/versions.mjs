// Writes src/version.ts in each package that names its version in a tracer,
// from the package's package.json. Reading package.json at load throws once a
// bundler inlines the package (0057).
// `node scripts/versions.mjs` writes the files; `npm run version-packages`
// runs it after changesets versions the packages. `--check` fails when one is stale.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const packages = join(import.meta.dirname, '..', 'packages');
const check = process.argv.includes('--check');
const stale = [];

for (const name of ['core', 'store-mongo']) {
  const { version } = JSON.parse(
    readFileSync(join(packages, name, 'package.json'), 'utf8'),
  );
  const path = join(packages, name, 'src', 'version.ts');
  const text = `// Written by scripts/versions.mjs from package.json. Do not edit.\nexport const version = '${version}';\n`;
  if (existsSync(path) && readFileSync(path, 'utf8') === text) continue;
  if (check) stale.push(`packages/${name}/src/version.ts`);
  else writeFileSync(path, text);
}

if (stale.length > 0) {
  console.error(
    `Stale: ${stale.join(', ')}. Run \`node scripts/versions.mjs\`.`,
  );
  process.exit(1);
}
