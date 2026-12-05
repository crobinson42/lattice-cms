# Phase 5: 1.0

Status: active since 2026-12-04, on the maintainer's go-ahead.

## Goal

Publish `@latticecms/core` and `@latticecms/store-mongo` 1.0.0, with a public surface that can hold still under semver. After 1.0, a breaking change is a major release ([0058](../decisions/0058-after-1-0-lattice-follows-semver.md), proposed).

## Where we start (2026-12-04)

- core 0.14.1 and store-mongo 0.15.2 on npm. cli 0.12.0, admin 0.2.1.
- Core shipped four breaking minors (0.10, 0.12, 0.13, 0.14) between 2026-11-27 and 2026-12-02. 0039 says 1.0 waits until the API has held still under real products. It has not held still yet.
- StaffDuty is on core 0.14.1 and store-mongo 0.15.1. DutyHire is on 0.14.1 and 0.15.2. Neither is in production.
- Several known limits in `docs/architecture.md` can only be fixed by changing a public type or a documented rule. After 1.0, each would cost a major.
- Estimate (lattice-architect): two to three weeks of work for 5.2–5.16, plus waits on hexok and ts-pf for 5.7 and 5.8, then the four-week hold. 1.0 is about six to eight weeks out.

## Scope

- core and store-mongo go to 1.0. cli and admin stay on 0.x: no product uses the admin, and the cli is young. Their ranges move to core `^1.0.0`. store-mongo's minors then fall inside cli's range, so 0039's cascading cli minors stop.
- hexok `^2` and ts-pf `^1` stay core's peers.

## Steps

Each step either fixes a limit now, or records why a later fix is additive. A step that fixes ships as a breaking minor under 0039, as today. Sizes are lattice-architect's, including review and release.

