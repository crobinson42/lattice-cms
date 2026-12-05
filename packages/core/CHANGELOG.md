# @latticecms/core

## 0.25.1

### Patch Changes

- [#90](https://github.com/crobinson42/lattice-cms/pull/90) [`2a38a6a`](https://github.com/crobinson42/lattice-cms/commit/2a38a6a8a7589d27b4c9b5717f7c820ecc98e68c) Thanks [@crobinson42](https://github.com/crobinson42)! - The README's "Stability" section states support windows: TypeScript versions released in about the last two years, and Node lines in active or maintenance LTS (0058).

## 0.25.0

### Minor Changes

- [#88](https://github.com/crobinson42/lattice-cms/pull/88) [`3475c2b`](https://github.com/crobinson42/lattice-cms/commit/3475c2b7d66a1337466cfc37131333d33ba406e0) Thanks [@crobinson42](https://github.com/crobinson42)! - **Breaking:** `labelOf` is no longer exported; read `Collection.label`. No app or package imported it.

  The README has a "Stability" section: what is public ahead of 1.0, and what is not. A label derived from a slug may change in a minor, so declare `label` when the words matter.

## 0.24.1

### Patch Changes

- [#85](https://github.com/crobinson42/lattice-cms/pull/85) [`fb9a54d`](https://github.com/crobinson42/lattice-cms/commit/fb9a54d56a4890236077780889ad2c2c791e82ed) Thanks [@crobinson42](https://github.com/crobinson42)! - The README no longer promises an `@hexok/authz` adapter. hexok's authz is shelved; `Access` is Lattice's own port, frozen at 1.0, and `build({ access })` takes any adapter of it.

## 0.24.0

### Minor Changes

- [#84](https://github.com/crobinson42/lattice-cms/pull/84) [`d51b3b8`](https://github.com/crobinson42/lattice-cms/commit/d51b3b824a92c74e3800ebf57d051e2b6b7cf133) Thanks [@crobinson42](https://github.com/crobinson42)! - **Breaking:** Lattice reserves names for generated code it may add later, so adding it is not a breaking change after 1.0. Each is now a compile error and a throw:

  - a field, tenant field or link field that starts with `_`, or is named `if`;
  - a collection slug, or a `many()` relation's `through`, that ends with `_versions`;
  - a method or relation named `upsert`.

  To migrate, rename the field, slug, method or relation. A renamed field or slug needs a migration of its stored data. Core exports `reservedSlugSuffixes`, and `lattice collection` refuses those slugs.

## 0.23.0

### Minor Changes

- [#82](https://github.com/crobinson42/lattice-cms/pull/82) [`4661f1c`](https://github.com/crobinson42/lattice-cms/commit/4661f1c95e89718c114ed1cc28518e008e359e58) Thanks [@crobinson42](https://github.com/crobinson42)! - **Breaking:** `.collection()`'s `operations` list must be one literal. A list typed `Action[]`, or chosen with a condition, is a compile error, because its type held operations the collection does not serve, and a client compiled calls that answered `404`. To migrate, write the list inline, or declare a shared one `as const satisfies readonly Action[]`.

  `access` now takes `create`, `update` and `delete` whatever `operations` lists. Access says who may write by any path, and the list says what clients can call. A method that writes through a repo runs the write's rule with `ctx.access.scope(C, 'create', data)`, even when the collection exposes no generated `create`. That scope was `FORBIDDEN` before, because `access` could not name it. Nothing changes at runtime for an app that compiled before.

## 0.22.0

### Minor Changes

- [#80](https://github.com/crobinson42/lattice-cms/pull/80) [`28c73c0`](https://github.com/crobinson42/lattice-cms/commit/28c73c0a4dae3d1ca3213c4e23549a142cb943ac) Thanks [@crobinson42](https://github.com/crobinson42)! - **Breaking:** the family no longer checks a use case's input. A transport parses a client's input once (HTTP, the local client and MCP), and `execute` receives the parsed value. Server code that calls `execute` directly passes its declared type, which Lattice no longer parses or checks.

  - **Fixed:** a method's input may now use transforms. Before, `z.string().transform(Number)` reached the family's guard as a number, and the guard refused it as `VALIDATION`.
  - **Migration:**
    - Server code that hands `execute` data it has not checked, such as a queue message, parses it first.
    - A transport with `validation: { input: false }` now leaves input unchecked.
  - **An override cannot tell a value a client sent from a default.** List each field no client may send in `serverFields`, and set it in the override through the generated create's third argument.

  store-mongo and cli take the new core range and change nothing else.

## 0.21.0

### Minor Changes

- [#78](https://github.com/crobinson42/lattice-cms/pull/78) [`8192e40`](https://github.com/crobinson42/lattice-cms/commit/8192e40bbd70696fe4cd180d1a40a9000fd5d39e) Thanks [@crobinson42](https://github.com/crobinson42)! - **Breaking:** core needs hexok 2.3.1, and `EventClassOf` is removed. hexok 2.3's `Event()` returns a named type, `EventClass<Token, Schema>`, which `EventClassOf` only aliased.

  To migrate:

  - Run `npm install hexok@^2.3.1` in each workspace that has it.
  - Replace `EventClassOf<Token, Schema>` from `@latticecms/core` with `EventClass<Token, Schema>` from `hexok`.

  `CollectionEvent` is now a hexok `EventClass`. An app's declarations shrink: in core's 17-collection fixture, a catalog of 85 events went from 466 KB to 57 KB.

  store-mongo's hexok peer is `^2.3.1` too, matching core's. store-mongo and cli otherwise take the new core range and change nothing.

## 0.20.0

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

## 0.19.0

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

## 0.18.0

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

## 0.17.0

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

## 0.16.0

### Minor Changes

- [#66](https://github.com/crobinson42/lattice-cms/pull/66) [`93ca33f`](https://github.com/crobinson42/lattice-cms/commit/93ca33feaaed64648634218579088ba6151cce49) Thanks [@crobinson42](https://github.com/crobinson42)! - **Breaking:** `ReadUseCase` is no longer exported. An app's declarations now name the types it holds, so a larger app emits its `.d.ts` with no annotation.

  - **Newly exported types.**
    - `Built`, `UseCases` and `Repos`: what `build()` returns, its `useCases`, and its `repos`.
    - `CollectionEvent<Write, Slug, Shape, Tenant>`: a collection's `created`, `updated` or `deleted` event class. `Collection.events` is typed with it, and its `created`, `updated` and `deleted` keys are now `readonly`.
    - `EventClassOf<Token, Schema>`: the class hexok's `Event()` returns. hexok does not name it.

    A declaration file now names these types instead of spelling out every collection. `app.contract` is `Contract<E, D>` itself once every ref resolves.

  - **Measured** on an app of 17 collections with 85 events and one catalog, `skipLibCheck` off:
    - `app.d.ts` went from 1,246 KB to 101 KB. Its exports are the definition, the contract, the built app, its router, its use cases, its repos and one populating read.
    - the catalog's `.d.ts` went from 1,986 KB to 466 KB.

    `npm run declarations` in core runs this check in CI.

  - **What replaces `ReadUseCase`.** A populating read in `useCases` keeps its type: `execute` is generic in the `populate` list. Its result is typed with `ExpandResult` from `@ts-pf/contract`.

  To migrate, take a read's type from the use cases instead of naming `ReadUseCase`:

  ```ts
  // before
  import type { ReadUseCase } from "@latticecms/core";
  type FindDeals = ReadUseCase<
    (typeof contract)["deals"]["find"],
    FamilyContext<Actor>
  >;

  // after
  type FindDeals = CrmApp["useCases"]["deals"]["find"];
  ```

  An app that annotated its contract, its built app or its catalog only to emit declarations can drop those annotations.

- [#66](https://github.com/crobinson42/lattice-cms/pull/66) [`93ca33f`](https://github.com/crobinson42/lattice-cms/commit/93ca33feaaed64648634218579088ba6151cce49) Thanks [@crobinson42](https://github.com/crobinson42)! - **Breaking:** core's `@ts-pf/*` peers require `^1.2.0`, the release that exports `ExpandResult` and `ExpandedOutput`. To migrate, raise every `@ts-pf/*` package in the app to 1.2.0 together.

## 0.15.0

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

## 0.14.2

### Patch Changes

- [#61](https://github.com/crobinson42/lattice-cms/pull/61) [`a4dfa52`](https://github.com/crobinson42/lattice-cms/commit/a4dfa52f0dc04cd69ac89df3bd63c0370454aa46) Thanks [@crobinson42](https://github.com/crobinson42)! - A failed procedure or use case span no longer records an exception event. The event carried the error's message and stack, which can quote a value, such as a driver error's duplicate key or an app error that interpolates input, and any OpenTelemetry exporter shipped it. The span keeps status ERROR, `error.type` and `lattice.outcome: 'failed'`, as store-mongo's spans already do. The log line still carries the error.

## 0.14.1

### Patch Changes

- [#55](https://github.com/crobinson42/lattice-cms/pull/55) [`b194c0d`](https://github.com/crobinson42/lattice-cms/commit/b194c0d9a06de6219a8a65f3d71076cce5dc9c8c) Thanks [@crobinson42](https://github.com/crobinson42)! - Fix: core no longer reads its `package.json` when it loads. A server bundle that inlines core, as Vite's SSR build does with a package it cannot resolve from the app's root, threw `Cannot find module '../package.json'` at load. The tracer still names the package's version.

  The README has a new Upgrading section: upgrade core, store-mongo and the cli in one `npm install`, then check for one copy of core with `npm ls @latticecms/core --parseable --all`. In an npm workspace, raising the ranges by hand can leave a copy of core in each workspace. A server bundle that inlines core must also inline every package that imports it, such as store-mongo.

## 0.14.0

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

## 0.13.7

### Patch Changes

- [#46](https://github.com/crobinson42/lattice-cms/pull/46) [`7a8f755`](https://github.com/crobinson42/lattice-cms/commit/7a8f755e8920362797e8bbcf2865838d71ee88e4) Thanks [@crobinson42](https://github.com/crobinson42)! - Docs only. Do not use a number from `next` outside the database until its transaction commits: after a rollback, another call can get it. On MongoDB, a failover can undo any write or commit that no majority has confirmed, a `next` included.

  If your app uses the upload recipe on MongoDB, set write concern `majority` on every client that writes its rows, even if you run no cleanup jobs. Otherwise, failovers and repeated calls to `confirm` can leave a ready row whose file was deleted.

  Also check the job that deletes objects, and how you erase files for good:

  - Count the rows for each key. Do not look up many keys with one `find`, which returns 20 rows by default.
  - On MongoDB, an ordinary read can see a removal that a failover can still undo. Count in a transaction, through the `repos` that `work` receives, on a store with read and write concern `majority`, even if the job writes no rows. Delete the object only after the transaction resolves with 0.
  - Before you erase an object that no row names, check the same way, and check that it is at least a day old.
  - Follow the README's new rule for giving rows the keys of old objects.

  The README also says what to do when the answer to `confirm` is lost. On MongoDB, a failover can also undo a ready file that `get` returns, unless its store has read concern `majority`.

## 0.13.6

### Patch Changes

- [#44](https://github.com/crobinson42/lattice-cms/pull/44) [`73f9468`](https://github.com/crobinson42/lattice-cms/commit/73f9468f72d058aa7dac1811eb33f80b89845e6e) Thanks [@crobinson42](https://github.com/crobinson42)! - Docs only. The `CollectionStore` port says that calls on a transaction's store may be made together, the first ones too. Core already makes some calls together. A store whose database cannot run them together runs them one at a time, as `MongoStore` now does. The README also says not to change a call's arguments until it settles.

  The upload recipe has a new rule: `copy` throws if its result has no ETag. S3 can answer 200 with an error in the body, and the AWS SDK can miss it.

## 0.13.5

### Patch Changes

- [#42](https://github.com/crobinson42/lattice-cms/pull/42) [`a84c9d9`](https://github.com/crobinson42/lattice-cms/commit/a84c9d91f5b1059ee0d6dd6c1a4a07b2129de8c2) Thanks [@crobinson42](https://github.com/crobinson42)! - Docs only. `operations` does change one kind of scope, and the README now says so. With the default access, `ctx.access.scope()` for a `create`, `update` or `delete` that `operations` leaves out is `FORBIDDEN`, because `access` cannot name that write. A `read` scope is unchanged. In a method, use the scope of the method's own name. No code changed, only comments.

## 0.13.4

### Patch Changes

- [#40](https://github.com/crobinson42/lattice-cms/pull/40) [`01c1eff`](https://github.com/crobinson42/lattice-cms/commit/01c1effe576e52749b1ea0fb540c7c0cdd0ca52a) Thanks [@crobinson42](https://github.com/crobinson42)! - Docs only. In the upload recipe, the storage adapter's `copy` must send one request that nothing retries. The AWS SDK retries by default, and a late first attempt can change a copy after it was checked. Give `copy` its own client with `maxAttempts: 1`, and without `retryStrategy` or `followRegionRedirects`. If `copy` throws, do not use its key again. A brief storage error then fails `confirm`, and the client can call it again. An app that already uses the recipe should check its adapter. Only erasing a file for good names a version, with its own credentials: the cleanup jobs and `remove` never do. After a restore, keep the outbox relay, and handlers that delete files or rows, stopped until you deal with queued and failed events and a restored `_outbox`.

## 0.13.3

### Patch Changes

- [#37](https://github.com/crobinson42/lattice-cms/pull/37) [`72a74a3`](https://github.com/crobinson42/lattice-cms/commit/72a74a3dac94e9408112ebaca5f06d659ce890c1) Thanks [@crobinson42](https://github.com/crobinson42)! - Docs only. The README and the agent skill said that an outbox event's id cannot reach its handler. It can: the app's subscriber passes it as a second argument, and the handler declares it as optional, `handle(event, delivery?: { id: string })`. An id from the event's own data is still the first choice.

- [#39](https://github.com/crobinson42/lattice-cms/pull/39) [`fdcacc9`](https://github.com/crobinson42/lattice-cms/commit/fdcacc96bd67a23de6066393b0c4968437f2a7be) Thanks [@crobinson42](https://github.com/crobinson42)! - Docs only. The upload recipe's cleanup rules now say to give each database its own bucket, a restored copy included: in a shared bucket, each one's job can delete the other's files. The job that deletes objects is now optional, and only for a versioned bucket, since it can delete files whose rows are lost or out of date. If rows are lost or wrong, or before a restore in place, or as a copy that may replace the database, stop everything that deletes, lifecycle rules included. These rules are not a full restore procedure. There is also a rule for erasing a file for good. The recipe also covers how to sign a file's size, why a conditional PUT is no substitute for the copy, the AWS SDK's checksum setting, images shown inline, and apps that accept any file type.

  A handler that gets an outbox event's id needs a subscriber type with the second argument. If handlers share a dedupe store, its key needs the handler's token.

## 0.13.2

### Patch Changes

- [#35](https://github.com/crobinson42/lattice-cms/pull/35) [`c9eb793`](https://github.com/crobinson42/lattice-cms/commit/c9eb7937909ab016c763ab29c099271f4ffcde91) Thanks [@crobinson42](https://github.com/crobinson42)! - The README has two more recipes. "Mounting beside other routers" says which routers `build().app` nests in, and how handlers share prefixes. "A method that takes a file" has presigned uploads and small files in a method's input. `confirm` checks a copy that the client cannot change, and a download takes its extension from the checked type. The agent skill points to it. No code changed.

## 0.13.1

### Patch Changes

- [#33](https://github.com/crobinson42/lattice-cms/pull/33) [`51ddb21`](https://github.com/crobinson42/lattice-cms/commit/51ddb21cb552aab9edd662a10abe5e3a0faa2a7a) Thanks [@crobinson42](https://github.com/crobinson42)! - Docs only. The `CollectionStore` docs say that an error a store throws carries no stored or queried value, so a store written by hand must not throw its driver's own errors. The outbox section says that payloads are stored as plain JSON, and to leave an event that carries a secret out of the outbox's catalog. Its migration steps now cover an app's own publishes, and say that `publish` can send the payload alone. They also say that the relay's `publish` gets an event's token, not its key in the catalog. If an app's topics are the keys and a token differs from its key, map it to the key, or first deploy subscribers that read both topics. Otherwise the subscribers miss those events.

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

## 0.12.0

### Minor Changes

- [#29](https://github.com/crobinson42/lattice-cms/pull/29) [`83b08dc`](https://github.com/crobinson42/lattice-cms/commit/83b08dc295ac5bea5df25ce9d479805518ab20d2) Thanks [@crobinson42](https://github.com/crobinson42)! - **Breaking** for a hand-written `CollectionStore` adapter or a hand-written `Repo`: each needs `next`. An adapter adds `next(sequence, tenantId?)`, which adds one to the counter of that pair and returns it, 1 the first time. The conformance suite has its cases. A fake `Repo` adds `next(field, scope)`.

  `collection(slug, { serverFields: ['number'] })` names fields only the server writes. They are not in create or update input, and one a client sends is dropped. Clients still read, filter and sort by them, and repos still write them. A schema default, an override of create, `beforeChange` or a repo write sets one. An override gives values as the generated create's third argument: `generated.tickets.create(ctx, input, { number })`. Do not spread them into `input`, which can be the caller's raw object. `.collection()` throws when it exposes create and nothing could set a required server field. On a collection with server fields, create checks the whole document after `beforeChange`, and a missing or invalid server field is a plain `Error`. `C.clientInput` is create's input. An override that asks for create's scope parses `input` with it once, and gives that data to `ctx.access.scope(C, 'create', data)` and to the generated create.

  `repos.tickets.next('number', scope)` counts up a server field's numbers: 1, 2 and so on, for each tenant. Calls at the same time get different numbers, and in a transaction a rollback gives the number back. Every insert must take its number from `next`, seeds and tests included. Keep a unique index on the tenant field and the number. The core README has the recipe, "Numbering documents". It replaces the one that read the highest number and tried again on `CONFLICT`.

  When you list a field that clients send today, their types lose it and the server drops it, so change those clients first. Before you add a required server field, add a migration that fills it on stored documents. `@latticecms/store-mongo` keeps the counters in `_sequences`. When documents already have numbers, start the counters with a migration, with no writes to the app while it runs. Its README shows one.

  `@latticecms/cli` changes only its peer ranges.

## 0.11.0

### Minor Changes

- [#27](https://github.com/crobinson42/lattice-cms/pull/27) [`3c9224b`](https://github.com/crobinson42/lattice-cms/commit/3c9224b2311af298f682c0b173cc97ae95e5f278) Thanks [@crobinson42](https://github.com/crobinson42)! - `.collection(C, { operations: ['find', 'get'] })` exposes only the generated operations it lists. One left out is not in the contract, `useCases`, the catalog, OpenAPI, MCP or the admin, and over HTTP it is the same `404` as an unknown procedure. `[]` exposes only the methods, and a collection with no methods either has no slice. A relation's `list` is exposed with `get`, and its `set` with `update`. `access` takes only the listed writes, the methods, and always `read`. Overriding an operation that is left out is a compile error and a throw. Repos, scopes, refs, population, `onDelete`, events and methods do not change. Leave `operations` out to expose all seven, as before.

  Leaving an operation out removes its types, such as `Contract['notes']['get']`, and turns its `FORBIDDEN` into a `404`. Before you leave one out, change any client that calls it or uses its types. The core README says what to use instead, and how to test access without `find`. `Action`, the name of a generated operation, is exported, so that an app's declarations can name it.

  `@latticecms/store-mongo` and `@latticecms/cli` change only their `@latticecms/core` peer range.

## 0.10.1

### Patch Changes

- [#25](https://github.com/crobinson42/lattice-cms/pull/25) [`15dd4fa`](https://github.com/crobinson42/lattice-cms/commit/15dd4fa24f582062821e2ec23e87239899bde99b) Thanks [@crobinson42](https://github.com/crobinson42)! - `Where` costs TypeScript less to check, and its types are unchanged. Core's own check drops from 533k type instantiations to 458k.

- [#25](https://github.com/crobinson42/lattice-cms/pull/25) [`fc30962`](https://github.com/crobinson42/lattice-cms/commit/fc30962409b68597fac8007597c9d9b3ac5fd274) Thanks [@crobinson42](https://github.com/crobinson42)! - The npm package includes `CHANGELOG.md`, so a release's migration steps come with it.

## 0.10.0

### Minor Changes

- [#22](https://github.com/crobinson42/lattice-cms/pull/22) [`9791bf7`](https://github.com/crobinson42/lattice-cms/commit/9791bf764817ffedfff85a71fbd4edc8d7614283) Thanks [@crobinson42](https://github.com/crobinson42)! - **Breaking.** `family({ tenantOf })` is a map keyed by tenant field, so an app can have more than one kind of tenant. Wrap the function under the name your collections give as `tenant`:

  ```ts
  // before
  tenantOf: (actor) => actor.organizationId,
  // after
  tenantOf: { organizationId: (actor) => actor.organizationId },
  ```

  - A collection whose tenant field has no entry is a compile error and a throw. Code that called `AppUseCase.tenantOf(actor)` calls `AppUseCase.tenantOf.organizationId?.(actor)`. `Family`'s second type parameter is now the map's keys, in place of a boolean.
  - An entry may return `tenancy.none`, for an actor with no tenant of that kind, such as an anonymous one. Every valid call on that field's collections is `FORBIDDEN`, before any access function runs. Code that calls an entry itself must handle `tenancy.none` in its return value. The README has an "Anonymous reads" recipe.
  - A `tenancy.bypass` covers only its own field's collections.
  - Log lines and use case spans carry the tenant of the call's own collection. A call on a global collection no longer logs `tenantId` or `tenancy`, so check any dashboard or alert that reads them there.
  - `onDelete` still stays inside the parent's tenant. A `cascade` or `nullify` between collections with different tenant fields now throws at `build()`, for a `many()` target too. If two names mean one kind of tenant, such as `organizationId` and `orgId`, use one name in both collections and rename the stored field, as below. Otherwise, use `restrict` and handle `<parent>.deleted`. `restrict` there counts only rows whose tenant id equals the parent's. Between two kinds of tenant it counts none if their ids never share a value, and the delete leaves the refs dangling. If they can share one, another tenant's row can block the delete.
  - A cascade from a tenanted collection to a global one, directly or through other global ones, now throws at `build()` if any tenanted collection refers to that global one, whatever that ref's `onDelete`. Before, such a delete could delete or change another tenant's rows, or reveal them in a `REFERENCED`. Give each global collection on the path a tenant, as below, or do not cascade along it. The check reads the declared refs, not access or overrides.
  - A cascade from a global document now fails when it reaches a tenanted document whose tenant is missing or not a string, if a tenanted collection refers to that document's collection. Before, the next `onDelete` steps reached every tenant's rows. Give such rows their tenant in a migration, and the rows of their `many()` relations' `through` collections too.

  Both migrations below also cover the `through` collection of each of the collection's `many()` relations, because join rows store the parent's tenant. A join row left behind is invisible: its relation lists nothing, and deleting a tenanted document skips it.

  Do not use `transaction: true` for them: MongoDB refuses to drop an index in a transaction. So a migration can stop partway and run again. Make each step safe to repeat, and skip a collection or an index that does not exist. On a new database none do, because migrations run before `ensure()`.

  To rename a tenant field:

  1. Stop every instance of the old version. It cannot see renamed rows, and it would write more under the old name.
  2. In a migration, drop the indexes on the old name first. While a unique one remains, renamed rows lose that part of its key, so two tenants' rows can clash and stop the rename partway.
  3. In the same migration, rename the field on the rows that have the old one. First check that none of those rows also has a field with the new name: `$rename` overwrites it. Then check that no row still has the old one.
  4. Run `ensure()`, which creates the new indexes, then start the new version.

  A global collection can take a tenant only if each of its documents belongs to one tenant. To find out, follow the refs to and from each document, join rows and other global documents included. Do not follow a ref to a document whose collection stays global, such as a shared tag. If a document or join row of such a collection refers to this one, decide by hand whether tenants share it. If the refs lead to more than one tenant, or your app shares the document in another way, do not give its collection a tenant: do not cascade to it instead, which needs no migration. To give a collection a tenant:

  1. Stop every instance of the old version. It would write rows with no tenant. Then look for shared documents again.
  2. In a migration, drop the unique indexes without the tenant field. `ensure()` never drops an index, so they would still clash across tenants.
  3. In the same migration, set the tenant on every row. Do not change its refs, so a second run finds the same tenant. Decide by hand about a row that no ref ties to a tenant.
  4. At the end of the same migration, check two things, and throw if either fails. Every row has a non-empty string as its tenant, `through` rows too. And every ref to or from those rows that joins two collections with the same tenant field, and whose target exists, points at a row in the same tenant. If this finds a shared document, remove every tenant this migration set, `through` rows too, before you keep that collection global.
  5. Run `ensure()`, then start the new version.

  The README and the agent skill say that core runs on Node only, and how a browser bundle imports it. The README also says that a write through `repos` publishes no event.

## 0.9.0

### Minor Changes

- [#20](https://github.com/crobinson42/lattice-cms/pull/20) [`9df6bfe`](https://github.com/crobinson42/lattice-cms/commit/9df6bfeba4f3791d6f0ca9db352a649f859cab1a) Thanks [@crobinson42](https://github.com/crobinson42)! - Every collection gets a generated `countBy({ field, where?, limit? })`. It returns `{ groups: { key, count }[], more }`: how many matching documents hold each value of a string, number, enum, boolean or array field, in one query. It runs `read` access and the tenant clause, as `count` does. `Repo.countBy` types each key from the field. `CollectionStore` gains `countBy`, so a custom store adapter must implement it; the conformance cases check it. `GroupableField` is exported.

  `Repo.find` and `Repo.countBy` throw on a `limit` that is not a positive integer, which stores handled differently.

## 0.8.1

### Patch Changes

- [#18](https://github.com/crobinson42/lattice-cms/pull/18) [`9b59674`](https://github.com/crobinson42/lattice-cms/commit/9b59674fb4506891286e68e36c865ff5933e49ee) Thanks [@crobinson42](https://github.com/crobinson42)! - `.collection()` accepts an access function that is an app's generic helper's call, such as `allow<W>(...)`, beside `methods`. Before, it reported each method as having no access function, and a plain arrow beside it lost its `actor` type. The README narrows a populated ref on a system field, `'createdAt' in post.authorId`, which works for every collection.

## 0.8.0

### Minor Changes

- [#16](https://github.com/crobinson42/lattice-cms/pull/16) [`8377030`](https://github.com/crobinson42/lattice-cms/commit/83770309d782eb1241bd920a9120b5b19a3eb540) Thanks [@crobinson42](https://github.com/crobinson42)! - **Breaking.** On a tenanted collection, a unique index must include the tenant field. Leaving it out is now a compile error and a throw in `collection()`, because such an index clashes across tenants, and its `CONFLICT` tells one tenant what another holds. To migrate, add the tenant field to the index, such as `{ organizationId: 1, email: 1 }`. Then write a migration that drops the old index, and run it before `ensure()`. Non-unique indexes are unchanged.

  A client's `CONFLICT` now leaves out the collection's tenant field, which the client cannot change, unless it is the index's only field. Server code that catches the `LatticeError` still gets every field.

  `build()` returns `clientError(error)`: the ts-pf error the procedures send for a `LatticeError`, or undefined for any other. An app's own router, such as sign-in, throws it from a middleware, so it answers as `/rpc` does. Core exports `latticeErrors`, the declared errors with their statuses, for that router's `.errors()`.

  MemoryStore's `ensure()` error for an index with other options now says to drop the old index in a migration.

## 0.7.0

### Minor Changes

- [#14](https://github.com/crobinson42/lattice-cms/pull/14) [`c6e37ed`](https://github.com/crobinson42/lattice-cms/commit/c6e37ed3edbd40b28f02170fc98325551e1c85f9) Thanks [@crobinson42](https://github.com/crobinson42)! - A unique index takes `present: ['emails']`: it covers only rows where each listed field has a value, not missing or null, and for an array, an element that is neither null nor an array. Two contacts without emails, or two rows whose optional `externalId` is unset, no longer clash. `collection()` throws when `present` is on an index that is not unique, is empty, or names a field outside the index. `MemoryStore` enforces it. A declared index with `present` does not stand in for a ref's lookup index, since MongoDB does not use it for the lookup. When it has exactly the lookup's keys, the lookup index adds `id`.

  A custom `CollectionStore` should honor `Index.present` in `ensure`. One that ignores it enforces the index on every row, as before.

## 0.6.0

### Minor Changes

- [#12](https://github.com/crobinson42/lattice-cms/pull/12) [`d2badf8`](https://github.com/crobinson42/lattice-cms/commit/d2badf86801fe4b6a31300035556f9b3c2e9a959) Thanks [@crobinson42](https://github.com/crobinson42)! - `CONFLICT` data gains `fields`: the clashing unique index's fields as declared, tenant field included, `['id']` when the id exists, or `[]` when the store cannot tell. An app tells the user which value is taken without another query. The message is now "A document with the same unique key already exists".

  `MemoryStore` matches MongoDB more closely:

  - An index over an array keys each element, so two documents that share one element clash on a unique index, and two empty arrays clash. An index refuses a document with two array fields, as MongoDB does.
  - `work` receives a store of its own, as MongoDB binds calls to a session. A `transaction` on that store joins the outer one. A call on the root store from inside `work` does not join, and a rollback keeps it.
  - Transactions run one at a time. One that started while another ran used to join it, so the first one's rollback dropped the second's writes. A rollback now undoes only the transaction's own writes and indexes.
  - `remove` returns a copy, as every other call does, so changing it cannot change what a rollback restores.
  - A `CONFLICT` inside a transaction aborts it, as on MongoDB. A later call in it, or the commit, throws with an explanation. On MongoDB, catching the `CONFLICT` and carrying on makes the driver retry `work` until it times out. The core README shows how to run the transaction again.

  **Breaking**:

  - A custom `CollectionStore` must pass `fields` when it throws `CONFLICT`: `LatticeError.CONFLICT({ collection, id, fields: ['id'] })`.
  - A test that matches `CONFLICT`'s data or message exactly must expect the new shape.
  - On `MemoryStore`, code that catches a `CONFLICT` inside a transaction and carries on now throws. Run the transaction again instead, as the core README shows.
  - On `MemoryStore`, a write that shares one array element with another row, or has two array fields in one index, now rejects. Fix the data or the index, as MongoDB would require.
  - On `MemoryStore`, `work` that awaits a transaction started after it, outside its own async context, now waits forever. Do the work on the store `work` receives.
  - On `MemoryStore`, a call on the root store inside `work` no longer joins the transaction, and a call on `work`'s store after the transaction ends throws. Use the store `work` receives, only while `work` runs.

## 0.5.0

### Minor Changes

- [#10](https://github.com/crobinson42/lattice-cms/pull/10) [`fc7e0e3`](https://github.com/crobinson42/lattice-cms/commit/fc7e0e3a63ad23e092496e93312ab5f5e9600654) Thanks [@crobinson42](https://github.com/crobinson42)! - In the overrides factory, `transaction`'s `work` also receives `generated`, bound to the transaction: `transaction(async (repos, generated) => …)`. An override runs the generated operation and its own repo writes as one unit. The generated operations' events are held until the commit and published after it, so a rollback publishes nothing and a retried attempt publishes once. `Transaction<R, G>` names the generated operations a use case calls; `G` defaults to none.

  **Breaking**, for code that implements a `Transaction` itself, such as a test fake: `work` now takes a second argument. Code that calls `transaction` is unchanged.

  ```ts
  // before
  const transaction: Transaction<Repos> = (work) => work(repos);
  // after
  const transaction: Transaction<Repos> = (work) => work(repos, {});
  ```

## 0.4.0

### Minor Changes

- [#8](https://github.com/crobinson42/lattice-cms/pull/8) [`ceaf8a6`](https://github.com/crobinson42/lattice-cms/commit/ceaf8a6bb9f3fe2056d02e217e3c4c9a6c4d018f) Thanks [@crobinson42](https://github.com/crobinson42)! - Repo writes take a condition, and an insert takes an id.

  - `repo.update(id, patch, scope, { if })` and `repo.remove(id, scope, { if })` write only when the row meets the `if` `Where`. The store checks it in the same call as the write, so a check and its write cannot race. A row that fails it is left alone, and the call returns null, as a missing row does.
  - `repo.insert(data, scope, { id })` stores the row under the given id, such as a projection that shares its source's id. An existing id is `CONFLICT`.
  - **Breaking:** a repo checks each `Where` it takes, in `find`, `count` and `if`, at runtime, as an access answer is checked. An undefined operand, a field key or `and`/`or` that is present but `undefined`, or a field with no operator now throws an `Error` that names the path. Before, the clause was dropped, which widened the query. To migrate, leave the key out instead of setting it to `undefined`:

    ```ts
    // before: throws now when status is undefined
    repo.find(
      { where: { status: status ? { eq: status } : undefined } },
      scope,
    );
    // after
    repo.find({ where: status ? { status: { eq: status } } : {} }, scope);
    ```

- [#8](https://github.com/crobinson42/lattice-cms/pull/8) [`ceaf8a6`](https://github.com/crobinson42/lattice-cms/commit/ceaf8a6bb9f3fe2056d02e217e3c4c9a6c4d018f) Thanks [@crobinson42](https://github.com/crobinson42)! - `transaction(async (repos) => …)` runs repo writes as one store transaction. It is on `build()` and in the methods and overrides factories' wiring, beside `repos`. The work receives repos bound to the transaction, and `transaction` resolves to what it returns. `Transaction<R>` is exported, so a use case's dependency names only the repos it uses. Repos publish no events: publish after the transaction resolves.

## 0.3.1

### Patch Changes

- [#6](https://github.com/crobinson42/lattice-cms/pull/6) [`9cdb04e`](https://github.com/crobinson42/lattice-cms/commit/9cdb04ee71bd8f9e81e1cac8a444b490ad359491) Thanks [@crobinson42](https://github.com/crobinson42)! - An access `Where` fails closed. Lattice checks each one at runtime, from an access function or a `build({ access })` adapter, before the query runs. These throw an `Error` that names the path:

  - an undefined operand;
  - a field key whose value is `undefined` (leave the key out instead);
  - a field with no operator, such as `{ ownerId: {} }`;
  - an unknown field or operator;
  - an operand of the wrong type.

  Before, an undefined operand dropped its clause and widened the filter: `{ organizationId: { eq: actor.orgId } }` with no `orgId` read every row. An empty `or` is allowed and matches nothing. An empty `and` matches every row.

  `tenancy.scope(C, tenantId)` throws when `tenantId` is not a non-empty string, as `tenantOf`'s answer does.

## 0.3.0

### Minor Changes

- [#4](https://github.com/crobinson42/lattice-cms/pull/4) [`66d2468`](https://github.com/crobinson42/lattice-cms/commit/66d246810820613c55450be4e8ff5129265b69af) Thanks [@crobinson42](https://github.com/crobinson42)! - `Where` gains `nhas` on arrays of strings, numbers or enum values: it matches an array with no element equal to its value. A missing or null array has none, so `nhas` matches it; add `exists: true` to require the array. It lets an access function refuse by membership, such as `{ blockedOrgIds: { nhas: actor.orgId } }`, inside the query.

  For store adapters: `FieldOps` has `nhas`, and the conformance suite has cases for it.

  `has` and `nhas` refuse a null operand with `VALIDATION`, even when the array's element schema allows null. Mongo matches a missing array with `has: null`, the reverse of "a missing array has no elements".

## 0.2.0

### Minor Changes

- [#2](https://github.com/crobinson42/lattice-cms/pull/2) [`74c37fe`](https://github.com/crobinson42/lattice-cms/commit/74c37fe5e237f0918de593cb358b7b4da0861a3d) Thanks [@crobinson42](https://github.com/crobinson42)! - `sort` takes optional and nullable string, number and enum fields. A document with no value, missing or null, comes after every document with one, ascending or descending, and documents with no value order by the remaining keys, then `id`. The cursor records a missing value as `null`, so pages stay stable across the boundary.

  For store adapters: `FindQuery` has a new required `optional`, the sort fields a document may lack, and `orderOf(sort, optional)` takes it. Each `Order` key says whether it is optional, and `after`, `encodeCursor` and the new `cursorValues` handle a missing value. The conformance suite has cases for it.

- [#2](https://github.com/crobinson42/lattice-cms/pull/2) [`03059f7`](https://github.com/crobinson42/lattice-cms/commit/03059f79c707c3e71ba2f507d38f6c2611cf797e) Thanks [@crobinson42](https://github.com/crobinson42)! - An override can call the generated operation it replaces. `build()`'s overrides factory receives `generated` beside `repos`, holding only the overridden operations: `generated.<slug>.<operation>(ctx, input)`, and `generated.<slug>.<relation>.<op>` for a relation, runs that operation's body: the input parse, the access scope, hooks, the store write and its events. It runs no guards, logging or spans, which the override's own use case has run, so each runs once. Each body checks what its own action needs (create's access, withheld fields, populate keys), so calling one from another operation's override skips nothing. An override that adds a rule checks the input, then returns `generated`. Core exports `CreateInput<C>` and `UpdateInput<C>`, the inputs of create and update, for the override's `execute`. An override of create now hands its access function the create-parsed data, with defaults applied, as the generated create does; before, it received the override's raw input.

- [#2](https://github.com/crobinson42/lattice-cms/pull/2) [`e3fb0eb`](https://github.com/crobinson42/lattice-cms/commit/e3fb0ebe5e4bdb5268306b0e3f50f105977fbc90) Thanks [@crobinson42](https://github.com/crobinson42)! - `ref()` refuses an empty id with `VALIDATION` at its path, "Choose the company" in words from the slug's label, or "Choose one" when the label has no singular core can find. A required ref no longer needs `.min(1)`. A ref's JSON Schema says `minLength: 1`.

### Patch Changes

- [#2](https://github.com/crobinson42/lattice-cms/pull/2) [`94d5203`](https://github.com/crobinson42/lattice-cms/commit/94d5203d35bb7109b415da436c6b7c48cb930509) Thanks [@crobinson42](https://github.com/crobinson42)! - Requires hexok 2.2.8 as a peer, which fixes `family()`'s statics check: a collection's first hand-written use case no longer costs an app about 38k type instantiations.

- [#2](https://github.com/crobinson42/lattice-cms/pull/2) [`1fb7e25`](https://github.com/crobinson42/lattice-cms/commit/1fb7e2508b8ab2832e92759a0da64ec96845b828) Thanks [@crobinson42](https://github.com/crobinson42)! - A collection whose schema has an object-level `.refine()` now builds with refs and maskable fields. Its output schemas are built from the schema's fields, so they no longer carry the refinement, which Zod 4 refused to extend for populated reads and masked fields. The refine still checks create, and the merged document of an update.

## 0.1.0

### Minor Changes

- [`355f2b5`](https://github.com/crobinson42/lattice-cms/commit/355f2b5d9ec18ccd637d861abc5639ea036e7ae2) Thanks [@crobinson42](https://github.com/crobinson42)! - First release. Collections that compile into hexok use cases, hexok event classes and a ts-pf contract. Every generated piece is a real hexok `UseCase`, `Event`, `Errors` and `Port`, and a real ts-pf `router`, so a hand-written one can take its place with the same types.

  - `collection()`: a Zod schema with a slug, an optional `label`, `beforeChange` and `afterRead` hooks, declared indexes, refs with `onDelete` (`restrict`, `cascade`, `nullify`), `many()` relations through a derived join collection, and maskable fields. Each collection derives its `created`, `updated` and `deleted` event classes.
  - `family()`: the app's one hexok use case family. It parses the actor once, checks input and access before every `execute`, writes one log line per call, and gives each call its tenant through `tenantOf`, or a read-only bypass. A use case's `input` and `output` take any Zod schema.
  - `framework()` and `.collection()`: a typed ts-pf contract with `find`, `count`, `get`, `create`, `update` and `delete` per collection, `list` and `set` per relation, and the app's overrides and methods. A client needs no annotations. A method declares `summary` and `effect` statics; an override keeps the operation's.
  - `update` takes a patch: a field left out keeps its value, and `null` clears an optional field. The merged document is validated with the whole schema. A delete a reference restricts is `REFERENCED`, naming what refers to the document, and the relation when it is a `many()` relation's link.
  - `build()`: the implemented router, the use cases, a typed `Repo` per collection, `onError` for `FetchHandler`, `context()` for direct calls, and `ensure()` for indexes.
  - Access is a filter in every query, through the `Access` port. Tenancy is a filter on every call. Population is typed per call through ts-pf's expandable outputs; a document the caller may not read is `Withheld`. Field masking decides per actor which maskable fields a client receives, and refuses a query on a withheld one, or an update of it.
  - The catalog describes the app to clients such as `@latticecms/admin`: each procedure's summary (naming the collection by its label), MCP effect and `lattice` meta (`LatticeMeta`), and `x-lattice-ref`, `x-lattice-maskable` and `x-lattice-tenant` in its JSON Schema. A sort is an enum of the keys a collection can sort by. `@ts-pf/openapi`, `@ts-pf/codegen` and `@ts-pf/mcp` describe the app with no code.
  - OpenTelemetry spans for each procedure and each use case, through `@opentelemetry/api`.
  - `MemoryStore`, the `CollectionStore` port, and `@latticecms/core/store` and `@latticecms/core/store/conformance` for store adapters.
  - For tools such as `@latticecms/cli`: `labelOf(slug)`, `reservedNames` and `reservedFields`.
  - The `lattice` agent skill, in `skills/lattice`: the steps from a collection to an override, and a reference per concept, each quoting the crm. `npx skills experimental_sync -y -r` links it.

  Install the peers in the app, so it and Lattice share one copy of each: `npm install @latticecms/core hexok@^2 @ts-pf/contract@^1 @ts-pf/protocol@^1 @ts-pf/server@^1 @ts-pf/docs@^1 @ts-pf/mcp@^1 zod@^4 @hexok/logger@^0.2 @opentelemetry/api@^1`. See the [README](./README.md#install).

  Known limits, listed in [architecture.md](../../docs/architecture.md#known-limits):

  - No `@hexok/authz` adapter for `Access` yet. Authentication is the app's, at its edge.
  - No file uploads yet.
  - A collection cannot relate to itself with `many()`. `restrict` counts soft-deleted children. Population is one level deep, and `find` populates refs only.
  - `Repo.update` writes its patch without re-validating the merged document.
  - One store serves every collection. `MemoryStore.transaction` does not isolate calls made outside `work`.
  - A field rule sees the actor, not the row.
  - A use-case span cannot parent its store calls until hexok has a hook around `execute`.
