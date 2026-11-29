import { configDefaults, defineConfig } from 'vitest/config';

/**
 * These tests measure a lease to within a few hundred milliseconds. The test
 * files share a server, and another file's index builds and locks can hold a
 * write up for longer than that. So they run after the others, on their own.
 */
const timed = ['src/lease.test.ts'];

export default defineConfig({
  test: {
    globalSetup: ['./src/test/mongo.ts'],
    // The first run downloads mongod before the replica set starts.
    hookTimeout: 120_000,
    projects: [
      {
        extends: true,
        test: {
          name: 'store-mongo',
          include: ['src/**/*.test.ts'],
          exclude: [...configDefaults.exclude, ...timed],
          sequence: { groupOrder: 0 },
        },
      },
      {
        extends: true,
        test: {
          name: 'timed',
          include: timed,
          sequence: { groupOrder: 1 },
        },
      },
    ],
  },
});
