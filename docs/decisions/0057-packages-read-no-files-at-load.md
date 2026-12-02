---
status: accepted
strength: default
date: 2026-12-01
revisit: The version in a tracer stops being worth a generated file, or TypeScript can import a package's package.json without moving rootDir.
---

# 0057. Packages read no files at load; a generated constant holds the version

## Decision

- A published package reads no file of its own at load, such as its `package.json`.
- core and store-mongo name their version in their tracer, as [core's README](../../packages/core/README.md#tracing) promises. `src/version.ts` holds it as a constant. `scripts/versions.mjs` writes it from `package.json`, and `npm run version-packages` runs the script after `changeset version`.
- `npm run lint` and the release workflow's build job run `scripts/versions.mjs --check`, which fails when a `version.ts` does not match its `package.json`. CI runs no jobs on the Version Packages pull request, so the build job's check is the one before publishing.

## Why

Both tracers read `../package.json` with `createRequire(import.meta.url)` at load. When a bundler inlines the package, as Vite's SSR build does with a package it cannot resolve from the app's root, `import.meta.url` is the bundle's chunk. The read then throws and the package fails to load, or it reads whatever `package.json` sits one folder above the chunk. DutyHire's web app answered every request that reached Lattice with a 500.

## Rejected

- **Import `package.json` as JSON.** It lies outside the packages' `rootDir` (`src`), so TypeScript refuses it under `composite`. Moving `rootDir` changes the `dist` layout that the exports name.
- **Drop the version.** Core's README promises it, and [0039](0039-before-1-0-a-breaking-change-is-a-minor-release-with-a-migration.md) says a patch never breaks. Dropping it would make this fix a minor of core, store-mongo and cli.
- **Document that the packages must stay external.** Every app that bundles them would keep the crash.
- **Catch the failed read and go without a version.** The tracer's version would then depend on how the app was built.
- **Resolve `@latticecms/core/package.json` at run time.** Inside a bundle it finds the copy in `node_modules`, which may be another version, or none.
- **Generate `version.ts` at build time, outside git.** Type-checks, tests and editors would need a build step first.
