import { defineConfig } from 'vitest/config';

// The files that run the app's `ensure()` on MongoStore: most start a real
// server. Each creates every collection's indexes, and mongod builds only a
// few indexes at once, so runs that overlap wait on each other and on every
// other MongoDB test. They run after the rest, one file at a time.
const servers = [
  'src/infra/auth/dev-session.test.ts',
  'src/infra/migrations/migrations.test.ts',
  'src/infra/seed/demo.test.ts',
  'src/servers/http/server.test.ts',
  'src/servers/http/tracing.test.ts',
  'src/servers/worker/worker.test.ts',
  'src/web/admin.browser.test.ts',
  'src/web/app.browser.test.ts',
  'src/web/companies.browser.test.ts',
  'src/web/contacts.browser.test.ts',
  'src/web/deals.browser.test.ts',
  'src/web/board.browser.test.ts',
  'src/web/activities.browser.test.ts',
  'src/web/tasks.browser.test.ts',
  'src/web/home.browser.test.ts',
  'src/web/search.browser.test.ts',
  'src/web/journey.browser.test.ts',
];

export default defineConfig({
  test: {
    passWithNoTests: true,
    globalSetup: ['./src/test/mongo.ts'],
    // The first run downloads mongod before the replica set starts.
    hookTimeout: 120_000,
    projects: [
      {
        extends: true,
        test: { name: 'crm', include: ['src/**/*.test.ts'], exclude: servers },
      },
      {
        extends: true,
        test: {
          name: 'servers',
          include: servers,
          fileParallelism: false,
          sequence: { groupOrder: 1 },
        },
      },
    ],
  },
});
