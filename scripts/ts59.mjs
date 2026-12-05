// npm run type-check:ts59: type-checks what an app on TypeScript 5.9 sees.
// Both apps use 5.9, and core's README promises it beside 6. It checks the
// built declarations of core and store-mongo, with skipLibCheck off, and the
// crm's code against them. It needs them built: run type-check first.
//
// npx fetches 5.9 apart from the repository's TypeScript. As a devDependency
// alias, its `tsc` bin would replace TypeScript 6's in node_modules/.bin.
import { execFileSync } from 'node:child_process';

const configs = [
  'packages/core/tsconfig.dist.json',
  'packages/store-mongo/tsconfig.dist.json',
  'examples/crm/tsconfig.check.json',
  'examples/crm/tsconfig.web.json',
];
for (const config of configs) {
  execFileSync(
    'npx',
    ['--yes', '--package', 'typescript@5.9.3', 'tsc', '-p', config, '--noEmit'],
    { stdio: 'inherit' },
  );
  console.log(`TypeScript 5.9: ${config}`);
}
