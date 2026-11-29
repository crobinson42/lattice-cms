# Phase 4: Hardening for the first products

Phase 4 closes the gaps that StaffDuty (a tenanted service desk with one actor kind) and DutyHire (a two-sided marketplace with several party kinds) found when they adopted Lattice 0.2.0. It starts with what both apps hit, and each step ships as its own release. Design: [`../architecture.md`](../architecture.md). Decisions in force: [`../decisions/README.md`](../decisions/README.md).

This plan is a working document. It is deleted when the exit holds, after anything durable in it has moved to `architecture.md` or a decision record.

## Exit

- [ ] Each step below is released to npm, and its records are accepted or withdrawn.
- [ ] `examples/crm` uses each feature that a CRM would use: transactions, conditional writes, sequences and the outbox.
- [ ] `npm run lint`, `type-check`, `test` and `build` pass at the root.

## In scope

The items the maintainer approved on 2026-11-27: access Wheres that fail closed, repos in a transaction, conditional repo writes and an insert with a given id, a tenancy map with `tenancy.none`, an operations list on `.collection()`, server-owned fields and sequences, and the outbox. Also the docs the apps asked for: mounting beside other routers, and an anonymous read recipe.

## Out of scope

Versions and drafts, Postgres, uploads, index and performance tooling, and the security review, until a product needs them. Row-aware field masking: [0031](../decisions/0031-masked-fields-are-withheld-at-the-client-boundary.md)'s revisit condition holds for DutyHire, but the maintainer has not asked for it. Do not add options for them.

## Compatibility

Apps now depend on published releases, so [0017](../decisions/0017-breaking-changes-are-free-before-1-0.md)'s revisit condition holds. A breaking change ships as a minor release, and its changeset starts with **Breaking** and says how to migrate. No shims.

## Steps

Each step ends with its tests passing, an independent review, a changeset and a release. Tick it here when it does. The maintainer chose the designs of steps 4 and 6 on 2026-11-27; step 7's details need a checkpoint.

### 1. Access Wheres fail closed

- [x] `CallAccess.scope()` checks every access `Where` against the collection's output before a store sees it. An undefined operand, a field with no operator, an unknown field or operator, or a bad operand throws a plain `Error` that names the path. An empty `or` is allowed. `tenancy.scope` refuses an empty or missing tenant. A bug fix for 0005: no record.

### 2. Repos in a transaction

- [x] `transaction(async (repos) => …)` beside `repos` in the methods and overrides factories, and on `build()`. It runs `CollectionStore.transaction` and hands the work repos bound to the transaction's store. Repos publish no events, so the app publishes after the commit. Record: [0040](../decisions/0040-repos-join-a-transaction-through-transaction.md).
- [x] In the overrides factory, `work` also receives `generated`, bound to the transaction, with its events held until the commit. StaffDuty's update override writes audit rows beside the generated update.

### 3. Conditional writes and a given id

- [x] `repo.update(id, patch, scope, { if })` and `repo.remove(id, scope, { if })`: the `if` Where is ANDed with the scope, and a failed condition returns null, like a missing row.
- [x] `repo.insert(data, scope, { id })`: server code inserts with its own id, such as a projection that shares its source's id. An existing id is `CONFLICT`. Generated create keeps server UUIDs.
- [x] Record: repo writes take a condition and an id ([0041](../decisions/0041-repo-writes-take-a-condition-and-an-id.md)).

### 3a. Unique indexes

