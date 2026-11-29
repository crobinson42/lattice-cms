# @latticecms/store-mongo

## 0.12.0

### Minor Changes

- [#29](https://github.com/crobinson42/lattice-cms/pull/29) [`83b08dc`](https://github.com/crobinson42/lattice-cms/commit/83b08dc295ac5bea5df25ce9d479805518ab20d2) Thanks [@crobinson42](https://github.com/crobinson42)! - **Breaking** for a hand-written `CollectionStore` adapter or a hand-written `Repo`: each needs `next`. An adapter adds `next(sequence, tenantId?)`, which adds one to the counter of that pair and returns it, 1 the first time. The conformance suite has its cases. A fake `Repo` adds `next(field, scope)`.

  `collection(slug, { serverFields: ['number'] })` names fields only the server writes. They are not in create or update input, and one a client sends is dropped. Clients still read, filter and sort by them, and repos still write them. A schema default, an override of create, `beforeChange` or a repo write sets one. An override gives values as the generated create's third argument: `generated.tickets.create(ctx, input, { number })`. Do not spread them into `input`, which can be the caller's raw object. `.collection()` throws when it exposes create and nothing could set a required server field. On a collection with server fields, create checks the whole document after `beforeChange`, and a missing or invalid server field is a plain `Error`. `C.clientInput` is create's input. An override that asks for create's scope parses `input` with it once, and gives that data to `ctx.access.scope(C, 'create', data)` and to the generated create.

  `repos.tickets.next('number', scope)` counts up a server field's numbers: 1, 2 and so on, for each tenant. Calls at the same time get different numbers, and in a transaction a rollback gives the number back. Every insert must take its number from `next`, seeds and tests included. Keep a unique index on the tenant field and the number. The core README has the recipe, "Numbering documents". It replaces the one that read the highest number and tried again on `CONFLICT`.

  When you list a field that clients send today, their types lose it and the server drops it, so change those clients first. Before you add a required server field, add a migration that fills it on stored documents. `@latticecms/store-mongo` keeps the counters in `_sequences`. When documents already have numbers, start the counters with a migration, with no writes to the app while it runs. Its README shows one.

  `@latticecms/cli` changes only its peer ranges.

### Patch Changes

- Updated dependencies [[`83b08dc`](https://github.com/crobinson42/lattice-cms/commit/83b08dc295ac5bea5df25ce9d479805518ab20d2)]:
  - @latticecms/core@0.12.0

## 0.11.0

### Minor Changes

- [#27](https://github.com/crobinson42/lattice-cms/pull/27) [`3c9224b`](https://github.com/crobinson42/lattice-cms/commit/3c9224b2311af298f682c0b173cc97ae95e5f278) Thanks [@crobinson42](https://github.com/crobinson42)! - `.collection(C, { operations: ['find', 'get'] })` exposes only the generated operations it lists. One left out is not in the contract, `useCases`, the catalog, OpenAPI, MCP or the admin, and over HTTP it is the same `404` as an unknown procedure. `[]` exposes only the methods, and a collection with no methods either has no slice. A relation's `list` is exposed with `get`, and its `set` with `update`. `access` takes only the listed writes, the methods, and always `read`. Overriding an operation that is left out is a compile error and a throw. Repos, scopes, refs, population, `onDelete`, events and methods do not change. Leave `operations` out to expose all seven, as before.

  Leaving an operation out removes its types, such as `Contract['notes']['get']`, and turns its `FORBIDDEN` into a `404`. Before you leave one out, change any client that calls it or uses its types. The core README says what to use instead, and how to test access without `find`. `Action`, the name of a generated operation, is exported, so that an app's declarations can name it.

  `@latticecms/store-mongo` and `@latticecms/cli` change only their `@latticecms/core` peer range.

### Patch Changes

- Updated dependencies [[`3c9224b`](https://github.com/crobinson42/lattice-cms/commit/3c9224b2311af298f682c0b173cc97ae95e5f278)]:
  - @latticecms/core@0.11.0

## 0.10.1

### Patch Changes

- [#25](https://github.com/crobinson42/lattice-cms/pull/25) [`fc30962`](https://github.com/crobinson42/lattice-cms/commit/fc30962409b68597fac8007597c9d9b3ac5fd274) Thanks [@crobinson42](https://github.com/crobinson42)! - The npm package includes `CHANGELOG.md`, so a release's migration steps come with it.
- Updated dependencies [[`15dd4fa`](https://github.com/crobinson42/lattice-cms/commit/15dd4fa24f582062821e2ec23e87239899bde99b), [`fc30962`](https://github.com/crobinson42/lattice-cms/commit/fc30962409b68597fac8007597c9d9b3ac5fd274)]:
  - @latticecms/core@0.10.1

## 0.10.0

### Minor Changes

- [#24](https://github.com/crobinson42/lattice-cms/pull/24) [`9e0e08a`](https://github.com/crobinson42/lattice-cms/commit/9e0e08adcdb5974b28b69dfb16c8225b494336aa) Thanks [@crobinson42](https://github.com/crobinson42)! - **Breaking.** Needs `@latticecms/core` 0.10. Upgrade them together, and follow core 0.10.0's migration steps first. It is a minor release, so `^0.9.0` of the store and `^0.6.0` of the CLI do not pick it up alone.

### Patch Changes

- Updated dependencies [[`9791bf7`](https://github.com/crobinson42/lattice-cms/commit/9791bf764817ffedfff85a71fbd4edc8d7614283)]:
  - @latticecms/core@0.10.0

## 0.9.0

### Minor Changes

- [#20](https://github.com/crobinson42/lattice-cms/pull/20) [`9df6bfe`](https://github.com/crobinson42/lattice-cms/commit/9df6bfeba4f3791d6f0ca9db352a649f859cab1a) Thanks [@crobinson42](https://github.com/crobinson42)! - `MongoStore` implements `countBy` as one aggregation: `$match`, `$project` and `$unwind` to each value's keys, then `$group`, `$sort` and `$limit`.

### Patch Changes

- Updated dependencies [[`9df6bfe`](https://github.com/crobinson42/lattice-cms/commit/9df6bfeba4f3791d6f0ca9db352a649f859cab1a)]:
  - @latticecms/core@0.9.0

## 0.8.0

### Minor Changes

- [#16](https://github.com/crobinson42/lattice-cms/pull/16) [`912bac1`](https://github.com/crobinson42/lattice-cms/commit/912bac12148b2454318deafe2527feabe5a30c9d) Thanks [@crobinson42](https://github.com/crobinson42)! - Peers on `@latticecms/core` 0.8. `ensure()` over an index that differs and holds the declared index's default name, such as `email_1`, throws an `Error` that names it and says to drop it in a migration. The driver's error is its `cause`. An index with the declared keys, `unique` and `present`, under another name or with options Lattice does not declare, such as a TTL, now counts as ensured, where it threw before.

### Patch Changes

- Updated dependencies [[`8377030`](https://github.com/crobinson42/lattice-cms/commit/83770309d782eb1241bd920a9120b5b19a3eb540)]:
  - @latticecms/core@0.8.0

## 0.7.0

### Minor Changes

- [#14](https://github.com/crobinson42/lattice-cms/pull/14) [`5f46912`](https://github.com/crobinson42/lattice-cms/commit/5f4691253d91b04a0eb78f069e08a743229f6166) Thanks [@crobinson42](https://github.com/crobinson42)! - Peers on `@latticecms/core` 0.7. An index with `present` is created with a `partialFilterExpression` that matches each listed field by `$type`, so rows without a value are left out of it.

### Patch Changes

- Updated dependencies [[`c6e37ed`](https://github.com/crobinson42/lattice-cms/commit/c6e37ed3edbd40b28f02170fc98325551e1c85f9)]:
  - @latticecms/core@0.7.0

## 0.6.0

### Minor Changes

- [#12](https://github.com/crobinson42/lattice-cms/pull/12) [`98c24f9`](https://github.com/crobinson42/lattice-cms/commit/98c24f98a01db13f04cb9b1c0a5464f047424a01) Thanks [@crobinson42](https://github.com/crobinson42)! - Peers on `@latticecms/core` 0.6. `CONFLICT` names the clashing index's fields in `data.fields`, read from the duplicate key error's `keyPattern`, with `_id` as `id`. A server that leaves `keyPattern` out gives `fields: []`.

### Patch Changes

- Updated dependencies [[`d2badf8`](https://github.com/crobinson42/lattice-cms/commit/d2badf86801fe4b6a31300035556f9b3c2e9a959)]:
  - @latticecms/core@0.6.0

## 0.5.0

### Minor Changes

- [#10](https://github.com/crobinson42/lattice-cms/pull/10) [`fc7e0e3`](https://github.com/crobinson42/lattice-cms/commit/fc7e0e3a63ad23e092496e93312ab5f5e9600654) Thanks [@crobinson42](https://github.com/crobinson42)! - Peers on `@latticecms/core` 0.5. Upgrade core, store-mongo and the CLI together.

### Patch Changes

- Updated dependencies [[`fc7e0e3`](https://github.com/crobinson42/lattice-cms/commit/fc7e0e3a63ad23e092496e93312ab5f5e9600654)]:
  - @latticecms/core@0.5.0

## 0.4.0

### Minor Changes

- [#8](https://github.com/crobinson42/lattice-cms/pull/8) [`ceaf8a6`](https://github.com/crobinson42/lattice-cms/commit/ceaf8a6bb9f3fe2056d02e217e3c4c9a6c4d018f) Thanks [@crobinson42](https://github.com/crobinson42)! - Peers on `@latticecms/core` 0.4. Upgrade core, store-mongo and the CLI together.

### Patch Changes

- Updated dependencies [[`ceaf8a6`](https://github.com/crobinson42/lattice-cms/commit/ceaf8a6bb9f3fe2056d02e217e3c4c9a6c4d018f), [`ceaf8a6`](https://github.com/crobinson42/lattice-cms/commit/ceaf8a6bb9f3fe2056d02e217e3c4c9a6c4d018f)]:
  - @latticecms/core@0.4.0

## 0.3.0

### Minor Changes

- [#4](https://github.com/crobinson42/lattice-cms/pull/4) [`66d2468`](https://github.com/crobinson42/lattice-cms/commit/66d246810820613c55450be4e8ff5129265b69af) Thanks [@crobinson42](https://github.com/crobinson42)! - `nhas` translates to `$ne` on the array field, which matches when no element is equal, and matches a missing or null array. Needs `@latticecms/core` with `nhas`.

  Peers on `hexok ^2.2.8`, as core does.

### Patch Changes

- Updated dependencies [[`66d2468`](https://github.com/crobinson42/lattice-cms/commit/66d246810820613c55450be4e8ff5129265b69af)]:
  - @latticecms/core@0.3.0

## 0.2.0

### Minor Changes

- [#2](https://github.com/crobinson42/lattice-cms/pull/2) [`74c37fe`](https://github.com/crobinson42/lattice-cms/commit/74c37fe5e237f0918de593cb358b7b4da0861a3d) Thanks [@crobinson42](https://github.com/crobinson42)! - `find` sorts optional fields with missing values last, in either direction. A sort with no ascending optional key is a plain, index-served sort. When the first key is the one ascending optional key, it runs two queries: documents with a value, which an index on the field serves, then documents without one, only when the page is not full. Any other ascending optional key sorts through an aggregate with a computed key. Needs `@latticecms/core` with `FindQuery.optional`.

### Patch Changes

- Updated dependencies [[`94d5203`](https://github.com/crobinson42/lattice-cms/commit/94d5203d35bb7109b415da436c6b7c48cb930509), [`74c37fe`](https://github.com/crobinson42/lattice-cms/commit/74c37fe5e237f0918de593cb358b7b4da0861a3d), [`03059f7`](https://github.com/crobinson42/lattice-cms/commit/03059f79c707c3e71ba2f507d38f6c2611cf797e), [`e3fb0eb`](https://github.com/crobinson42/lattice-cms/commit/e3fb0ebe5e4bdb5268306b0e3f50f105977fbc90), [`1fb7e25`](https://github.com/crobinson42/lattice-cms/commit/1fb7e2508b8ab2832e92759a0da64ec96845b828)]:
  - @latticecms/core@0.2.0

## 0.1.0

### Minor Changes

- [`355f2b5`](https://github.com/crobinson42/lattice-cms/commit/355f2b5d9ec18ccd637d861abc5639ea036e7ae2) Thanks [@crobinson42](https://github.com/crobinson42)! - First release. `MongoStore`, the MongoDB `CollectionStore` for `@latticecms/core`, and `migrate()`, its data migrations runner.

  - `MongoStore` owns its `MongoClient`, with `start()` and `stop()`, and `MongoStoreError` (`NotStarted`, `Starting`, `Stopped`) for a call at the wrong time. It passes the store conformance suite.
  - Filters translate one to one into Mongo queries. A duplicate key is Lattice's `CONFLICT`. `ensure` creates indexes and never drops one.
  - `transaction(work)` runs `work` in one Mongo transaction on a replica set or mongos. On a standalone server, `work` runs in order, without atomicity.
  - `migrate(store, migrations, { logger, lock? })` runs an explicit list of forward-only data migrations once each, in id order, and records them in `_migrations`. The list is checked against what ran before anything runs. A migration may opt into a transaction. A lease in `_migrations_lock` keeps two processes from migrating at once.
  - `lattice migrate`, from `@latticecms/cli`, runs `migrate()` as a deploy step from an app's built module.
  - Each call is an OpenTelemetry client span, `{operation} {collection}`, a child of the active span, with no document value and no query text.

  Install the peers in the app: `npm install @latticecms/store-mongo @latticecms/core hexok@^2 @ts-pf/contract@^1 @ts-pf/protocol@^1 @ts-pf/server@^1 @ts-pf/docs@^1 @ts-pf/mcp@^1 zod@^4 @hexok/logger@^0.2 @opentelemetry/api@^1`. `@latticecms/core` is a peer at `^0.1.0`. The `mongodb` driver is this package's own dependency. See the [README](./README.md#install).

  Known limits, listed in [architecture.md](../../docs/architecture.md#known-limits):

  - A standalone server runs a transaction's work in order, without atomicity. Run production on a replica set.
  - String order outside the BMP, and non-ASCII case folding in `contains`, differ from `MemoryStore`. See the [README](./README.md#known-differences-from-memorystore).

### Patch Changes

- Updated dependencies [[`355f2b5`](https://github.com/crobinson42/lattice-cms/commit/355f2b5d9ec18ccd637d861abc5639ea036e7ae2)]:
  - @latticecms/core@0.1.0
