# @latticecms/cli

## 0.9.0

### Minor Changes

- [#29](https://github.com/crobinson42/lattice-cms/pull/29) [`83b08dc`](https://github.com/crobinson42/lattice-cms/commit/83b08dc295ac5bea5df25ce9d479805518ab20d2) Thanks [@crobinson42](https://github.com/crobinson42)! - **Breaking** for a hand-written `CollectionStore` adapter or a hand-written `Repo`: each needs `next`. An adapter adds `next(sequence, tenantId?)`, which adds one to the counter of that pair and returns it, 1 the first time. The conformance suite has its cases. A fake `Repo` adds `next(field, scope)`.

  `collection(slug, { serverFields: ['number'] })` names fields only the server writes. They are not in create or update input, and one a client sends is dropped. Clients still read, filter and sort by them, and repos still write them. A schema default, an override of create, `beforeChange` or a repo write sets one. An override gives values as the generated create's third argument: `generated.tickets.create(ctx, input, { number })`. Do not spread them into `input`, which can be the caller's raw object. `.collection()` throws when it exposes create and nothing could set a required server field. On a collection with server fields, create checks the whole document after `beforeChange`, and a missing or invalid server field is a plain `Error`. `C.clientInput` is create's input. An override that asks for create's scope parses `input` with it once, and gives that data to `ctx.access.scope(C, 'create', data)` and to the generated create.

  `repos.tickets.next('number', scope)` counts up a server field's numbers: 1, 2 and so on, for each tenant. Calls at the same time get different numbers, and in a transaction a rollback gives the number back. Every insert must take its number from `next`, seeds and tests included. Keep a unique index on the tenant field and the number. The core README has the recipe, "Numbering documents". It replaces the one that read the highest number and tried again on `CONFLICT`.

  When you list a field that clients send today, their types lose it and the server drops it, so change those clients first. Before you add a required server field, add a migration that fills it on stored documents. `@latticecms/store-mongo` keeps the counters in `_sequences`. When documents already have numbers, start the counters with a migration, with no writes to the app while it runs. Its README shows one.

  `@latticecms/cli` changes only its peer ranges.

### Patch Changes

- Updated dependencies [[`83b08dc`](https://github.com/crobinson42/lattice-cms/commit/83b08dc295ac5bea5df25ce9d479805518ab20d2)]:
  - @latticecms/core@0.12.0
  - @latticecms/store-mongo@0.12.0

## 0.8.0

### Minor Changes

- [#27](https://github.com/crobinson42/lattice-cms/pull/27) [`3c9224b`](https://github.com/crobinson42/lattice-cms/commit/3c9224b2311af298f682c0b173cc97ae95e5f278) Thanks [@crobinson42](https://github.com/crobinson42)! - `.collection(C, { operations: ['find', 'get'] })` exposes only the generated operations it lists. One left out is not in the contract, `useCases`, the catalog, OpenAPI, MCP or the admin, and over HTTP it is the same `404` as an unknown procedure. `[]` exposes only the methods, and a collection with no methods either has no slice. A relation's `list` is exposed with `get`, and its `set` with `update`. `access` takes only the listed writes, the methods, and always `read`. Overriding an operation that is left out is a compile error and a throw. Repos, scopes, refs, population, `onDelete`, events and methods do not change. Leave `operations` out to expose all seven, as before.

  Leaving an operation out removes its types, such as `Contract['notes']['get']`, and turns its `FORBIDDEN` into a `404`. Before you leave one out, change any client that calls it or uses its types. The core README says what to use instead, and how to test access without `find`. `Action`, the name of a generated operation, is exported, so that an app's declarations can name it.

  `@latticecms/store-mongo` and `@latticecms/cli` change only their `@latticecms/core` peer range.

### Patch Changes

- Updated dependencies [[`3c9224b`](https://github.com/crobinson42/lattice-cms/commit/3c9224b2311af298f682c0b173cc97ae95e5f278)]:
  - @latticecms/core@0.11.0
  - @latticecms/store-mongo@0.11.0

## 0.7.1

### Patch Changes

- [#25](https://github.com/crobinson42/lattice-cms/pull/25) [`fc30962`](https://github.com/crobinson42/lattice-cms/commit/fc30962409b68597fac8007597c9d9b3ac5fd274) Thanks [@crobinson42](https://github.com/crobinson42)! - The npm package includes `CHANGELOG.md`, so a release's migration steps come with it.
- Updated dependencies [[`15dd4fa`](https://github.com/crobinson42/lattice-cms/commit/15dd4fa24f582062821e2ec23e87239899bde99b), [`fc30962`](https://github.com/crobinson42/lattice-cms/commit/fc30962409b68597fac8007597c9d9b3ac5fd274)]:
  - @latticecms/core@0.10.1
  - @latticecms/store-mongo@0.10.1

## 0.7.0

### Minor Changes

- [#24](https://github.com/crobinson42/lattice-cms/pull/24) [`9e0e08a`](https://github.com/crobinson42/lattice-cms/commit/9e0e08adcdb5974b28b69dfb16c8225b494336aa) Thanks [@crobinson42](https://github.com/crobinson42)! - **Breaking.** Needs `@latticecms/core` 0.10. Upgrade them together, and follow core 0.10.0's migration steps first. It is a minor release, so `^0.9.0` of the store and `^0.6.0` of the CLI do not pick it up alone.

### Patch Changes

- Updated dependencies [[`9e0e08a`](https://github.com/crobinson42/lattice-cms/commit/9e0e08adcdb5974b28b69dfb16c8225b494336aa), [`9791bf7`](https://github.com/crobinson42/lattice-cms/commit/9791bf764817ffedfff85a71fbd4edc8d7614283)]:
  - @latticecms/store-mongo@0.10.0
  - @latticecms/core@0.10.0

## 0.6.1

### Patch Changes

- Updated dependencies [[`9df6bfe`](https://github.com/crobinson42/lattice-cms/commit/9df6bfeba4f3791d6f0ca9db352a649f859cab1a), [`9df6bfe`](https://github.com/crobinson42/lattice-cms/commit/9df6bfeba4f3791d6f0ca9db352a649f859cab1a)]:
  - @latticecms/core@0.9.0
  - @latticecms/store-mongo@0.9.0

## 0.6.0

### Minor Changes

- [#16](https://github.com/crobinson42/lattice-cms/pull/16) [`8377030`](https://github.com/crobinson42/lattice-cms/commit/83770309d782eb1241bd920a9120b5b19a3eb540) Thanks [@crobinson42](https://github.com/crobinson42)! - Peers on `@latticecms/core` 0.8. Upgrade core, store-mongo and the CLI together.

### Patch Changes

- Updated dependencies [[`8377030`](https://github.com/crobinson42/lattice-cms/commit/83770309d782eb1241bd920a9120b5b19a3eb540), [`912bac1`](https://github.com/crobinson42/lattice-cms/commit/912bac12148b2454318deafe2527feabe5a30c9d)]:
  - @latticecms/core@0.8.0
  - @latticecms/store-mongo@0.8.0

## 0.5.0

### Minor Changes

- [#14](https://github.com/crobinson42/lattice-cms/pull/14) [`c6e37ed`](https://github.com/crobinson42/lattice-cms/commit/c6e37ed3edbd40b28f02170fc98325551e1c85f9) Thanks [@crobinson42](https://github.com/crobinson42)! - Peers on `@latticecms/core` 0.7. Upgrade core, store-mongo and the CLI together.

### Patch Changes

- Updated dependencies [[`c6e37ed`](https://github.com/crobinson42/lattice-cms/commit/c6e37ed3edbd40b28f02170fc98325551e1c85f9), [`5f46912`](https://github.com/crobinson42/lattice-cms/commit/5f4691253d91b04a0eb78f069e08a743229f6166)]:
  - @latticecms/core@0.7.0
  - @latticecms/store-mongo@0.7.0

## 0.4.0

### Minor Changes

- [#12](https://github.com/crobinson42/lattice-cms/pull/12) [`d2badf8`](https://github.com/crobinson42/lattice-cms/commit/d2badf86801fe4b6a31300035556f9b3c2e9a959) Thanks [@crobinson42](https://github.com/crobinson42)! - Peers on `@latticecms/core` 0.6. Upgrade core, store-mongo and the CLI together.

### Patch Changes

- Updated dependencies [[`d2badf8`](https://github.com/crobinson42/lattice-cms/commit/d2badf86801fe4b6a31300035556f9b3c2e9a959), [`98c24f9`](https://github.com/crobinson42/lattice-cms/commit/98c24f98a01db13f04cb9b1c0a5464f047424a01)]:
  - @latticecms/core@0.6.0
  - @latticecms/store-mongo@0.6.0

## 0.3.0

### Minor Changes

- [#10](https://github.com/crobinson42/lattice-cms/pull/10) [`fc7e0e3`](https://github.com/crobinson42/lattice-cms/commit/fc7e0e3a63ad23e092496e93312ab5f5e9600654) Thanks [@crobinson42](https://github.com/crobinson42)! - Peers on `@latticecms/core` 0.5. Upgrade core, store-mongo and the CLI together.

### Patch Changes

- Updated dependencies [[`fc7e0e3`](https://github.com/crobinson42/lattice-cms/commit/fc7e0e3a63ad23e092496e93312ab5f5e9600654), [`fc7e0e3`](https://github.com/crobinson42/lattice-cms/commit/fc7e0e3a63ad23e092496e93312ab5f5e9600654)]:
  - @latticecms/core@0.5.0
  - @latticecms/store-mongo@0.5.0

## 0.2.0

### Minor Changes

- [#8](https://github.com/crobinson42/lattice-cms/pull/8) [`ceaf8a6`](https://github.com/crobinson42/lattice-cms/commit/ceaf8a6bb9f3fe2056d02e217e3c4c9a6c4d018f) Thanks [@crobinson42](https://github.com/crobinson42)! - Peers on `@latticecms/core` 0.4. Upgrade core, store-mongo and the CLI together.

### Patch Changes

- Updated dependencies [[`ceaf8a6`](https://github.com/crobinson42/lattice-cms/commit/ceaf8a6bb9f3fe2056d02e217e3c4c9a6c4d018f), [`ceaf8a6`](https://github.com/crobinson42/lattice-cms/commit/ceaf8a6bb9f3fe2056d02e217e3c4c9a6c4d018f), [`ceaf8a6`](https://github.com/crobinson42/lattice-cms/commit/ceaf8a6bb9f3fe2056d02e217e3c4c9a6c4d018f)]:
  - @latticecms/core@0.4.0
  - @latticecms/store-mongo@0.4.0

## 0.1.2

### Patch Changes

- Updated dependencies [[`66d2468`](https://github.com/crobinson42/lattice-cms/commit/66d246810820613c55450be4e8ff5129265b69af), [`66d2468`](https://github.com/crobinson42/lattice-cms/commit/66d246810820613c55450be4e8ff5129265b69af)]:
  - @latticecms/core@0.3.0
  - @latticecms/store-mongo@0.3.0

## 0.1.1

### Patch Changes

- Updated dependencies [[`94d5203`](https://github.com/crobinson42/lattice-cms/commit/94d5203d35bb7109b415da436c6b7c48cb930509), [`74c37fe`](https://github.com/crobinson42/lattice-cms/commit/74c37fe5e237f0918de593cb358b7b4da0861a3d), [`03059f7`](https://github.com/crobinson42/lattice-cms/commit/03059f79c707c3e71ba2f507d38f6c2611cf797e), [`e3fb0eb`](https://github.com/crobinson42/lattice-cms/commit/e3fb0ebe5e4bdb5268306b0e3f50f105977fbc90), [`1fb7e25`](https://github.com/crobinson42/lattice-cms/commit/1fb7e2508b8ab2832e92759a0da64ec96845b828), [`74c37fe`](https://github.com/crobinson42/lattice-cms/commit/74c37fe5e237f0918de593cb358b7b4da0861a3d)]:
  - @latticecms/core@0.2.0
  - @latticecms/store-mongo@0.2.0

## 0.1.0

### Minor Changes

- [`edc0e97`](https://github.com/crobinson42/lattice-cms/commit/edc0e97f457d94d362efbf0b320be4faf6f3dc19) Thanks [@crobinson42](https://github.com/crobinson42)! - First release. The `lattice` command, for an app on `@latticecms/core`.

  - `lattice collection <slug>` writes a collection and its test, registers the collection in the app's `framework()` chain, and lists its events in the app's `EventCatalog()`. `--tenant`, `--global` and `--label` shape it.
  - `lattice migration <name>` writes the next numbered migration, whose `up()` throws until it is written, and appends it to the app's list.
  - `lattice migrate` imports the app's built `{ store, migrations }` module and runs `@latticecms/store-mongo`'s `migrate()`, as a deploy step.
  - It parses the app's files with the app's own `typescript` and inserts text where a file's shape gives one place for it, keeping its comments, line breaks and indent. On any other shape it writes nothing, exits 1 and prints the lines to add by hand. It writes every file or none, and `--dry-run` prints a diff.
  - Paths come from an optional `"lattice"` key in `package.json`, which defaults to the crm's layout. `tenant` has no default.

  Install it with its peers: `npm install --save-dev @latticecms/cli`, beside `@latticecms/core` and `typescript` 5.8 to 6. TypeScript 7, the native compiler, has no JavaScript API for the CLI to parse with. See the [README](./README.md#install).

### Patch Changes

- Updated dependencies [[`355f2b5`](https://github.com/crobinson42/lattice-cms/commit/355f2b5d9ec18ccd637d861abc5639ea036e7ae2), [`355f2b5`](https://github.com/crobinson42/lattice-cms/commit/355f2b5d9ec18ccd637d861abc5639ea036e7ae2)]:
  - @latticecms/core@0.1.0
  - @latticecms/store-mongo@0.1.0