- [x] `CONFLICT` data gains `fields`: the clashing unique index's fields as declared, or `['id']`. MemoryStore names the failed index, and MongoStore reads `keyPattern`. The generic message no longer says "id".
- [x] MemoryStore keys an array field per element, as MongoDB's multikey index does, with conformance cases: `['a','b']` and `['b','c']` clash.
- [x] Record: [0042](../decisions/0042-conflict-names-the-clashing-fields.md).
- [x] MemoryStore hands `work` a store of its own and runs transactions one at a time. A rollback undoes only that store's writes and indexes. A `CONFLICT` inside a transaction aborts it, as on MongoDB. An index refuses two array fields. Conformance cases for each that MongoDB shares.
- [x] `Index` gains `present: [field]` on a unique index: the index covers only rows where each field has a value, and an array has an element that is neither null nor an array. MongoStore maps it to a `partialFilterExpression` of `$type`s, so no schema kinds are needed. Conformance cases. Record: [0043](../decisions/0043-a-unique-index-can-skip-rows-without-a-value.md).
- [x] A unique index on a tenanted collection must include the tenant field: a compile error and a throw. A client's `CONFLICT` leaves the tenant field out. Records: [0044](../decisions/0044-a-tenanted-unique-index-includes-the-tenant-field.md), [0045](../decisions/0045-lattice-errors-are-final-at-the-client-boundary.md).
- [x] `build().clientError(error)` and the `latticeErrors` export, so an app's own router sends Lattice's errors as the procedures do. The crm's `/auth` router and edges use them.
- [x] `ensure()` over an index that differs from the declared one throws an error that names the existing index and says to drop it in a migration. The READMEs say migrations run before `ensure()`.

### 4. Tenancy by field, and no tenant

- [x] `family({ tenantOf })` becomes a map keyed by tenant field: `{ organizationId: (a) => …, professionalId: (a) => … }`. Each returns an id, `tenancy.bypass` or `tenancy.none`. `none` makes that collection `FORBIDDEN` for the actor. A collection whose tenant field has no entry is a compile error and a runtime throw. A `cascade` or `nullify` between two tenant fields throws at `build()`, and so does a cascade from a tenanted collection to a global one, directly or through other global ones, if any tenanted collection refers to that global one. The tenant cache is per field. Breaking.
- [x] Record superseding [0024](../decisions/0024-tenant-bypass-is-decided-by-tenant-of.md): [0047](../decisions/0047-tenant-of-is-a-map-by-tenant-field.md).
- [x] The anonymous read recipe, in the core README: an anonymous actor, `tenancy.none` on tenanted collections, and `read` access on public ones.

### 4b. Core's type budget

- [x] Bring core's sources back under 462k type instantiations, before step 5. They went from 533k to 458k, and the `Where` types are the same. That leaves 3.5k for step 5. The maintainer agreed to release step 4 first, and kept the limit.

### 5. An operations list

- [x] `.collection(C, { operations: ['find', 'get'] })` exposes only the listed generated operations in the contract, OpenAPI, MCP and the admin. The `access` keys narrow to the listed writes, the methods, and always `read`, which population uses. A relation's `list` comes with `get`, and its `set` with `update`. A collection that exposes nothing has no slice. Record, beside [0021](../decisions/0021-access-attaches-at-composition.md): [0048](../decisions/0048-a-collection-lists-the-operations-it-exposes.md).

### 6. Server-owned fields and sequences

- [x] `serverFields` lists the fields that the server writes: they are in output, `Where`, `Sort` and repo writes, and never in create or update input. `C.clientInput` is create's input, and the generated create takes server values as a third argument.
- [x] `CollectionStore.next(sequence, tenantId?)`, and `Repo.next(field, scope)` over it: MongoStore increments a counter document with `findOneAndUpdate`, and MemoryStore keeps a map. The conformance suite covers it. Record: [0049](../decisions/0049-server-fields-are-listed-and-numbered-by-the-store.md).

### 7. The outbox **Checkpoint**

- [x] `build({ events: outbox(DomainEvents) })`, which is opt-in, stores each event in `_outbox` in the same store transaction as the write. `OutboxRelay` in `@latticecms/store-mongo` publishes each one at least once, with a stable id. Record: [0050](../decisions/0050-events-can-be-stored-in-an-outbox-with-the-write.md).
- [x] `transaction`'s `work` receives `{ repos, generated, events }`, so a method's or an override's own events join the write.
- [x] A slug may not start with `_`.