- [ ] **5.1 Ask the apps.** DutyHire answered on 2026-12-04; each workaround is in its `docs/upstream-feedback.md`. StaffDuty answered the same day, by reading its code, `docs/upstream-feedback.md` and `.claude/rules/`. Their breaking-shaped items are 5.7, 5.11–5.15, and the behaviors StaffDuty relies on are in 5.10. The rest are under "Not blockers".
- [x] **5.2 `undefined` in stored values (M–L).** One rule for both stores, for keys inside objects and array elements, with a record that extends [0056](../decisions/0056-insert-leaves-out-keys-set-to-undefined.md). Filters are part of it: the driver's `ignoreUndefined` drops an undefined condition, so the filter matches every document. The same rule covers required schemas that accept `undefined` and refuse a missing key (`z.unknown()`, `z.any()`, `z.custom()`, a union with `z.undefined()`). MongoStore and MemoryStore act the same, and conformance tests it.
- [x] **5.3 Store lifecycle errors (M).** `NotStarted`, `Starting` and `Stopped` are app mistakes, not refusals. Decide the rule that core applies to any catalog, then apply it to store-mongo. Ask hexok-architect whether `@hexok/ioredis-lifecycle`'s `LifecycleError` should follow it.
- [x] **5.4 `Repo.update` and the merged document (S).** Decided: it writes its patch as given, with no parse and no read ([0061](../decisions/0061-repo-update-writes-its-patch-as-given.md)). Checking the merged document needs a read before the write: load-then-check ([0005](../decisions/0005-access-and-tenancy-are-query-filters.md)), a race, and a read that can fail in front of a write that StaffDuty and the upload recipe's `confirm` rely on.
- [x] **5.5 `restrict` rules (S–M).** Decide whether an archived child blocks its parent's delete, and what `restrict` does between two tenant fields that hold different kinds of id. Record both.
- [x] **5.6 `CallContext` actor type (S).** Type the actor by the schema's input, and check the type budgets.
- [x] **5.7 Named types for what an app holds (M–L, the long pole).** `ReadUseCase` exists because ts-pf does not export `ExpandedOutput`. `Collection.events` is typed through hexok's anonymous `Event()` class. DutyHire hits TS7056 twice. It hand-writes a `DomainEventMap` instead of an `EventCatalog` over 17 collections' events, and annotates `build(...).contract` as `typeof`. StaffDuty imports contract types from its built contract. Give an app named, exported types for a collection's events and the built contract. Ask ts-pf-architect and hexok-architect whether their fixes can land before 1.0. If not, show that switching later is source-compatible, or keep the export and record it.
- [ ] **5.8 `Access` and `@hexok/authz` (S).** Ask hexok-architect for authz's shape. If it can't be settled by the time 5.2–5.16 are done, freeze `Access` as it is and adapt authz to it later with an adapter function, which is additive. 1.0 does not wait on hexok.
- [ ] **5.9 OpenAPI names (S).** Say in core's "Stability" section that generated component names are not part of the API. Stable ids can come in a minor.
- [ ] **5.10 Public surface review (M).** Write a "Stability" section in each README that lists what is public and what is not:
  - exports of `.` and store-mongo's exports. Remove exports that no app or package uses; that is a breaking minor;
  - `./store`, `./store/conformance`, and `Where` and `Sort` as a store reads them: outside semver until a second store ships. A Postgres store will likely change the port;
  - error codes and their meanings, and that a new code is a minor, so a switch over codes needs a default;
  - the `catalog()` JSON shape. A later admin feature adds to it and never changes it;
  - generated procedure names, event names and payloads, and the names Lattice reserves (5.16);
  - data on disk: the `_outbox` row and its `{ id, payload }` envelope, the `_migrations` record, the `_sequences` id layout and the lease documents. A 1.x release reads what 1.0 wrote;
  - types from dependencies: `MigrationContext.db` is the driver's `Db`, `MigrateOptions.logger` is `@hexok/logger`'s, schemas are Zod's. The supported ranges of mongodb, Zod, `@hexok/logger`, `@opentelemetry/api`, TypeScript and Node;
  - span names and attributes, and log fields: not public;
  - MemoryStore: a test store. Its transaction isolation is not promised;
  - the behaviors StaffDuty relies on: a server field a client sends is dropped without an error; `Repo.update` always stamps `updatedAt` and sends its write, empty patches included (a direct store update with an empty patch writes nothing); a bad Where throws, in access and in repo `find` and `count`; `CONFLICT`'s `data` is `{ collection, id, fields }`; MemoryStore matches MongoDB on unique array indexes; `ensure()`'s index-mismatch error has no `cause`; MongoStore queues its own calls in `work`; `repos.X.next(field, scope)`;
  - the client's `where` refuses an empty `and` or `or` (`.min(1)`, `where.ts:372`) with `VALIDATION` at `['where', 'and']`, while code-built filters allow both. The README doesn't say so. StaffDuty sent `{ and: [] }` for an unfiltered list and got a 422;
  - the repo's trusted writes: `Repo.insert`'s `VALIDATION` and a repo write's `FORBIDDEN` (a bypass scope on a tenanted collection) can come from the app's own server code, yet are logged as refusals ([0060](../decisions/0060-the-app-declares-its-refusals.md)). Say so, or make the bypass-scope write a plain Error;
  - `onDelete`: `restrict` counts rows the read filter hides, and any `onDelete` between two tenant fields throws at `build()` ([0062](../decisions/0062-restrict-counts-every-row-inside-one-tenant-field.md)). Relaxing either is additive; tightening either is breaking;
  - each deprecation and the major that removes it.
- [ ] **5.11 Masked fields in client types (M).** A field with `read: () => false` still types as a `where` and `sort` key in the generated client, and the server refuses it as `VALIDATION`. Decide whether the types leave it out. `Where` is built per field, so watch the type budgets.
- [ ] **5.12 Read and write concerns (S).** [0055](../decisions/0055-the-app-chooses-its-write-concern.md) leaves concerns to the client options, and `CollectionStore.get` takes no read options. Recommended: keep the driver's default, and say in store-mongo's "Stability" section that concerns are set on the client only. First-class options can come in a minor. A later change of default would break apps.
- [ ] **5.13 Transactions and repo writes.** Document, and fix if wrong, what `work` promises:
  - a guarded `update` or `remove` that misses returns null. StaffDuty throws its own `LatticeError.CONFLICT` to make the transaction run again. Decide whether that is a supported way to rerun, or give a miss its own path;
  - a retry after `CONFLICT`. StaffDuty wraps every racing `transaction` in its own `retryingConflicts` (5 attempts). A built-in option would be new, but settle its name and shape here;
  - repo writes publish no events. StaffDuty builds the generated events by hand and publishes them after the commit. `work` exposes an `events` that its rules say never to use. Document it, or rename or remove it now.
