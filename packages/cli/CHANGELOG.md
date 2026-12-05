# @latticecms/cli

## 0.23.0

### Minor Changes

- [#88](https://github.com/crobinson42/lattice-cms/pull/88) [`3475c2b`](https://github.com/crobinson42/lattice-cms/commit/3475c2b7d66a1337466cfc37131333d33ba406e0) Thanks [@crobinson42](https://github.com/crobinson42)! - Takes core 0.25. The README has a "Stability" section: the cli stays on 0.x after core's 1.0.

### Patch Changes

- Updated dependencies [[`3475c2b`](https://github.com/crobinson42/lattice-cms/commit/3475c2b7d66a1337466cfc37131333d33ba406e0), [`3475c2b`](https://github.com/crobinson42/lattice-cms/commit/3475c2b7d66a1337466cfc37131333d33ba406e0)]:
  - @latticecms/core@0.25.0
  - @latticecms/store-mongo@0.26.0

## 0.22.0

### Minor Changes

- [#84](https://github.com/crobinson42/lattice-cms/pull/84) [`d51b3b8`](https://github.com/crobinson42/lattice-cms/commit/d51b3b824a92c74e3800ebf57d051e2b6b7cf133) Thanks [@crobinson42](https://github.com/crobinson42)! - **Breaking:** Lattice reserves names for generated code it may add later, so adding it is not a breaking change after 1.0. Each is now a compile error and a throw:

  - a field, tenant field or link field that starts with `_`, or is named `if`;
  - a collection slug, or a `many()` relation's `through`, that ends with `_versions`;
  - a method or relation named `upsert`.

  To migrate, rename the field, slug, method or relation. A renamed field or slug needs a migration of its stored data. Core exports `reservedSlugSuffixes`, and `lattice collection` refuses those slugs.

### Patch Changes

- Updated dependencies [[`d51b3b8`](https://github.com/crobinson42/lattice-cms/commit/d51b3b824a92c74e3800ebf57d051e2b6b7cf133)]:
  - @latticecms/core@0.24.0
  - @latticecms/store-mongo@0.25.0

## 0.21.0

### Minor Changes

- [#82](https://github.com/crobinson42/lattice-cms/pull/82) [`4661f1c`](https://github.com/crobinson42/lattice-cms/commit/4661f1c95e89718c114ed1cc28518e008e359e58) Thanks [@crobinson42](https://github.com/crobinson42)! - **Breaking:** `.collection()`'s `operations` list must be one literal. A list typed `Action[]`, or chosen with a condition, is a compile error, because its type held operations the collection does not serve, and a client compiled calls that answered `404`. To migrate, write the list inline, or declare a shared one `as const satisfies readonly Action[]`.

  `access` now takes `create`, `update` and `delete` whatever `operations` lists. Access says who may write by any path, and the list says what clients can call. A method that writes through a repo runs the write's rule with `ctx.access.scope(C, 'create', data)`, even when the collection exposes no generated `create`. That scope was `FORBIDDEN` before, because `access` could not name it. Nothing changes at runtime for an app that compiled before.

### Patch Changes

- Updated dependencies [[`4661f1c`](https://github.com/crobinson42/lattice-cms/commit/4661f1c95e89718c114ed1cc28518e008e359e58)]:
  - @latticecms/core@0.23.0
  - @latticecms/store-mongo@0.24.0

## 0.20.0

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
  - @latticecms/store-mongo@0.23.0

## 0.19.0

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
  - @latticecms/store-mongo@0.22.0

## 0.18.0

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
  - @latticecms/store-mongo@0.21.0

## 0.17.0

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
  - @latticecms/store-mongo@0.20.0

## 0.16.0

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
  - @latticecms/store-mongo@0.19.0

## 0.15.0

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
  - @latticecms/store-mongo@0.18.0

## 0.14.0

### Minor Changes

- [#66](https://github.com/crobinson42/lattice-cms/pull/66) [`93ca33f`](https://github.com/crobinson42/lattice-cms/commit/93ca33feaaed64648634218579088ba6151cce49) Thanks [@crobinson42](https://github.com/crobinson42)! - Takes `@latticecms/core` 0.16, which names an app's types in its declarations and requires `@ts-pf/*` 1.2. Neither package changes otherwise.

### Patch Changes

- Updated dependencies [[`93ca33f`](https://github.com/crobinson42/lattice-cms/commit/93ca33feaaed64648634218579088ba6151cce49), [`93ca33f`](https://github.com/crobinson42/lattice-cms/commit/93ca33feaaed64648634218579088ba6151cce49), [`93ca33f`](https://github.com/crobinson42/lattice-cms/commit/93ca33feaaed64648634218579088ba6151cce49)]:
  - @latticecms/core@0.16.0
  - @latticecms/store-mongo@0.17.0

## 0.13.0

### Minor Changes

- [#64](https://github.com/crobinson42/lattice-cms/pull/64) [`25c49c1`](https://github.com/crobinson42/lattice-cms/commit/25c49c175e226a913f62e3da8cb3949fe20efc7d) Thanks [@crobinson42](https://github.com/crobinson42)! - Takes `@latticecms/core` 0.15 and `@latticecms/store-mongo` 0.16, whose stored values follow JSON's rule for `undefined`. The cli itself does not change.

### Patch Changes

- Updated dependencies [[`25c49c1`](https://github.com/crobinson42/lattice-cms/commit/25c49c175e226a913f62e3da8cb3949fe20efc7d)]:
  - @latticecms/core@0.15.0
  - @latticecms/store-mongo@0.16.0

## 0.12.0

### Minor Changes

- [#53](https://github.com/crobinson42/lattice-cms/pull/53) [`12f3a23`](https://github.com/crobinson42/lattice-cms/commit/12f3a233232be71b40a077f40d8e301876aa4b0e) Thanks [@crobinson42](https://github.com/crobinson42)! - Takes `@latticecms/core` 0.14 and `@latticecms/store-mongo` 0.15, whose inserts leave out keys set to `undefined`. The cli itself does not change.

### Patch Changes

- Updated dependencies [[`12f3a23`](https://github.com/crobinson42/lattice-cms/commit/12f3a233232be71b40a077f40d8e301876aa4b0e)]:
  - @latticecms/core@0.14.0
  - @latticecms/store-mongo@0.15.0

## 0.11.0

### Minor Changes

- [#33](https://github.com/crobinson42/lattice-cms/pull/33) [`e488cdb`](https://github.com/crobinson42/lattice-cms/commit/e488cdb64323bb3d51cb7db9ca18a8e59eae5b8a) Thanks [@crobinson42](https://github.com/crobinson42)! - Takes `@latticecms/store-mongo` 0.14, whose store calls no longer throw the driver's errors. The cli itself does not change. `lattice migrate` can still print a failed migration's error, which can quote stored data.

### Patch Changes

- Updated dependencies [[`51ddb21`](https://github.com/crobinson42/lattice-cms/commit/51ddb21cb552aab9edd662a10abe5e3a0faa2a7a), [`e488cdb`](https://github.com/crobinson42/lattice-cms/commit/e488cdb64323bb3d51cb7db9ca18a8e59eae5b8a)]:
  - @latticecms/core@0.13.1
  - @latticecms/store-mongo@0.14.0

## 0.10.0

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
  - @latticecms/store-mongo@0.13.0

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
