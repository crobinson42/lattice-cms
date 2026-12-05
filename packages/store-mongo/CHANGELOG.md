# @latticecms/store-mongo

## 0.26.1

### Patch Changes

- [#90](https://github.com/crobinson42/lattice-cms/pull/90) [`2a38a6a`](https://github.com/crobinson42/lattice-cms/commit/2a38a6a8a7589d27b4c9b5717f7c820ecc98e68c) Thanks [@crobinson42](https://github.com/crobinson42)! - The README's "Stability" section follows core's TypeScript and Node windows (0058).
- Updated dependencies [[`2a38a6a`](https://github.com/crobinson42/lattice-cms/commit/2a38a6a8a7589d27b4c9b5717f7c820ecc98e68c)]:
  - @latticecms/core@0.25.1

## 0.26.0

### Minor Changes

- [#88](https://github.com/crobinson42/lattice-cms/pull/88) [`3475c2b`](https://github.com/crobinson42/lattice-cms/commit/3475c2b7d66a1337466cfc37131333d33ba406e0) Thanks [@crobinson42](https://github.com/crobinson42)! - Takes core 0.25. The README has a "Stability" section: what is public ahead of 1.0, the documents it keeps on disk, and that read and write concerns are the MongoDB client's.

### Patch Changes

- Updated dependencies [[`3475c2b`](https://github.com/crobinson42/lattice-cms/commit/3475c2b7d66a1337466cfc37131333d33ba406e0)]:
  - @latticecms/core@0.25.0

## 0.25.0

### Minor Changes

- [#84](https://github.com/crobinson42/lattice-cms/pull/84) [`d51b3b8`](https://github.com/crobinson42/lattice-cms/commit/d51b3b824a92c74e3800ebf57d051e2b6b7cf133) Thanks [@crobinson42](https://github.com/crobinson42)! - **Breaking:** Lattice reserves names for generated code it may add later, so adding it is not a breaking change after 1.0. Each is now a compile error and a throw:

  - a field, tenant field or link field that starts with `_`, or is named `if`;
  - a collection slug, or a `many()` relation's `through`, that ends with `_versions`;
  - a method or relation named `upsert`.

  To migrate, rename the field, slug, method or relation. A renamed field or slug needs a migration of its stored data. Core exports `reservedSlugSuffixes`, and `lattice collection` refuses those slugs.

### Patch Changes

- Updated dependencies [[`d51b3b8`](https://github.com/crobinson42/lattice-cms/commit/d51b3b824a92c74e3800ebf57d051e2b6b7cf133)]:
  - @latticecms/core@0.24.0

## 0.24.0

### Minor Changes

- [#82](https://github.com/crobinson42/lattice-cms/pull/82) [`4661f1c`](https://github.com/crobinson42/lattice-cms/commit/4661f1c95e89718c114ed1cc28518e008e359e58) Thanks [@crobinson42](https://github.com/crobinson42)! - **Breaking:** `.collection()`'s `operations` list must be one literal. A list typed `Action[]`, or chosen with a condition, is a compile error, because its type held operations the collection does not serve, and a client compiled calls that answered `404`. To migrate, write the list inline, or declare a shared one `as const satisfies readonly Action[]`.

  `access` now takes `create`, `update` and `delete` whatever `operations` lists. Access says who may write by any path, and the list says what clients can call. A method that writes through a repo runs the write's rule with `ctx.access.scope(C, 'create', data)`, even when the collection exposes no generated `create`. That scope was `FORBIDDEN` before, because `access` could not name it. Nothing changes at runtime for an app that compiled before.

### Patch Changes

- Updated dependencies [[`4661f1c`](https://github.com/crobinson42/lattice-cms/commit/4661f1c95e89718c114ed1cc28518e008e359e58)]:
  - @latticecms/core@0.23.0

## 0.23.0

### Minor Changes

- [#80](https://github.com/crobinson42/lattice-cms/pull/80) [`28c73c0`](https://github.com/crobinson42/lattice-cms/commit/28c73c0a4dae3d1ca3213c4e23549a142cb943ac) Thanks [@crobinson42](https://github.com/crobinson42)! - **Breaking:** the family no longer checks a use case's input. A transport parses a client's input once (HTTP, the local client and MCP), and `execute` receives the parsed value. Server code that calls `execute` directly passes its declared type, which Lattice no longer parses or checks.

  - **Fixed:** a method's input may now use transforms. Before, `z.string().transform(Number)` reached the family's guard as a number, and the guard refused it as `VALIDATION`.
  - **Migration:**
    - Server code that hands `execute` data it has not checked, such as a queue message, parses it first.
    - A transport with `validation: { input: false }` now leaves input unchecked.
  - **An override cannot tell a value a client sent from a default.** List each field no client may send in `serverFields`, and set it in the override through the generated create's third argument.

  store-mongo and cli take the new core range and change nothing else.

### Patch Changes

- Updated dependencies [[`28c73c0`](https://github.com/crobinson42/lattice-cms/commit/28c73c0a4dae3d1ca3213c4e23549a142cb943ac)]:
  - @latticecms/core@0.22.0

## 0.22.0

### Minor Changes

- [#78](https://github.com/crobinson42/lattice-cms/pull/78) [`8192e40`](https://github.com/crobinson42/lattice-cms/commit/8192e40bbd70696fe4cd180d1a40a9000fd5d39e) Thanks [@crobinson42](https://github.com/crobinson42)! - **Breaking:** core needs hexok 2.3.1, and `EventClassOf` is removed. hexok 2.3's `Event()` returns a named type, `EventClass<Token, Schema>`, which `EventClassOf` only aliased.

  To migrate:

  - Run `npm install hexok@^2.3.1` in each workspace that has it.
  - Replace `EventClassOf<Token, Schema>` from `@latticecms/core` with `EventClass<Token, Schema>` from `hexok`.

  `CollectionEvent` is now a hexok `EventClass`. An app's declarations shrink: in core's 17-collection fixture, a catalog of 85 events went from 466 KB to 57 KB.

  store-mongo's hexok peer is `^2.3.1` too, matching core's. store-mongo and cli otherwise take the new core range and change nothing.

### Patch Changes

- Updated dependencies [[`8192e40`](https://github.com/crobinson42/lattice-cms/commit/8192e40bbd70696fe4cd180d1a40a9000fd5d39e)]:
  - @latticecms/core@0.21.0

## 0.21.0

### Minor Changes

- [#76](https://github.com/crobinson42/lattice-cms/pull/76) [`39a7cc0`](https://github.com/crobinson42/lattice-cms/commit/39a7cc0468d60af34c70feb11599e3da39be243c) Thanks [@crobinson42](https://github.com/crobinson42)! - **Breaking** for apps with a maskable field: a client now receives only the keys each output declares. Before, a method whose output left a field out, such as `Deals.clientOutput.pick({ title: true })`, still sent every field the returned document held, maskable ones included. Now each object in an output is cut to its declared keys, as a Zod parse would cut it. A union or an intersection keeps every key any branch declares. Keys an `afterRead` hook adds, and stored fields the schema no longer has, are cut unless the output declares them. An output that passes unknown keys through (`z.looseObject()`, `.loose()`, `.passthrough()`), or that holds `z.map()`, `z.set()` or a recursive schema, now throws at `build()`.

  To migrate, declare every key a client needs in the output, and replace a loose object with `z.object()`. Generated operations are unchanged. The same rules apply to any app with a hidden field.

  New: `collection({ hidden })` lists fields no client reads or writes. Trusted code, events and access rules still read them.

  ```ts
  const Talent = collection('talent', {
    schema: z.object({ name: z.string(), blocked: z.array(z.string()).default([]) }),
    hidden: ['blocked'],
  });
  // An access rule reads it: a caller never sees a row that blocks it.
  .collection(Talent, { access: { read: ({ actor }) => ({ blocked: { nhas: actor.userId } }) } })
  ```

  A hidden field is a server field: it is in `serverFields` and needs no `fields` rule. It is left out of these:

  - `ClientDoc<C>` and `CreateInput<C>`;
  - the client's `where`, `sort` and countBy `field`, which the collection's new `queryOutput` types. A `where`, `sort` or `field` that names it anyway is `VALIDATION`;
  - create and update input. A write that sends it drops it.

  No client receives it from generated operations, methods, overrides or populated documents. Its JSON Schema shows it as an optional field that is never sent, with `x-lattice-hidden: true`, and the admin leaves it out.

  A field marked `maskable` with `read: () => false` can move to `hidden`, which drops its `fields` rule. A maskable field stays in client types, optional, because its rule can depend on the actor.

  store-mongo and cli take the new core range and change nothing else.

### Patch Changes

- Updated dependencies [[`39a7cc0`](https://github.com/crobinson42/lattice-cms/commit/39a7cc0468d60af34c70feb11599e3da39be243c)]:
  - @latticecms/core@0.20.0

## 0.20.0

### Minor Changes

- [#73](https://github.com/crobinson42/lattice-cms/pull/73) [`2b44f1a`](https://github.com/crobinson42/lattice-cms/commit/2b44f1a2a55eb15385b02c9c1f1b768b8933efa4) Thanks [@crobinson42](https://github.com/crobinson42)! - **Breaking:** a `restrict` between two tenant fields throws at `build()`, as `cascade` and `nullify` already did. This covers a `ref()`, and a `many()` whose target is tenanted by another field. `restrict` is the default for both.

  A collection tenanted by `professionalId` with `jobId: ref('jobs')`, where `jobs` is tenanted by `organizationId`, used to build. Its `restrict` ran the job's organization id against `professionalId`, counted nothing, and let the job's delete leave the ref dangling. Now `build()` throws:

  ```
  "bookings.jobId" cannot restrict: "bookings" is tenanted by "professionalId" and "jobs" by "organizationId", and onDelete stays inside one tenant. If both hold the same tenant id, use one field name. Otherwise store the id without ref() or many(), and handle "jobs.deleted" in an event handler
  ```

  A `many('jobs', { through: 'skill_jobs' })` on such a collection throws the same way, naming `"skills.jobs" ("skill_jobs.jobsId")`.

  To migrate:

  - **Both fields hold the same kind of tenant id under two names, such as `orgId` and `organizationId`.** Use one name. That is a data migration: rewrite the field in every stored document, and drop the old indexes, which `ensure()` does not remove.
  - **Otherwise,** make the field a plain `z.string()`, or the join a collection of your own, and handle `<parent>.deleted`. A plain id loses population, the admin's link to the target, and the index `ensure()` made for the ref. Declare that index in `indexes` if queries need it.

  An app whose tenanted collections all use one tenant field, or whose refs point at global collections, is unaffected.

  `restrict` also counts rows the read filter hides, so an archived child blocks its parent's delete. This was already the behavior, and it is now documented as the rule.

  store-mongo and cli take the new core range and change nothing else.

### Patch Changes

- Updated dependencies [[`2b44f1a`](https://github.com/crobinson42/lattice-cms/commit/2b44f1a2a55eb15385b02c9c1f1b768b8933efa4)]:
  - @latticecms/core@0.19.0

## 0.19.0

### Minor Changes

- [#71](https://github.com/crobinson42/lattice-cms/pull/71) [`6a66cde`](https://github.com/crobinson42/lattice-cms/commit/6a66cde3a1ddce43b6828182861a91e506247d1d) Thanks [@crobinson42](https://github.com/crobinson42)! - **Breaking:** a caller's context takes the actor schema's input. Use cases still see its output.

  `build().app`'s router context, `createLocalClient`'s context, `build().context()` and an MCP toolkit's `$context` are now typed `CallContext<ActorInput>`, where `ActorInput` is `z.input<typeof actorSchema>`. Lattice parses the actor once per call. So a transform runs once, and the caller can leave out a field with a default. `FamilyContext<Actor>`, `actorId`, `tenantOf`, access functions and use cases keep the parsed output.

  `Family` gains a third type parameter, `Family<Actor, TenantFields, ActorInput>`. `Framework` gains a fifth, and `Built` a fifth. Each defaults to `Actor`.

  A context whose actor does not parse has no actor. Reading `ctx.actor` throws `UNAUTHORIZED`, and the family's first guard still refuses the call and logs it once.

  To migrate: an actor schema with no transform and no default has the same input and output, so the app compiles unchanged. Both known apps' actor schemas are of that kind. With a transform or a default:

  ```ts
  export type ActorInput = z.input<typeof actorSchema>;
  // the edge, the MCP toolkit, an uploads handler
  const tk = createToolkit(contract).$context<CallContext<ActorInput>>();
  ```

  Pass the actor as the edge has it, not pre-parsed.

  store-mongo and cli take the new core range and change nothing else.

### Patch Changes

- Updated dependencies [[`6a66cde`](https://github.com/crobinson42/lattice-cms/commit/6a66cde3a1ddce43b6828182861a91e506247d1d)]:
  - @latticecms/core@0.18.0

## 0.18.0

### Minor Changes

- [#68](https://github.com/crobinson42/lattice-cms/pull/68) [`0eb0e00`](https://github.com/crobinson42/lattice-cms/commit/0eb0e00fafd14a62931a335a108d71dd5fe45989) Thanks [@crobinson42](https://github.com/crobinson42)! - **Breaking:** only the refusals an app declares are logged as refusals. A refusal is a `LatticeError`, a hexok `VALIDATION`, or a member of a catalog listed in `family({ refusals })`. Any other error is a failure: logged at error, and its spans record ERROR with `error.type`.

  Before, a member of any hexok `Errors` catalog was a refusal. So a call to a `MongoStore` that was not started was logged at info as `refused`, and the use case span had no error. `MongoStoreError` is now a failure, as is any library's catalog.

  An error the family logged as a failure fails on the procedure span too, even when the app's `errors.map` sends the client a declared code. The client still receives that code.

  To migrate, list your own catalogs in `family()`:

  ```ts
  export const AppUseCase = family({
    actor,
    actorId: (actor) => actor.userId,
    refusals: [DomainError, QuotaError],
  });
  ```

  List each catalog that `errors.map` sends to clients. A hexok package's catalog that is a refusal for your app, such as an auth package's, goes there too. Without the list, your domain errors are logged at error and their spans record ERROR. Nothing else changes: what a client receives is the same.

  store-mongo takes core 0.17, and its README says `MongoStoreError` is a failure. cli takes the new core range.

### Patch Changes

- Updated dependencies [[`0eb0e00`](https://github.com/crobinson42/lattice-cms/commit/0eb0e00fafd14a62931a335a108d71dd5fe45989)]:
  - @latticecms/core@0.17.0

## 0.17.0

### Minor Changes

- [#66](https://github.com/crobinson42/lattice-cms/pull/66) [`93ca33f`](https://github.com/crobinson42/lattice-cms/commit/93ca33feaaed64648634218579088ba6151cce49) Thanks [@crobinson42](https://github.com/crobinson42)! - Takes `@latticecms/core` 0.16, which names an app's types in its declarations and requires `@ts-pf/*` 1.2. Neither package changes otherwise.

### Patch Changes

- Updated dependencies [[`93ca33f`](https://github.com/crobinson42/lattice-cms/commit/93ca33feaaed64648634218579088ba6151cce49), [`93ca33f`](https://github.com/crobinson42/lattice-cms/commit/93ca33feaaed64648634218579088ba6151cce49)]:
  - @latticecms/core@0.16.0

## 0.16.0

### Minor Changes

- [#64](https://github.com/crobinson42/lattice-cms/pull/64) [`25c49c1`](https://github.com/crobinson42/lattice-cms/commit/25c49c175e226a913f62e3da8cb3949fe20efc7d) Thanks [@crobinson42](https://github.com/crobinson42)! - **Breaking:** stored values follow JSON's rule for `undefined`, at any depth, and a filter can no longer drop a condition by setting it to `undefined` ([0059](https://github.com/crobinson42/lattice-cms/blob/main/docs/decisions/0059-stored-values-follow-json-for-undefined.md)).

  - **Values.** A key set to `undefined` is left out at any depth, not just at the top level. An `undefined` array element is stored as `null`. Before, `MongoStore` stored a nested `undefined` as `null`, and `MemoryStore` kept it. Both stores now call `stored()` from `@latticecms/core/store` in `insert` and on each `update` value. What a create returns and its `created` event match the stored row. A class instance, or a value that serializes itself (`toJSON` or `toBSON`), is passed through unchanged.
  - **Schemas.** `collection()` throws on a schema this rule would break, at any depth:
    - A required key that keeps `undefined`, such as `z.unknown()`, `z.any()`, `z.custom()`, `z.void()`, `z.undefined()` or a union with `z.undefined()`. Such a key went missing after a write, so the document's next generated update was `VALIDATION`, and its events did not parse.
    - An array or tuple element that keeps `undefined` and refuses `null`, such as `z.array(z.string().optional())`.
    - A default that replaces `undefined` still passes.
    - The Date and transform checks now look inside tuples, record values, intersections and `z.lazy()` too.
  - **Filters.** A client's `where` is `VALIDATION` when a field has no operator (`{ status: {} }`) or an operator set to `undefined` (`{ ownerId: { eq: undefined } }`). Before, MemoryStore matched every row and MongoStore matched none. A field set to `undefined` (`{ status: undefined }`) is still left out, as a missing one is. Every store call that takes a `where` throws a plain `Error` naming the field for the same filters. Code-built filters, such as access answers and repo filters, already threw.
  - `storeCases` in `@latticecms/core/store/conformance` has three new cases: nested values on insert, nested values on update, and refused filters.

  To migrate:

  1. Run the app's build or tests. `collection()` names each schema it refuses. Make a key optional, such as `z.unknown().optional()`, or let an element hold `null`, such as `.nullish()`.
  2. Look for client code that builds a filter from values that may be `undefined`, such as `{ ownerId: { eq: user?.id } }`. Leave the field out instead: `...(id === undefined ? {} : { ownerId: { eq: id } })`. Over HTTP, such a field arrives as `{}` and is now `VALIDATION`.
  3. Look for code that reads `null` where a nested key was set to `undefined`, or that tells the two apart, such as a raw MongoDB query with `$exists` or `$type` on a nested path.
  4. In a store adapter of your own, call `stored()` on each inserted document and each `update` value. Throw on a `where` field with no operator or an `undefined` operator. Then run `storeCases`.

  Not changed: rows already stored keep their nested `null`s. Lattice's filters reach only top-level fields, so no filter result changes. To clear old nulls, use a migration as in 0.14.0's notes, with the nested path.

### Patch Changes

- Updated dependencies [[`25c49c1`](https://github.com/crobinson42/lattice-cms/commit/25c49c175e226a913f62e3da8cb3949fe20efc7d)]:
  - @latticecms/core@0.15.0

## 0.15.2

### Patch Changes

- [`207a9b3`](https://github.com/crobinson42/lattice-cms/commit/207a9b31589f7c47339283d6aa3aca3f51fa660e) Thanks [@crobinson42](https://github.com/crobinson42)! - Adds `pendingMigrations(store, migrations)`, which returns each listed migration with no record, as `{ id, name }`. It runs `migrate()`'s checks of the list and of the records, takes no lock and writes nothing, so a process can refuse to start until a deploy step has migrated.

  `migrate()` now finds pending migrations by id rather than by count. A migration whose record was deleted runs again on the next run, after the later ones that already ran. Before, when the deleted record was not the last, the run started at the count of records, ran the migration at that position again and failed on its record.

## 0.15.1

### Patch Changes

- [#55](https://github.com/crobinson42/lattice-cms/pull/55) [`b194c0d`](https://github.com/crobinson42/lattice-cms/commit/b194c0d9a06de6219a8a65f3d71076cce5dc9c8c) Thanks [@crobinson42](https://github.com/crobinson42)! - Fix: store-mongo no longer reads its `package.json` when it loads. A server bundle that inlines store-mongo, as Vite's SSR build does with a package it cannot resolve from the app's root, threw `Cannot find module '../package.json'` at load. The tracer still names the package's version.

  The README says to upgrade store-mongo and core in one `npm install`, as core's README shows.

- Updated dependencies [[`b194c0d`](https://github.com/crobinson42/lattice-cms/commit/b194c0d9a06de6219a8a65f3d71076cce5dc9c8c)]:
  - @latticecms/core@0.14.1

## 0.15.0

### Minor Changes

- [#53](https://github.com/crobinson42/lattice-cms/pull/53) [`12f3a23`](https://github.com/crobinson42/lattice-cms/commit/12f3a233232be71b40a077f40d8e301876aa4b0e) Thanks [@crobinson42](https://github.com/crobinson42)! - **Breaking:** inserting a document leaves out its top-level keys set to `undefined`. `MongoStore` stored them as `null`, and `MemoryStore` kept them. An optional field that refuses null, such as `z.string().optional()`, then broke its own schema on MongoDB, and an event that carried the row, such as `deleted`, did not parse.

  - Both stores' `insert` leave the key out, as `update` already removes it. What a generated create, a relation's `set` and `Repo.insert` return, and the `created` event, leave it out too.
  - On MongoDB, a `nullish` field given `undefined` is now missing, not `null`. An explicit `null` is still stored, and Lattice's filters treat both as no value.
  - Some required schemas take `undefined` and refuse a missing key, such as `z.unknown()`, `z.any()`, `z.custom()` and a union with `z.undefined()`. When such a field is given `undefined`, its key is now missing. The document's next generated update is `VALIDATION` unless its patch sets the field to a value, and an event that carries the document does not parse. A server with ts-pf's `validation: { output: true }`, which is off by default, refuses to return the document, so a create or an update can fail after its write is stored.
  - An `undefined` inside a value does not change: `MongoStore` stores it as `null`, and `MemoryStore` keeps it.
  - `storeCases` in `@latticecms/core/store/conformance` has new cases. One checks this rule. Three check a transaction that inserts a row with another row's unique key. If it removed that row first, the insert works. If it then rolls back, the removed row has its key again. If it kept that row, the insert is `CONFLICT`.

  To migrate:

  1. Make a top-level field that may have no value optional, such as `z.unknown().optional()`. Check each kind of schema listed above, not only `z.unknown()`. To store a null, give a nullable field an explicit `null`, not `undefined`.
  2. Look for code that reads a key as `null` after an insert, or that tells `null` from a missing key, such as a raw MongoDB query with `$exists` or `$type`.
  3. In a store adapter of your own, leave the keys out in `insert`, then run `storeCases`.
  4. On MongoDB, clear the nulls that older versions stored. First make sure that no running process can still write them: in a rolling deploy, an old process can write one after the migration, which does not run again. Then run a migration for each optional field whose schema refuses null:

     ```ts
     await db
       .collection("profiles")
       .updateMany(
         { $expr: { $eq: [{ $type: "$nickname" }, "null"] } },
         { $unset: { nickname: "" } },
       );
     ```

     Name each field. Leave `nullable` and `nullish` fields alone, because their nulls are valid. Do not filter with `{ nickname: null }` or `{ nickname: { $type: 'null' } }`. Both also match an array that has a null in it, so `$unset` would delete that array. Do not clear the nulls with generated updates: their `updated` events carry the null in `previous`.

  **Not covered:** events that already carry such a null, such as those in a queue or an outbox, do not change. A migration publishes no events.

### Patch Changes

- Updated dependencies [[`12f3a23`](https://github.com/crobinson42/lattice-cms/commit/12f3a233232be71b40a077f40d8e301876aa4b0e)]:
  - @latticecms/core@0.14.0

## 0.14.3

### Patch Changes

- [#46](https://github.com/crobinson42/lattice-cms/pull/46) [`a1cd22e`](https://github.com/crobinson42/lattice-cms/commit/a1cd22e6d73a9700901cdf663ba2646f9fa20b39) Thanks [@crobinson42](https://github.com/crobinson42)! - Docs only. The README has a section on write concern: where it comes from, what timeouts and errors mean, and what to set before the app does something outside the database that it cannot undo. MongoDB's default can be `w: 1` on a replica set with an arbiter. When such a step relies on a read, read in a transaction, through the `repos` that `work` receives, on a store with read and write concern `majority`. `readConcernLevel` in the URL replaces the `readConcern` in `client`. The README also says that after a rollback, another call can get the same number from `next`.
- Updated dependencies [[`7a8f755`](https://github.com/crobinson42/lattice-cms/commit/7a8f755e8920362797e8bbcf2865838d71ee88e4)]:
  - @latticecms/core@0.13.7

## 0.14.2

### Patch Changes

- [#44](https://github.com/crobinson42/lattice-cms/pull/44) [`854227d`](https://github.com/crobinson42/lattice-cms/commit/854227de8caa25f0d1403bac59c485818bef7a62) Thanks [@crobinson42](https://github.com/crobinson42)! - `MongoStore` runs the calls in a transaction one at a time, in the order they were made. The MongoDB driver does not support calls at the same time there, and the README was wrong to say that they work after the first one. Core also made some: a read that populates two collections, when an override calls it in a transaction. `Promise.all` now works anywhere in `work`, and is no faster than awaiting each call.

  When `work` ends, `MongoStore` finishes the calls already made and refuses later ones, before the driver commits, rolls back or runs `work` again. Before, a call that was not awaited on the store from `store.transaction()` could join the retry, and its write could commit. An app's own `transaction` from `build()` already waited for its repo and generated calls.

  Each call builds its filter, update or document when it is made, so a later change to an `if` guard does not reach a call that waits. A filter's `in` and `nin` lists are copied, and other nested objects and arrays are not. Do not change a call's arguments until it settles.

  A nested `transaction` that starts after `work` ends now throws without running its own `work`. Await one that starts before: the outer one does not wait for it.

  In a migration with `transaction: true`, await each call that uses `session` before the next one. `MongoStore` cannot order those.

- Updated dependencies [[`73f9468`](https://github.com/crobinson42/lattice-cms/commit/73f9468f72d058aa7dac1811eb33f80b89845e6e)]:
  - @latticecms/core@0.13.6

## 0.14.1

### Patch Changes

- [#39](https://github.com/crobinson42/lattice-cms/pull/39) [`9fea92a`](https://github.com/crobinson42/lattice-cms/commit/9fea92a94c4deb587339bcf558468d50696d9ccc) Thanks [@crobinson42](https://github.com/crobinson42)! - Docs only. The README says that an app's own driver calls can throw BSON's errors, as well as the driver's. Both can quote stored or queried values. A logger that cleans them by name must match both.
- Updated dependencies [[`72a74a3`](https://github.com/crobinson42/lattice-cms/commit/72a74a3dac94e9408112ebaca5f06d659ce890c1), [`fdcacc9`](https://github.com/crobinson42/lattice-cms/commit/fdcacc96bd67a23de6066393b0c4968437f2a7be)]:
  - @latticecms/core@0.13.3

## 0.14.0

### Minor Changes

- [#33](https://github.com/crobinson42/lattice-cms/pull/33) [`e488cdb`](https://github.com/crobinson42/lattice-cms/commit/e488cdb64323bb3d51cb7db9ca18a8e59eae5b8a) Thanks [@crobinson42](https://github.com/crobinson42)! - **Breaking:** `MongoStore` no longer throws the driver's errors, which can quote stored or queried values in their message, stack and `errorResponse`. Those values reached spans and error logs. A call that fails in the driver, `ensure()` and `transaction` included, now throws an error named `MongoStoreCallError`:

  - Its message has the command, the collection, and the driver's error name and code, such as `MongoStore: insert users failed with MongoServerError (121). …`. For `ensure()`, it also has the index's fields. For code 171, it says `cannot index parallel arrays`.
  - `driverError` (the driver's error name), `code` (the driver's number, such as `121`) and `errorLabels` are properties. There is no `cause`, `errorResponse`, `codeName`, `keyPattern` or `keyValue`.
  - It is a plain `Error`, so a failed call is still logged as an error and still fails its spans. On the use case and procedure spans, `error.type` is now `MongoStoreCallError`. The store's own span keeps the driver's error name.
  - `ensure()`'s error for an index that differs keeps its message and no longer has a `cause`.
  - `CONFLICT` and `MongoStoreError` do not change. Transactions retry as before when `work` throws the store's error itself. So do those run through `build()`'s `transaction`, also when `work` catches it. An object made from that error, such as a proxy, no longer causes a retry, and neither does an error from a second loaded copy of the package.

  To migrate, replace checks on what a store call throws, such as `error instanceof MongoServerError` or `error.name === 'MongoServerError'`. The class is not exported: check `error.name === 'MongoStoreCallError'`, then `error.driverError`, `error.code` or `error.errorLabels`. A check on `error.code` alone still works for the driver's number codes. Any other code is dropped, such as the `ERR_OUT_OF_RANGE` that a 20 MB string gives: check `error.driverError`, which is `RangeError` there. Replace `hasErrorLabel(label)` with `errorLabels.includes(label)`. Look for alerts and dashboards that use the old name too. An app wrapper that hides messages by a name pattern such as `/^Mongo.*Error$/` also matches the new name and hides its safe message.

  **Not covered:** `start()` still throws the driver's error. So does `migrate()`: a failed migration's error can quote stored data wherever it is printed, such as `migrate()`'s own error log line, or an app's `console.error` at startup. So can an error from an app's own use of the driver. Logs and traces written before this upgrade may still hold values.

  The README also says that the outbox stores payloads, and passes them to the relay's `publish`, without encryption.

### Patch Changes

- Updated dependencies [[`51ddb21`](https://github.com/crobinson42/lattice-cms/commit/51ddb21cb552aab9edd662a10abe5e3a0faa2a7a)]:
  - @latticecms/core@0.13.1

## 0.13.0

### Minor Changes

- [#31](https://github.com/crobinson42/lattice-cms/pull/31) [`8f2e3e3`](https://github.com/crobinson42/lattice-cms/commit/8f2e3e33296ba8b5ddbb58be79cda1682af67625) Thanks [@crobinson42](https://github.com/crobinson42)! - **Breaking** for each call to `transaction`: `work` now receives one object, `{ repos, generated, events }`, on `build()` and in both factories. Change `async ({ deals }, generated) =>` to `async ({ repos: { deals }, generated }) =>`. Most old callbacks no longer compile. Check by hand each one that uses no repos, because some still do. `Transaction<R, G, E>` has a third type, the events a use case publishes. **Breaking** too: a collection or join collection slug that starts with `_` throws.

  `events.publish(event)` in `work` publishes an app's own event with its writes. Events from `events` and from `generated` go out in the order the calls finish, and none do when `work` throws. Await each call: a publish after `work` has ended throws. With a publisher, they go out after the commit.

  **Breaking** for a missing `await`: a repo call or a generated operation that is still running when `work` ends now fails the transaction, with `a call outlived its transaction`. Reads count too. Before, a write could commit without its event, or join a retry of `work`. The transaction waits for that call to settle, however long it takes. A call that starts after `work` has ended throws and writes nothing. To fix either, await the call. A helper that is not awaited can still lose its event, if `work` ends between its write and its publish.

  **Breaking** for a caught error: a transaction can no longer commit after some failures, even when `work` catches the error. It rejects with that error, and the driver may retry on it. Let it end `work`. These are the failures:

  - A generated operation that failed after it wrote, such as a cascade that stopped partway. Its writes would commit without their events.
  - A repo write or a generated write that failed with anything but a `LatticeError`, such as a lost connection. It may have written.

  A refusal that wrote nothing, such as `NOT_FOUND` or `REFERENCED`, can still be caught. A `CONFLICT` still ends a MongoDB transaction, as before.

  `build({ events: outbox(DomainEvents) })` is new and opt-in. It stores each event in `_outbox`, in the same transaction as its write, so on a replica set or a mongos no crash between the two loses it. `OutboxRelay` in `@latticecms/store-mongo` gives each one to the app's `publish`, then deletes it. Without a relay, nothing is published.

  - Delivery is at least once, always with the same id. Order is approximate, so a projection reads its source row again or compares versions.
  - `publish` has 10 seconds. One that rejects or takes longer is tried again, forever, up to a minute apart. One that ran over can still arrive, as a repeat. An event that already failed does not stop new ones, but a retry that times out delays them by up to 10 seconds, and a backlog then moves at most 100 events for each such retry. New events that all fail hold up the ones behind them: about two a second get past by default, or one every 20 seconds if each times out.
  - One relay works at a time, under a lease. Another takes over when it stops, or within about 30 seconds of a crash.
  - Each event adds an insert, and each generated write runs in a transaction. An event must fit MongoDB's 16 MB limit, and an update's holds both `doc` and `previous`. A payload that `JSON.stringify` refuses, such as one with a bigint, fails the call and rolls back the write. Other values are stored as JSON writes them, so a `Date` becomes a string.
  - A standalone MongoDB has no transactions, so the gap stays there, and a write stays when its event cannot be stored.

  To move an app to the outbox, in this order:

  1. If `publish` sends the id, deploy subscribers that read both the old message and the new one, such as `{ id, payload }`.
  2. Run `ensure()` from a build that uses the outbox, before its first write.
  3. Start the relay.
  4. Switch `events` to the outbox.

  To go back, switch `events` to the publisher. Keep the relay and those subscribers running until `_outbox` is empty and the queue holds none of the new messages.

  In `@latticecms/store-mongo`, these fixes:

  - The migrations lease counts its safety margin and its next renewal from when a request is sent, not from the answer. It does not use a lease whose answer came too late, and its writes wait for a majority, even when the client sets `w: 1`. Without a majority, `migrate()` waits with no limit. A slow answer could let two processes run the same migration at once. It also measures time on two clocks, so setting the system clock back does not extend a lease. Setting it forward can end one early, with `LockLost`. After a process was suspended, it checks the time before it records a migration, and stops with `LockLost` when the lease is over. It checks before each run of a migration's transaction too, so the driver no longer starts `up` again after that.
  - A lease that cannot be released no longer fails a run that worked, or replaces its error. It expires instead.
  - `migrate()` reads and writes `_migrations` on the primary, with read and write concern `majority`, whatever the client sets. A stale read could run a migration again.
  - A transaction reads from the primary, whatever read preference the client sets, and so does a migration's with `transaction: true`, which also commits with a majority. MongoDB refuses any other there. The client's read concern still applies, so one set to `available` or `linearizable` still fails in a transaction. With an outbox, that is every generated write.

  `@latticecms/cli` changes only its peer ranges.

### Patch Changes

- Updated dependencies [[`8f2e3e3`](https://github.com/crobinson42/lattice-cms/commit/8f2e3e33296ba8b5ddbb58be79cda1682af67625)]:
  - @latticecms/core@0.13.0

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