### 7a. Driver errors carry no values

Its own release, after step 7 and before step 8. It is breaking.

- [x] `MongoStore` throws errors that carry no stored or queried value, from `ensure()` too. Record: [0051](../decisions/0051-store-errors-carry-no-values.md). Before, the driver's error was rethrown, so its `message`, `stack` and `errorResponse` can quote a document or a query. They reached the spans and the error log. Reproduced for `ensure()` over duplicates (11000), `count` under `notablescan` (291), and an insert that a validator refuses (121). The last one has the value only in `errorResponse`.
  - The error is a plain `Error` subclass, not a hexok catalog error: a catalog error is logged as a refusal, with no error line and no failed span. Its fixed message holds the operation, the collection, and the driver's error name and code, because `@hexok/logger` keeps only an error's name, message and stack. The code and labels are properties too. No new export without the maintainer's yes.
  - Inside a transaction, the driver still sees its own error, and so its retry labels, also when `work` caught it and `Attempt` throws it again. The checks for 85, 86 and 11000 read the original.
  - `ensure()` keeps its message for an index that differs, and drops only its `cause`.
  - Test `cause`, `errorResponse`, a value that is only in `errorResponse`, a failed update with a guard, and on a replica set a write conflict that retries, a commit that fails and a timeout. Test that a store failure still gives an error line and failed spans.
- [x] The `CollectionStore` docs give stores written by hand the same rule.
- [x] `migrate()` is left out, because `up` is the app's code on the raw database. Its README section and the changeset say that a failed migration's error can quote data wherever the app prints it, such as `console.error` at startup.
- [x] The changeset gives the new error's name and code. Tell lattice-orchestrator when it is on npm.

### 8. Docs