- [ ] **5.14 What a use case's input is.** DutyHire's `create` override gets input with defaults applied, so it can't tell a sent default from a missing field. StaffDuty's hand-written use cases get raw input, so their schemas can't use defaults or transforms. First find which of these Lattice controls and which is hexok's. Then set one rule for generated operations, overrides and methods, and record it.
- [ ] **5.15 The `operations` list.** Leaving out `create`, `update` or `delete` also makes the default access refuse `scope` for that write. A list typed `Action[]` puts procedures that answer 404 into the contract's types. Decide both: the access rule, and whether the list must be a literal.
- [ ] **5.16 Reserved names.** A later generated operation, reserved field or `_` collection can collide with an app's own method, field or collection. Reserve now the names that versions and drafts ([0052](../decisions/0052-versions-wait-for-a-product-that-needs-them.md)), an upsert and `{ if }` on generated writes would add, and refuse them at build time. Anything not reserved that is generated later is a major (0058).
- [ ] **5.17 Versioning record.** Settle [0058](../decisions/0058-after-1-0-lattice-follows-semver.md), which supersedes 0039 at 1.0. Add an "After 1.0" section to `AGENTS.md`, so its "no second code path" line does not read as forbidding deprecations.
- [ ] **5.18 Hold still.** Both apps run on the latest versions for four weeks after the last of 5.2–5.16 ships, with no breaking release and no breaking feedback. A breaking change in the window restarts it. An app serving real users is a bonus, not a gate.
- [ ] **5.19 Release 1.0. Checkpoint.** The changeset makes core and store-mongo majors, and cli a minor. Check with a clean install from npm and `WALKTHROUGH_FROM=registry`. Both apps upgrade. Update `AGENTS.md`, `docs/architecture.md` and core's README for 1.0.

## Not blockers

Each of these can be added later without a major, given 5.10's error-code rule and 5.16's reserved names, or is a bug fix:

- Per-row field masking: [0031](../decisions/0031-masked-fields-are-withheld-at-the-client-boundary.md) stays, and projections cover DutyHire. A row rule would be a new option.
- More than one store, a Postgres store, a file field, versions and drafts: new APIs. The store port is outside semver until a second store ships.
- From DutyHire, each a new option, a new export or a documented rule:
  - `{ if }` on a generated write from an override, as an optional `WriteOptions` argument;
  - the raw input in a `create` override, before defaults, unless 5.14 or server fields ([0049](../decisions/0049-server-fields-are-listed-and-numbered-by-the-store.md)) cover it;
  - refs in nested fields; until then, the README says refs are top-level;
  - one field rule for many fields;
  - a restore epoch, so a projector's version guard survives a restore;
  - the CLI's paths in a split monorepo, since the cli stays on 0.x.
- From StaffDuty, each a new export or option:
  - export `MongoStoreCallError` or a guard for it, which [0051](../decisions/0051-store-errors-carry-no-values.md) chose not to export. Its `RedactingLogger` matches the error's `name`;
  - a builder for `VALIDATION` refusals, and typed `data` on them;
  - serverFields per operation, for a field set on create but not on update;
  - a middleware that sends Lattice errors from a hand-written ts-pf router. Both apps will need one.
- MemoryStore's `DataCloneError` and `withoutValues`' `instanceof`: bug fixes.
- The outbox limits, MemoryStore transaction order, and the crm and admin gaps.

## Discoveries