- [x] Core README: "Mounting beside other routers". `build().app` requires an actor, so it cannot nest under an actor-less router without a cast. ts-pf answers 404 once a prefix matches, so mount on distinct prefixes, most specific first, as `examples/crm/src/servers/http/handler.ts` does. (Its prefixes are separate, so it does not show the order. The README says so without it.)
- [x] Core README recipe: "A method that takes a file". Lead with presigned uploads, which both apps use: one method signs a PUT and another confirms it. Confirm checks the content, not only the HEAD's size and type, because the signed Content-Type is whatever the client declared. It does a ranged GET of the first 4 KB and sniffs them against an allowlist. A zip-based format such as DOCX or ODT needs its stored `mimetype` entry or the first local header's filename, and text needs a UTF-8 check. (Wrong for DOCX: see Discoveries. The README says to use a parser.) On a mismatch it deletes the object and refuses. It stores the sniffed type and serves the file with `Content-Disposition: attachment`. Confirm's input is `{ id }` only. It reads size and type from the stored object, because confirm is a public procedure and a client can forge any value it sends. The same pair also serves an app's own streaming route: authenticate first, call prepare in-process, stream to storage with a byte count, then call confirm. That variant is optional in the recipe. (Left out: the recipe's code cannot do it.) Presigned is the default whenever a guest or anonymous caller can upload. One sentence on anonymous uploads: they stage before identity, with a PUT bound to a random token under a server-chosen prefix that a lifecycle rule expires, consumed by a conditional write on submit, and the start call rate-limited at the edge. Then give the small-file option. Its input is `z.object({ name, file: z.instanceof(Blob) })`. Serve it with `@ts-pf/file`'s `MultipartCodec`, with `RequestLimitPlugin` in front, because the codec checks `maxFileSize` only after `formData()` has buffered the body. Leave it out of the MCP toolset. Store the file through an app port, then insert the row with `{ id }`. Say what the descriptions show: the catalog marks its input `unavailable`, and OpenAPI shows "Schema unavailable" under an `application/json` body. The admin gives it no form. State the risk: the FetchHandler decodes the body before it builds the context, so `MultipartCodec` reads it before an actor exists, and an anonymous caller can make the server read up to `RequestLimitPlugin`'s cap. Size the cap for anonymous callers, or refuse unauthenticated requests in a `HandlerPlugin`'s `onRequest`. Check this order against ts-pf's server-http source before writing it. StaffDuty and DutyHire (resumes) need it.

## Backlog

Recorded, not scheduled:

- The CLI in a split monorepo: config paths that point at sibling workspace packages, so `lattice collection` can scaffold when collections and composition live in different packages.
- One rule for a nested `undefined` in a write, the same on both stores. It needs a record. See Discoveries for what does not work.
- A definition-time error when a slug collides with a reserved top-level router key.
- An upsert on repos, if insert-then-update on `CONFLICT` proves awkward. Inside a MongoDB transaction, insert-then-update does not work: a duplicate key aborts the transaction.
- A `prepare(data)` that parses, applies defaults and runs `beforeChange` without writing. Declined for now: seeding through the generated create covers StaffDuty. Reconsider when a second app needs a hooked document with no generated operation.
- `MongoStore`'s `NotStarted`, `Starting` and `Stopped` are catalog errors. By reading, a use case that throws one is logged at `info` as a refusal, though it is a mistake in the app. Changing that changes a documented rule, so reproduce it before choosing.
- Two outbox limits that review found, not fixed. An event within a few dozen bytes of 16 MB whose `publish` fails can stop all delivery, because its row has no room for `attempts` and `retryAt`. And `retryAt` uses the relay host's clock, so after a takeover by a host whose clock is behind, a retry can come late.
- The crm sets no body limit: no `RequestLimitPlugin`, and no `maxRequestBodySize` on srvx, which by reading has no default on Node. So it reads a body of any size, even from a caller with no session, unless a proxy limits it. srvx's option would cover every route, including `/mcp`. Choose one.
- `MemoryStore` refuses an inserted function with a `DataCloneError` that quotes the function's source (0051).
- In store-mongo's `withoutValues`, check `#original in error` instead of `instanceof`. An `Object.create` of a call error then cannot pass a value through.
- No test compiles or runs the README's upload recipe. It was checked outside the repository, on core 0.13.1 and ts-pf 1.1.1. A test needs `@ts-pf/file` as a dev dependency.
- ts-pf 1.1 is out, and the repository has 1.0.1. A clean install of core gets 1.1.1.

## Discoveries

- The crm's `worker.test.ts` runs the app's `ensure()` on MongoStore, but was not in `vitest.config.ts`'s list of files that run last, one at a time. In three full, uncached runs, its first `ensure()` took 3.7 to 4.4 s, and one run went past the 5 s limit. In the two that passed, delivery took under 0.3 s, from the first close. In the list, each `ensure()` took 0.4 to 1.1 s in three runs, and all passed. A new test file that runs the app's `ensure()` on MongoStore goes in that list.
- AWS SDK 3.1179.0 makes up to 3 attempts by default, so one `copy` can send `CopyObject` twice to one key. On a local fake S3 that lost the first answer and finished that copy late, the object changed after the retry's copy was checked, in 3 of 3 runs. With `maxAttempts: 1`, `copy` threw in 3 of 3, so the recipe would not check or save that copy. The fake forced this timing and the bytes: nobody has seen real storage do it. So the upload recipe's `copy` sends one request. A `retryStrategy` overrides `maxAttempts`, and `followRegionRedirects` can send a second request even with 1. `CopySourceIfMatch` was not used: it needs the ETag in the port, and an ETag can be an MD5 hash. Nor was the copy's own `IfNoneMatch: '*'`: it depends on the storage.
- A cleanup job sees only its own database's rows. In a shared bucket, the job of a database or of its restored copy can delete the other's files. A new prefix does not fix it: each row holds its full key, and the code writes to fixed prefixes. So the recipe says one bucket per database. After a restore, in place or into a replacement database, a row can be `pending` again with its old `staged/` key. The jobs can then delete its ready file and its row. The object job can also delete files after rows are lost but before a restore starts, or after one mistaken removal. A run left to finish deleted more files than a cancelled one. With a fake versioned bucket, a copy of only current objects lacked the old versions, and a check of `ready` rows missed a file whose row was `pending` again. Each review of step-by-step restore advice found another gap. So the recipe makes the object job optional, asks for recoverable deletes, and gives one rule: stop everything that deletes. It says that it is not a restore procedure. The reviewer simulated these on `MemoryStore` with fake storage, by editing rows or using separate stores. The reviewer wrote both jobs from the README's rules, and treated every object and pending row as old. No real restore or bucket versioning was tested.
- AWS SDK 3.1179.0's presigner signs `content-length` and `if-none-match` by default. By default it also puts an empty body's CRC32 in the URL, and not with `WHEN_REQUIRED`. Both were read from the URL: no storage was used.
- A hexok `EventHandler` can declare an optional second parameter on `handle`, as `@hexok/integration-events` does for its `meta`. A required one is a type error. So an app's subscriber can pass the outbox id, and hexok needs no change. Step 7's docs said that the id could not reach a handler.
- A presigned URL works until it expires, even after `confirm`. So the upload recipe copies the object to a key the client cannot write to, and checks the copy. An ETag is no guard: S3's can be an MD5 hash, and two files can be made with the same one.
- A DOCX's first zip entry did not show its type. Of one file each made with `textutil`, the ODT began with a stored `mimetype` entry, and the DOCX with a compressed `[Content_Types].xml`, which by the format an XLSX also has. The plan's rule for step 8, the first header's filename, is wrong for DOCX.
- A ts-pf 1.1.1 handler without `MultipartCodec` reads a whole multipart body before it refuses it as invalid JSON. `mimeType` normalizes the content type, so a plugin that compares the header itself can be bypassed. The upload recipe gives uploads their own handler, and refuses every caller with no session there.
- The upload recipe's first draft kept the client's file extension, so a file that passed the PDF check could be saved as `.html`. A download's extension now comes from the checked type. Its cleanup advice could also delete a file confirmed while the job ran. A cleanup needs the same `if` as `confirm`. It can also delete the files of another collection that keeps its keys under the same prefix, so each collection needs its own. Its anonymous flow needs the token read before the copy, or one token can fill the storage, and used tokens kept, or a lost answer looks like a failure. Both were reproduced, and the final steps fixed both on `MemoryStore`.
- An upload handler built from the whole app served every call under its larger limit. `FetchHandler` looks up the procedure before it decodes the body, so a handler of one procedure answers any other with a 404. `RequestLimitPlugin` still pulls one chunk first. A plain object of procedures has no context type, so `FetchHandler` needs its type argument.
- The admin showed a method whose input has no JSON Schema as an action with no fields. Such an action is now left out. MCP's `all()` still makes it a tool with no declared inputs, so the recipe excludes it.
- An update under a string field (`'profile.x'` where `profile` is a string) fails with code 28, and the driver's message quotes the stored string. A BSON error quotes a key that holds a null byte. So `MongoStore` replaces every error but its own and Lattice's, not only the driver's.
- The driver's `timeoutMS` option has no effect in mongodb 7.9.1, and warns that it is deprecated. A test that set it to 300 and updated a locked document ran for about 88 s. `socketTimeoutMS` does time a call out, with a `MongoNetworkTimeoutError`.
- An update that times out on a locked document slows other writes on the same server: in a probe, 15 of 4,796 took over 200 ms and the slowest took 609 ms. With no lock held, none of 5,655 took over 50 ms. So the timeout test stalls a connection of its own, and holds no lock.
- Removing that lock did not make the lease tests reliable. They allow a few hundred milliseconds, and share a server with the other files. In 24 alternating full runs of store-mongo, three different lease tests failed once each: one in 12 runs without `driver-errors.test.ts`, two in 12 with it. So they now run after the other files. What slowed them was not measured.
- An update in a transaction that changes nothing made no write conflict, though another write had changed the document after the transaction read it. With a new value, it did, 10 of 10 times. So a test that needs a conflict must write a new value.
- npm can list a version before its tarball can be downloaded: core 0.13.1's gave a 404 for a short time. Wait for a clean install to work, not only `npm view`.
- A commit with a write concern that no server can meet fails with code 100. On the test replica set, `w: 5` does it.
- A transaction must not commit what it cannot account for. A cascade that failed partway, caught by `work`, committed its writes without their events, with an outbox or a publisher. A lost answer to a MongoDB write, also caught, committed the write without its event. `Attempt` now rejects with the same error, so the driver retries: with a real lost answer, the second attempt committed both writes and both events. Any failed write cannot be the rule, because an app may catch a `NOT_FOUND`.
- A repo call that `work` did not await could run in the driver's next attempt and commit there. Repo calls are now tracked too.
- MongoDB can refuse calls that start a transaction together. `Promise.all` as the first statement failed 40 of 40 times, and the driver alone failed 19 of 20. After one awaited call, it worked 40 of 40 times. `MemoryStore` takes both.
- The driver ran a migration's `up` again after its lease was lost: 12 of 12 times before the fix, 6 on the branch and 6 on main. Each run of the transaction now checks the lease first. The outbox's retried list shares a pass with the new rows, so with 8 due retries whose publish never settled, 350 new events took 34.5 s (one run). It is documented, not changed: see 0050.
- Timers are late after a process is suspended, so a lease's timer cannot guard a write. A process suspended past its lease recorded a migration that another process was running, 3 of 3 times. Each write now checks the clocks first. A wall clock set back during an acquire or a renewal also let two holders work at once. The monotonic clock can stop while the host sleeps, so the lease takes the longer of the two.
- A lease is released without waiting for a renewal in progress. Both match the token, so in either order no lease is left. Waiting would let a hung renewal hold up the run.
- `_migrations` read from a secondary can be stale. With replication paused, 4 of 11 repeat runs ran `up` again, and none did with `primary`. A control with replication running reran `up` 11 of 11 times, which is unexplained, so these numbers do not give a rate.
- The driver adds `wtimeout: 10000` to a commit that has a write concern.
- `@hexok/queue-redis` sets `maxRetriesPerRequest: null`, so ioredis holds an `XADD` through a Redis outage, and `publish()` does not settle until Redis is back or the queue stops. Without a limit, one call would block the relay and its `stop()`. The relay gives `publish` 10 seconds. A call that ran over can still arrive, as a repeat with the same id.
- With one list of due rows, about 120 rows that always fail are due first on every pass, and block every newer event. The relay reads rows that never failed and rows due for a retry as two lists. An `explain` on 2,000 rows showed that `{ retryAt, createdAt, position }` serves both, with no sort.
- A relay that reads with `majority` must also delete with it. With `w: 1` on the app's client, the next passes still read the deleted rows: 30 events were published 420 times. The relay now sets its own write concern. On a one-node replica set on the maintainer's machine, such a delete took about 6 ms, and one with `w: 1` took 0.3 ms.
- A lease's safety margin has to start when the request is sent, both for the first request and for each renewal. Counted from the response, a slow response let two holders work at once, and two `migrate()` calls ran the same `up` together. A response that comes too late is now released and not used, and the next renewal is timed from when the last one was sent.
- A generated call that `work` did not await could commit its write without its event, with an outbox or a publisher. On a replica set, this happened in every run that gave the write 1 or 5 ms. A transaction now tracks each generated call. Testing this needs a store that answers late: a local MongoDB can finish the write before `work` ends.
- MongoDB refuses a transaction's reads when the client's read preference is not `primary`. With an outbox, every generated write is in a transaction, so `MongoStore` now sets it.
- A new group on `@hexok/queue-redis` starts at the earliest entry still in the stream, unless `startFrom` says otherwise. The crm's `MemoryQueue` delivers an entry only to groups that had already subscribed.
- A test store that failed only `get` stopped failing a close once the close moved into a transaction, and the test got 404. It now fails `transaction`.
- With `operations` left out, a built app's inferred type names `Action`, so an app that emits declarations did not build (TS2883) until core exported it. Core's own checks did not see it, and only the crm's `tsc -b` did. The crm's `type-check` skips declaration emit. A type that `.collection()` puts in its result must be exported, as `GroupableField` is.
- The Mongo driver stores an `undefined` as `null`, nested ones too, and `MemoryStore` keeps it. A nested optional key stored that way fails the next generated update. Leaving the key out is not the fix: a required `z.unknown()` takes `undefined` and refuses a missing key, so review found documents that could be written and never updated. Do not use the driver's `ignoreUndefined` either: on a call with a filter, an undefined condition would match every document.
- Parsing parsed data can change it, with `.overwrite()`. Review found that a parse inside `ctx.access.scope` let access approve a value that create did not store. Parse once, and give access the data that will be written.
- A fixture that inserts `number: 1` itself does not move the counter, so the first create through the app takes 1 too, and the unique index refuses it. The crm's admin browser test hit this, and its fixture now takes its number from `next`.
- `vitest -u <path>` takes the path as the value of `-u`, so it updates nothing in that file. Put `--update` last.
- With two tenant fields, the parent's tenant clause matches no child when the ids are of different kinds, so `cascade` would leave orphans with no error. Dropping the clause was worse: review deleted another tenant's rows in an app with two names for one kind of tenant. `cascade` and `nullify` between two fields now throw at `build()` (0047).
- A tenanted row stored without its tenant dropped the clause for its own children, so a cascade from a global parent could reach every tenant's rows below it. The delete now fails if a tenanted collection refers to that row's collection.
- A global collection in the middle of a cascade dropped the tenant too, so a delete inside one tenant could delete, change or reveal another's rows. Review reproduced it on main. `build()` now refuses that shape (0047).
- Core's sources went over their 462k type budget at `nhas` (434k to 512k), and `countBy` added 17k. Releases since then measured the crm and not core, so nobody reported it. The tenancy map added 379 before the check for global collections. Run `npx tsc -p tsconfig.json --noEmit --composite false --incremental false --extendedDiagnostics` in `packages/core`: without the two `false` flags it reports 0. `--generateTrace` changes the count, so do not compare a traced run with an untraced one. Of the 78k from `nhas`, about 75k appeared only when it took the array-element branch of the old `Operand` type in `where.ts`. Naming the element type, splitting the branch in two and indexing the array did not lower it. Looking each operand up in an interface (`Operands`) took core from 533k to 458k. Also listing each kind's operators once, in place of `FieldWhere`'s `as` clause, took it to 417k, but review found that it changed the types. Generic code could not return `{ or: [] }` as a `Where<D>` or cast its own filter to one. A `Where` could pass as one that gives the same field another type, such as `string[]` for `string`. Main rejects that in direct assignments, and this form accepted 276 of the 342 pairs sampled. An operator added to `operators` but not to `Operands` took `unknown`. A strict comparison of `FieldWhere` on 51 value types had found no difference, because it compares one type at a time. `where.test.ts` now covers generic code and assignment between two `Where` types.
- On a busy machine (a load average of 20 to 130), the crm's `dev-session.test.ts` on MongoStore passes its 5 s limit in full runs: 3 of 3 on main, and 3 of 3 on the tenancy branch. Alone it takes about 1.1 s. Slow index builds in mongod are the likely cause, not proven. It and the demo seed's test run the app's `ensure()` on MongoStore, so both now run one file at a time, with the servers. Three crm runs and one full run then passed, starting at a load of about 7 to 8. The load during the failed runs was not recorded, so this does not prove the cause.
- After a contact was removed from a deal, the page focused Add contact on the next frame. React could still have it disabled then, so focus stayed on the body. Slowing the CPU 10 times with `Emulation.setCPUThrottlingRate` made it fail 12 times out of 12. The page now waits for the button to be enabled, and its test runs slowed down.
- Found by reading, not reproduced: on a deal, Remove stays enabled while a role change saves. SWR gives the remove the last committed list, so the remove can undo the role change. Not fixed yet.
- Changesets gives store-mongo and cli only a patch when core gets a minor, though their peer ranges move to the new core. An app's `^` range would pick that patch up alone, as with cli 0.6.1. A changeset for a core minor also needs a minor for both.
- The crm's journey test pressed `ArrowDown` as soon as the menu's items showed, before the menu focused the first one. It failed 2 of 3 runs alone. It now waits for that focus, and passed 10 of 10.
- A grouped count could not be a `count` option: ts-pf types a procedure's output from its `.expand()` list, not from a scalar input, so `count({ groupBy })` would have typed both outputs as optional. It is `countBy` (0046). A built app's inferred type now names `GroupableField`, so core exports it, as it exports `Sort`.
- countBy costs the crm about 6k type instantiations per collection, 8% in all. The cheaper-looking forms of `GroupableField` cost the same or more: the cost is the typed client and MCP evaluating one more procedure. The crm budgets rose to 565k and 580k.
- The walkthrough packed every package as 0.1.0, which broke once the internal peer ranges moved. It now packs each package at its own version.
- `{ field: {} }` passed the first access check. It is what `{ eq: undefined }` becomes after JSON, as from a remote policy service, and `MemoryStore` matched every row with it. A field in a code-built `Where` now needs an operator.
- A `transaction` called inside another's `work` starts a separate transaction. On MongoDB its writes commit on their own, and MemoryStore joined it only through a store-wide flag. 0040 says it does not nest: inner code takes the repos `work` received.
- `MemoryStore` let a transaction that started during another join it, so the first one's rollback dropped the second's writes. It now runs them one at a time.
- Inside a MongoDB transaction, a caught `CONFLICT` makes the driver run `work` again for about 120 seconds, its retry limit. `MemoryStore` throws at once.
- A unique index keys a missing field as null and an empty array as one value, so two rows without a value clash on MongoDB. And `MemoryStore` compared an array key whole, where MongoDB compares each element.
- `MemoryStore` joined any call made in `work`'s async context, so a timer that fired after the commit joined a finished transaction, and a root-store call inside `work` joined where MongoDB's would not. `work` now gets its own store, as a MongoDB session binds calls. Async context remains only to let a root `transaction` inside `work` run beside the outer one instead of deadlocking.
- MongoDB refuses an index over two array fields in one document, even empty ones (code 171). `MemoryStore` accepted it.
- A partial filter cannot say `$ne: null`, but a `$type` list of every type except null, undefined and array can. On an array, `$type` matches by element, so `[]`, `[null]` and `[[1]]` are left out. A row a partial index leaves out is not checked for parallel arrays.
- A declared index stood in for a ref's lookup index when its keys led with the ref. A partial one cannot: MongoDB 8.0 collection-scans `{ ref: id }` beside a `$type` partial index. With the same keys, MongoDB refuses the plain lookup index (code 86), so that lookup index adds `id`.
- MongoDB compares partial filters as documents, ignoring field order, so `present: ['a','b']` and `['b','a']` are the same index.
- `CollectionIndex`'s tenant check needs `NoInfer<Tenant>`, or TypeScript infers the tenant from a unique index's keys.
- `.collection()` lost `R` when an access function was a generic helper's call, such as an app's `allow<W>(...)`, beside a method. Each method read as having no access function, and a plain arrow beside it lost its `actor` type. The method check now reads `access`'s keys from a separate type parameter.