- 5.2: stored values follow JSON ([0059](../decisions/0059-stored-values-follow-json-for-undefined.md), superseding 0056). A nested key set to `undefined` is left out, and an `undefined` array element is `null`. `collection()` refuses the schemas that rule would break. The check runs each field's schema on `undefined`, so it also catches `z.custom()`, and a default that replaces `undefined` passes. A filter field with no operator, or one set to `undefined`, is `VALIDATION` for a client, and both stores throw on it. Before, MongoStore read `{ field: {} }` as equality with `{}`. `stored()` passes cycles and self-serializing values through, so the driver still sees and refuses them.
- 5.7: hexok declined to name `Event()`'s class, so core aliases it as `EventClassOf` (`ReturnType<typeof Event<T, S>>`). `CollectionEvent` types `Collection.events` with it. The payload schemas come from two small functions, `written` and `changed`, whose `ReturnType` the alias takes: an annotated `z.ZodObject<…>` does not match `z.object()`'s mapped type. `Built`, `UseCases` and `Repos` are exported. `.contract` resolves to `Contract<E, D>` itself once refs resolve: an intersection with an empty check lost the alias, and the contract printed in full. Writing that as a second conditional over `Unresolved<E>` cost core 22k instantiations, over its budget; reading `SlugsCheck<E>`, which `build()` computes anyway, cost 2k. Budgets after: core 446,495, crm 522,381, web 547,769, admin 25,546, all lower than before. The ts-pf contract slices needed no names of their own, because a named `Contract` prints the entries map once per export. On the 17-collection fixture (`npm run declarations`), `app.d.ts` went from 1,246 KB to 101 KB and the catalog from 1,986 KB to 466 KB, with no errors before or after. The rest of the catalog is hexok's `EventCatalog` type repeating its map, and the app's own `Event()` classes. For 5.10's "Stability": `Built`, `UseCases`, `Repos`, `Contract`, `CollectionEvent` and `EventClassOf` are public names. Their parameters are not, except `CollectionEvent`'s and `EventClassOf`'s. `ReadUseCase` is gone.
- 5.3: a refusal is now a `LatticeError`, a hexok `VALIDATION`, or a member of a catalog in `family({ refusals })` ([0060](../decisions/0060-the-app-declares-its-refusals.md)). hexok-architect declined a hexok mark, and suggested this. `MongoStoreError` needed no change: unlisted, it is a failure. The router used to classify by what the client received, so a mapped but unlisted error was refused on the procedure span and failed on the use case span. It now also fails an error the family logged as a failure (`loggedByFamily`), so a failure shows on both spans. A listed refusal the map keeps from clients is still refused on the use case span and failed on the procedure span, as before: the client receives `INTERNAL`. A check at `framework()` that each mapped catalog is listed is not possible: `errors.map` is a function. `@hexok/ioredis-lifecycle`'s `LifecycleError` follows the rule with no hexok change. The apps list their catalogs: DutyHire `[DomainError]`, StaffDuty `[QuotaError]`. StaffDuty's `LoginError`, and its `DomainError` of wiring guards, are thrown outside its Lattice family. A catalog belongs on the list only when a Lattice use case throws it on purpose for the caller.
- 5.4: `Repo.update` already checked nothing, so 0061 records today's code. The plan's "it checks only its patch" overstated it. Parsing each patched field was rejected: the patch is the schema's output, which a transform, a pipe or `.overwrite()` refuses or changes, and a default would turn a removing `undefined` into a value. For 5.10's "Stability": "`Repo.update` writes its patch as given, does not check the merged document, always stamps `updatedAt` and sends its write, empty patches included; a direct `CollectionStore.update` with an empty patch writes nothing." `repo.test.ts` and store-mongo's `update.test.ts` pin the write: each spies on the store call or the wire command, for a row, a missing id and a failed `if`.
- 5.6: a caller's `CallContext` takes the actor schema's input. `Family`, `Framework` and `Built` gained an `ActorInput` parameter that defaults to `Actor`, so `Family<Actor>` annotations still compile. Only the caller-facing types use it: the router's context, `build().context()` and the procedure middleware. hexok needed no change, because a direct `execute` takes a `FamilyContext`, which `build().context()` has already parsed. A context whose actor did not parse used to keep the raw value, typed as a parsed actor. That was unsound once input and output differ, so its `actor` is now a getter that throws `UNAUTHORIZED`, and `CallAccess.parsed(ctx)` reads it only after a successful parse. Neither app's actor schema has a transform or a default, so both compile unchanged. No new export: an app names its input as `z.input<typeof actorSchema>`, as the crm's `ActorInput` does. Budgets after: core 447,783, crm 522,883, web 548,156, admin 25,546; `type-cost` and `declarations` unchanged.
- 5.5 ([0062](../decisions/0062-restrict-counts-every-row-inside-one-tenant-field.md)): `restrict` keeps counting archived children; that is now the rule, not a Known limit. A `restrict` between two tenant fields now throws at `build()`, as `cascade` and `nullify` did. 0047 had rejected that because every such `ref()` would fail; the case it kept, two names for one kind of tenant, had a test and no app. By reading, the crm, StaffDuty (`staffduty-v0`, branch `lattice-impl`) and DutyHire each use one field name per kind, and DutyHire's refs out of tenanted collections all point at global `places`. So the change refuses nothing they declare. The build() check lost its `onDelete !== 'restrict'` condition, and its message no longer says "use restrict".
