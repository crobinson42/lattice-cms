# Lattice CMS: architecture and build plan

Lattice CMS (`@latticecms/*`) is a separate project that turns a collection definition into ordinary hexok use cases and a ts-pf contract. It adds only what hexok and ts-pf do not have: collections, a query filter, relations, tenancy scoping and (later) an admin UI. Everything else (ports, adapters, events, queues, auth, logging, HTTP, MCP, OpenAPI, clients) comes from the packages the team already maintains.

This file describes the design as it stands now. It changes in place, in the same PR as the code, and keeps no history. Why each major choice was made, and when to revisit it, is in the [decision records](decisions/README.md); sections below link to them by number.

## Where it lives

Lattice is one layer above hexok and ts-pf. Product apps use Lattice for collections, and use hexok and ts-pf directly for anything a collection does not cover, such as overrides, custom methods and workers. Arrows point from a package to what it depends on.

```
                 product app
     (collections, overrides, methods, composition root)
        │                  │                    │
        ▼                  ▼                    ▼
  hexok + @hexok/*  ◄──  @latticecms/*  ──►  @ts-pf/*
  UseCase, Port,         collection(),        contract, server,
  Adapter, Mapper,       Where, relations,    server-http, client,
  EventCatalog, auth,    tenancy, build()     mcp, openapi, codegen,
  queue, logger,                              docs catalog
  webhooks, ...
        │                  │
        ▼                  ▼
      Redis             MongoDB (store-mongo)
```

Nothing points back up. A change to the admin or a field helper releases `@latticecms/*` only; hexok and ts-pf keep their own release cadence.

## Who owns each concern

Lattice owns only the rows marked **Lattice** ([0001](decisions/0001-build-on-hexok-and-ts-pf.md)).

| Concern | Owner | How Lattice uses it |
| --- | --- | --- |
| Entities, use cases, errors | `hexok` (`Entity`, `UseCase`, `Errors`, `Result`) | Generated CRUD operations are `UseCase` classes in the app's `UseCase.context` family |
| Use case lifecycle hooks | `hexok` `UseCase.context().guard().hooks()` | Actor, access and masked-field checks are family guards. A transport parses input (0065). Logging and the use-case span use `preExecute`, `postExecute` and `onCatch` |
| Storage | **Lattice** `CollectionStore` port, built with hexok `Port` / `Adapter` / `Mapper` | One port for every collection; Mongo and memory adapters |
| Query filter (`Where`) | **Lattice** | A small typed filter that each store translates |
| Relations, join collections | **Lattice** | Ref fields, join collections, batched population |
| Tenancy | **Lattice** collection option, fed by the app's actor | Scopes reads and stamps writes with the tenant field |
| Authentication | `@hexok/auth`, `-redis`, `-jose` | The app builds the actor at the edge and checks membership per request ([0030](decisions/0030-the-edge-checks-membership-per-request.md)). Lattice never imports auth |
| Authorization | **Lattice**'s own `Access` port, frozen at 1.0. hexok's authz is shelved ([0068](decisions/0068-access-is-lattices-own-port.md)) | Default: per-collection access functions returning `boolean` or a filter, and field rules for masked fields |
| Events | `hexok` `Event` / `EventCatalog` / `EventHandler` + `@hexok/queue` (durable) + `@hexok/broadcast` (at most once) | Each collection carries generated `Event` classes; the app lists them in its own catalog |
| Cross-product events | `@hexok/integration-events` | The app maps a collection event to a versioned contract at the edge |
| Outbound webhooks | `@hexok/webhooks` | An event handler publishes a webhook; no Lattice code |
| Jobs, schedules | `@hexok/queue` + `@hexok/schedule-coordinator` | Scheduled use cases, as in hexok's `app-template` |
| Logger, error capture | `@hexok/logger`, `-sentry`, `-newrelic` | On the call context: `ctx.logger`, built at the edge |
| Tracing | `@opentelemetry/api`, a peer, called directly | A router middleware span per procedure, use case hooks, and a span per MongoStore call |
| Custom methods | `hexok` `UseCase` | `.collection(Posts, { methods: { publish: PublishPost } })` adds it to the collection's router slice |
| HTTP | `@ts-pf/server-http` `FetchHandler` | Mount on srvx, Hono, Bun, Next or Astro |
| In-process calls | `@ts-pf/server` `createLocalClient`, or calling use cases directly | Same middleware and errors as HTTP |
| GraphQL | Not planned | ts-pf is RPC; OpenAPI covers outside callers |
| MCP tools | `@ts-pf/mcp` | Every operation becomes a tool, described by Lattice's procedure meta |
| OpenAPI, other languages | `@ts-pf/openapi`, `@ts-pf/codegen` | Codegen profile for non-TypeScript clients |
| Typed clients | `@ts-pf/client` + `client-http`, `@ts-pf/swr`, `@ts-pf/mvc-kit` | Web and admin clients use the same contract |
| File uploads | A presigned URL by default, or `@ts-pf/file` (multipart) at the edge for a small file. The app's own storage port signs the URLs, and checks, copies and removes the objects | Not built in Lattice. An app owns a storage port named for its need, with an adapter for AWS S3 or an S3-compatible store. The file's metadata is a tenanted collection, so access and tenancy cover it |
| Admin UI | **Lattice** `admin` package: a React component that renders the `catalog()` JSON the app serves ([0032](decisions/0032-the-admin-is-a-react-package-fed-by-the-served-catalog.md)) | `examples/crm` serves it at `/admin` |
| CLI | **Lattice** `cli`, bin `lattice` ([0034](decisions/0034-the-cli-edits-app-code-or-refuses-and-runs-built-code.md)) | Scaffolds collections and migrations, and runs migrations |

## Core model: a collection compiles into hexok and ts-pf

A collection is a declaration. Lattice turns it into hexok use cases, hexok event classes and a ts-pf router slice ([0003](decisions/0003-collections-compile-at-runtime.md)). Nothing runs outside those primitives, so every generated piece can be replaced by a hand-written one with the same types.

### Define a collection

This example shows the design as built, except `entity`, which is not built yet. [`packages/core/README.md`](../packages/core/README.md) shows what runs today.

```ts
// collections/posts.ts
import { collection, ref, many } from '@latticecms/core'
import { z } from 'zod'

export const Posts = collection('posts', {
  schema: z.object({
    title: z.string().min(1),
    body: z.string(),
    status: z.enum(['draft', 'published']),
    authorId: ref('users'),
  }),
  tenant: 'organizationId',
  relations: {
    categories: many('categories', {
      through: 'post_categories',
      fields: z.object({ sortOrder: z.number().int(), isPrimary: z.boolean() }),
    }),
  },
  indexes: [{ fields: { status: 1, createdAt: -1 } }],
})
  .hooks({ beforeChange: ({ data }) => ({ ...data, title: data.title.trim() }) })
```

- `schema` is a Zod 4 object ([0013](decisions/0013-zod-4-for-collection-schemas.md)). Lattice adds `id`, `createdAt`, `updatedAt` and the tenant field.
- (Not built yet; unscheduled) A collection may pass `entity: Post` instead of `schema`, where `Post extends Entity('Post', schema)`. Then domain rules live on the entity, the hexok way.
- `ref()` and `many()` are the only field helpers. Everything else is plain Zod. A field's label for a client is its name in words, or its Zod `.meta({ title })`.
- `label: { singular, plural }` is optional, and it defaults from the slug (`deal_stages` reads "deal stage" and "deal stages"). Generated summaries and the admin use it. A join collection's label comes from its `through` slug ([0033](decisions/0033-the-catalog-carries-lattice-facts-and-the-admin-derives-its-ui.md)).
- Only `z.object()`. Unknown keys are stripped. A loose object's index signature would reach every client type.
- `id`, `createdAt`, `updatedAt`, `and`, `or`, `if` and any name starting with `_` are reserved field names. A slug may not start with `_` or end with `_versions`, and a method or relation may not be `upsert` ([0067](decisions/0067-lattice-reserves-names-for-later-generated-code.md)).
- No `z.date()` and no transforms (`.transform()`, `.pipe()`, `z.preprocess`, codecs), anywhere in the schema. A Date reaches an HTTP client as a string, and a transform hides the field's kind from `Where`. Normalizing belongs in a `beforeChange` hook. `collection()` throws at definition time and, for top-level Dates, fails to compile.
- `createdAt` and `updatedAt` are ISO 8601 strings, not `Date`. ts-pf sends JSON, so a `Date` would reach an HTTP client as a string while its type said `Date`.
- `serverFields: ['number']` names fields only the server writes ([0049](decisions/0049-server-fields-are-listed-and-numbered-by-the-store.md)). Create and update input leave them out, so one a client sends is dropped. Output, `Where`, `Sort` and repo writes keep them. A schema default, an override of create, `beforeChange` or a repo write sets one. `.collection()` throws when it exposes create and nothing could set a required one. `C.clientInput` is create's input.
- A collection names no use case classes and no access rules. Methods, overrides and access attach where the app composes ([0018](decisions/0018-methods-and-overrides-attach-in-the-framework.md), [0021](decisions/0021-access-attaches-at-composition.md)).

### Compose and build

```ts
// app/use-cases/context.ts: the app's one use case family
export const AppUseCase = family({
  actor: actorSchema,                        // the app's actor, built by @hexok/auth at the edge
  actorId: (actor) => actor.userId,          // the id log lines carry
  tenantOf: {                                // the call's tenant, by tenant field (0047)
    organizationId: (actor) => (actor.support ? tenancy.bypass : actor.organizationId),
  },
})

// servers/rpc/contract.ts: the definition. No ports, so clients and codegen can import it.
export const lattice = framework({
  family: AppUseCase,
  errors: { declared: clientErrors, map: toRpcError }, // the app's servers/rpc/errors.ts
})
  .collection(Users)
  .collection(Posts, {
    methods: { publish: PublishPost },
    overrides: { delete: ArchivePost },
    access: {
      read: () => true,
      update: ({ actor }) => ({ authorId: { eq: actor.userId } }), // a Where on Posts
      delete: ({ actor }) => actor.roles.includes('admin'),
      publish: ({ actor }) => actor.roles.includes('editor'),      // a method's own action
    },
  })
  .collection(Categories)

export const contract = lattice.contract

// servers/app.ts: the wiring
const { app, useCases, repos, onError } = lattice.build({
  store,                         // a started CollectionStore: new MongoStore({ url, database }), then await store.start()
  events: domainEvents,          // hexok Port over @hexok/queue
  methods: ({ repos }) => ({ posts: { publish: new PublishPost({ posts: repos.posts, email }) } }),
  overrides: ({ repos, generated }) => ({ posts: {
    update: new UpdatePost({ update: generated.posts.update }), // adds a rule, then runs the generated update
    delete: new ArchivePost({ posts: repos.posts }),            // changes what delete does
  } }),
})
```

- The definition (`framework({ family, errors })` and `.collection()`) gives `contract` with no store and no publisher. The wiring (`build({ store, events, access?, methods, overrides })`) needs both ([0018](decisions/0018-methods-and-overrides-attach-in-the-framework.md), [0020](decisions/0020-collection-events-join-the-app-catalog.md)).
- `.collection(C, { access, operations, fields, methods, overrides })` declares the access functions, the generated operations clients can call, the field rules and the classes. `access` is required ([0021](decisions/0021-access-attaches-at-composition.md)), and `fields` is required exactly when `C` has maskable fields. The classes' static schemas type the contract, so the definition module imports the use case classes; they load with no ports or I/O, and a browser client imports the contract with `import type`.
- `operations` lists the generated operations to expose: all seven when left out, none when empty. One left out is not in the contract, `useCases`, the catalog, OpenAPI, MCP or the admin, and over HTTP it is ts-pf's `404` for an unknown procedure. A collection that exposes nothing, like a join collection, has no slice. Repos, refs, population, `onDelete`, events, methods, `access` and scopes do not depend on the list ([0066](decisions/0066-access-is-not-exposure-and-the-list-is-a-literal.md)). The list is a literal: one typed `Action[]` or chosen with a condition is a compile error. Overriding an operation that is left out is a compile error and a throw.
- `build()` takes one factory each for methods and overrides. Each receives the typed `repos` and `transaction`, and the overrides factory also receives `generated`, and returns one instance per declared class, keyed by slug and then name, the same shape as the contract. Each is required exactly when a collection declared one. The overrides factory's `transaction` gives `work` the same `generated`, bound to the transaction.
- A `Repo<C>` has `get(id, scope)`, `getMany(ids, scope)`, `find({ where?, sort?, limit?, after? }, scope)`, `count(where, scope)`, `countBy({ field, where?, limit? }, scope)`, `insert(data, scope, { id? })`, `next(field, scope)`, `update(id, patch, scope, { if? })` and `remove(id, scope, { if? })`, typed from `C`. It stamps `id`, `createdAt` and `updatedAt` like the generated operations, and runs no hooks, events or access: it is trusted, like a hexok repository. `insert` takes the schema's input type and parses it as `create` does, so defaults apply and a bad document is `VALIDATION`. `update` writes its typed patch as given, without re-validating the merged document as the generated update does. A key set to `undefined` removes the field. `next` counts up a server field's numbers, 1 first, for each tenant.
- A repo write's `if` is a `Where` ANDed with the scope in the store's one update or remove, so a check and its write cannot race. A row that fails it is left alone and the call returns null, as a missing row does. `insert`'s `id` replaces the new UUID, for a row that shares another's id. An existing id is `CONFLICT`. Every `Where` a repo takes is checked as an access answer is, so an undefined operand throws instead of dropping a clause ([0041](decisions/0041-repo-writes-take-a-condition-and-an-id.md)).
- The scope is required: the call's `Scope<C['slug']>` from `ctx.access.scope(C, action)`, `tenancy.scope(C, tenantId)` for server code inside one tenant, or `unscoped` for trusted code that acts for no caller. A row outside the scope acts as missing, and a scope for another collection throws ([0023](decisions/0023-access-reaches-use-cases-through-the-call-context.md)). On a tenanted collection, `insert` stamps the scope's tenant and `next` counts for it, neither takes `unscoped`, and `update` never writes the tenant field ([0047](decisions/0047-tenant-of-is-a-map-by-tenant-field.md)).

| Output | What it is | Used by |
| --- | --- | --- |
| `contract` (on the definition) | A ts-pf `router` of every collection | Clients, `@ts-pf/openapi`, `@ts-pf/codegen`, the admin |
| `app` (from `build()`) | The implemented ts-pf router | `FetchHandler`, `createLocalClient`, `@ts-pf/mcp` |
| `useCases` | hexok `UseCase` instances, such as `useCases.posts.create`: the generated one, or the override or method instance that serves the procedure, each precisely typed | Workers, scripts, tests |
| `repos` | `Repo<C>` per collection, the same objects the factories received | Hand-written use cases and event handlers |
| `transaction` | `transaction(async ({ repos, generated, events }) => …)`: `CollectionStore.transaction` with all three bound to the transaction, typed `Transaction<R, G, E>`. A use case's dep names only the repos, generated operations and events it uses. `generated` holds the overridden operations in the overrides factory's, and nothing in the others. `events.publish(event)` and the generated events join one list, which is stored or published as [Delivery](#delivery) says ([0050](decisions/0050-events-can-be-stored-in-an-outbox-with-the-write.md)) | Hand-written use cases that write more than one row, or write and publish |
| `onError` | `onError(logger)` for `FetchHandler` | The HTTP edge |
| `clientError` | `clientError(error)`: the ts-pf error the procedures send for a `LatticeError`, or undefined for any other. Core also exports `latticeErrors`, the declared errors with their statuses | An app's own routers, such as sign-in |
| `ensure` | `ensure()`: creates each collection's declared indexes through the store. Await it after `store.start()`, before serving | The app's startup |
| `context` | `context({ actor, logger })`: a `FamilyContext` with the call's `access`. Make one per call or per job | Direct `useCases.*.execute` callers |

### What each collection generates

Every write returns the document: `create` and `update` the stored one, `delete` the one it removed.

- `create` sets `id` (a UUID), `createdAt` and `updatedAt`. Clients cannot set them.
- `update` is a partial patch. A patch never applies schema defaults, so an omitted field keeps its stored value. `null` clears an optional field with no default: the key is removed. A nullable field stores `null`, and a required or defaulted field refuses `null` at its path. Its summary says so. The merged document is validated with the whole schema, so an object-level `.refine()` holds on update as on create. A refinement checks input only: outputs are built from the schema's fields plus the system and tenant fields, so a refined collection works with refs, population and masked fields. A stored key the schema no longer has is removed. Only changed fields and `updatedAt` are written. A stored document that no longer fits the schema fails `update` until a migration fixes it.
- `get`, `update` and `delete` on a missing or out-of-scope id throw `NOT_FOUND`.
- Each generated use case parses its own input, because hexok passes `execute` the value it was called with, and a direct caller passes the schema's input. A transport has already parsed a client's input ([0065](decisions/0065-a-transport-parses-input-once.md)).

- Use cases, in the app's one family: `posts.find`, `posts.count`, `posts.countBy`, `posts.get`, `posts.create`, `posts.update`, `posts.delete`, plus `posts.categories.list` and `posts.categories.set` for each `many()` relation.
- A contract slice: `posts.find`, `posts.count`, `posts.countBy`, `posts.get`, `posts.create`, `posts.update`, `posts.delete`, `posts.publish`, and `posts.categories.*`.
- Event classes: `posts.created`, `posts.updated`, `posts.deleted`, for the app's catalog.

### Custom methods and overrides

A custom method is a normal hexok use case in the app's one family ([0007](decisions/0007-one-use-case-family-per-app.md)). `family()` builds that family on hexok `UseCase.context`, so generated, overridden and custom use cases share one context type and one guard chain:

```ts
export class PublishPost extends AppUseCase('posts.publish', {
  collection: Posts,
  input: z.object({ id: z.string() }),
  output: Posts.output,
}) {
  constructor(private readonly deps: { posts: Repo<typeof Posts>; email: EmailSender }) { super() }
  async execute(ctx: UseCase.Ctx<typeof AppUseCase>, input: { id: string }): Promise<Doc<typeof Posts>> {
    const scope = await ctx.access.scope(Posts, 'publish') // the guard has already refused `false`
    const post = await this.deps.posts.get(input.id, scope)
    if (post === null) throw LatticeError.NOT_FOUND({ collection: Posts.slug, id: input.id })
    /* change, save with the same scope, publish an event */
  }
}
```

- The family guards check the actor, check access for the action (`publish`), and refuse a `where` or `sort` on a withheld field, before `execute`. A guard cannot hand `execute` a value, so `execute` asks `ctx.access` for its scope; the answer is kept on the context, so access runs once per call. The scope also carries the tenant clause.
- The class's `collection` static and its token (`posts.publish`) must match where it is attached. `execute` must take the class's `input` schema output and return its `output` schema output.
- The app constructs the instance in `build()`'s `methods` or `overrides` factory, as hexok requires, with the typed `repos` it receives. `build()` is a type error when a declared method or override has no instance or an instance of another class, the same completeness check as ts-pf `impl.router()`, and it checks `instanceof` at runtime.
- `overrides: { delete: ArchivePost }` swaps one generated operation. The class must accept and return the generated operation's types, so clients see no change.
- An override that adds a rule calls the operation it replaces ([0036](decisions/0036-an-override-can-call-the-generated-operation.md)). The overrides factory receives `generated`, which holds only the declared overrides: `generated.<slug>.<operation>(ctx, input)`, and `generated.<slug>.<relation>.<op>` for a relation. It runs the operation's body: the input parse, the access scope, hooks, the store write and events. It runs none of the family's guards, logging or spans, which the override's own use case ran, so each runs once. It returns the stored `Doc<C>`, and the router masks the override's result. The override's `execute` declares `CreateInput<C>` or `UpdateInput<C>`, checks, and returns `generated`. The crm's `UpdateDeal` and `CreateDeal` refuse a won or lost stage that way, so only `deals.close` closes a deal.
- On a collection with server fields, the create body takes their values apart from the input: `generated.deals.create(ctx, input, { number })`. `execute` can receive the caller's raw object, so values spread into `input` could let a client set a server field. Create's access is asked before they are added. The crm's `CreateDeal` takes a number from `next` and passes it to the generated create, in one transaction.
- A body checks what its own action needs, as the guards do and through the same helpers: create's access with its parsed data, a withheld field in a patch or a query, and populate keys. A body called from another operation's override skips nothing.
- An override that changes what the operation does, such as `ArchivePost`, writes through `repos` and publishes its own events.
- Slugs and method names cannot be ts-pf implementer keys (`$context`, `use`, `useAfter`, `middleware`, `router`), and a method cannot reuse a generated operation's name or `upsert`.
- A method publishes its own events from the app's catalog. Generated event classes cover CRUD only.
- A method also declares `summary` and `effect` statics, which become its procedure's `docs` and `mcp` meta, so MCP and the admin describe it from one place. A method without them is a compile error and a throw at `.collection()`. An override with either is too: it keeps the generated operation's meta.

### Hooks

Collection hooks transform data and nothing else: `beforeChange` and `afterRead` ([0019](decisions/0019-hooks-are-before-change-and-after-read.md)). They run inside the generated use cases, in this order: validate input (on update: read, merge, validate the merged document), `beforeChange`, store write, `afterRead` on every returned document. `beforeChange` receives `{ data, operation, previous? }`, where `data` is the whole document after the change on create and update alike. On a collection with server fields, create's `data` has only the ones an override gave, and create checks the whole document after the hook: a missing or invalid server field is a plain `Error`, and any other issue is `VALIDATION`. It takes only the server fields from that parse, so the client's values are stored as the hook returned them. On create and update, a server field the hook leaves out keeps its value. There is no `beforeValidate`: ts-pf validates input at the edge before any Lattice code runs. Business rules belong in an entity method or an override. Side-effects after a change are event handlers. Cross-cutting behavior (tracing, logging, timing) and error handling use the family's hexok `hooks()` and `onCatch`.

## Storage

Every collection talks to one hexok port, `CollectionStore`. MongoDB is the default adapter ([0002](decisions/0002-mongodb-is-the-default-store.md)). One `build({ store })` serves every collection today. A per-collection store, so one app can keep collections on different clusters or regions, is not built yet.

```ts
abstract class CollectionStore extends Port('CollectionStore') {
  abstract ensure(collection: string, indexes: readonly Index[]): Promise<void> // creates missing indexes, never drops one
  abstract find(q: FindQuery): Promise<Page>                                     // { docs, next }; where, sort, optional, limit, after
  abstract get(collection: string, id: string, where?: AnyWhere): Promise<StoredDoc | null>
  abstract getMany(collection: string, ids: readonly string[], where?: AnyWhere): Promise<StoredDoc[]>
  abstract insert(collection: string, doc: StoredDoc): Promise<void>            // leaves out undefined keys; CONFLICT on an existing id or a unique index
  abstract update(collection: string, id: string, patch: Patch, where?: AnyWhere): Promise<StoredDoc | null> // CONFLICT on a unique index
  abstract next(sequence: string, tenantId?: string): Promise<number>           // a counter per pair, 1 first
  abstract remove(collection: string, id: string, where?: AnyWhere): Promise<StoredDoc | null>
  abstract count(collection: string, where?: AnyWhere): Promise<number>
  abstract countBy(q: CountByQuery): Promise<Groups>                            // { groups: { key, count }[], more }; collection, field, where, limit
  abstract transaction<T>(work: (store: CollectionStore) => Promise<T>): Promise<T> // as atomic as the store can be
}

type Index = { fields: Record<string, 1 | -1>; unique?: boolean; present?: readonly string[] } // key order is the index's order
```

- `where` on `get`, `update` and `remove` carries the access and tenant filter, so a write never touches a row the caller cannot see.
- `getMany` exists for relation population. It is one query per collection per request, and core makes those queries together.
- Calls on a transaction's store may be made together. A store whose database cannot run them together runs them one at a time. `MongoStore` gives each run of `work` its own `TransactionCalls`, which runs them in order, except `ensure`, which takes no session. A call builds its filter, update or document when it is made, and sends it in its turn. A filter's `in` and `nin` lists are copied, and other nested values are not. Calls made before `work` ends finish before it commits, rolls back or runs `work` again, and a later call throws. A nested `transaction` is not a call, so its caller awaits it ([0054](decisions/0054-a-store-takes-a-transactions-calls-together.md)).
- A transaction's rollback gives its numbers from `next` back. Two calls get the same number only if the counter went back, such as after a rollback, a failover or a restore. `MongoStore` counts with `$inc` on a `_sequences` document, whose `_id` is the JSON of `[sequence]` or `[sequence, tenantId]`; migrations rely on that layout. `MemoryStore` keeps a counter where it is on a rollback when a call outside the transaction has taken a later number ([0049](decisions/0049-server-fields-are-listed-and-numbered-by-the-store.md)).
- Adapters use a hexok `Mapper` when the stored shape differs. `MongoStore` maps `id` to a string `_id`.
- A collection declares `indexes: [{ fields: { stage: 1, createdAt: -1 }, unique?, present? }]`. Fields are the stored document's, including the system and tenant fields, and an unknown one is a compile error. `present` lists fields of a unique index; the index covers only rows where each has a value ([0043](decisions/0043-a-unique-index-can-skip-rows-without-a-value.md)). A ref gets its own lookup index unless a declared one without `present` starts with the same keys. When a `present` index has exactly the lookup's keys, the lookup index adds `id`, since MongoDB refuses two indexes with the same keys. `build().ensure()` passes them to `store.ensure()`. A tenanted collection's indexes usually lead with the tenant field; Lattice does not add it. A unique one must include it ([0044](decisions/0044-a-tenanted-unique-index-includes-the-tenant-field.md)).
- Field names cannot contain `.`, start with `$`, or be `_id`. Mongo would read them as paths, operators or the id. `collection()` rejects them at compile time and at runtime.

### MongoStore

`@latticecms/store-mongo` is the default adapter. It owns its `MongoClient` ([0025](decisions/0025-mongo-store-owns-its-client.md)):

```ts
const store = new MongoStore({ url: env.MONGODB_URL, database: 'crm', client?: MongoClientOptions })
await store.start() // connects and pings; a second start() joins a pending one
// … serve …
await store.stop()  // closes the client
```

- A call before `start()`, during it, or after `stop()` rejects with `MongoStoreError` (`NotStarted`, `Starting`, `Stopped`), using ioredis-lifecycle's names.
- Each collection is a Mongo collection of the same name. `Where` translates one to one; `exists` follows Lattice's null rule, not Mongo's `$exists`, and `contains` is an escaped, case-insensitive regex. Filters are combined with `$and`, never spread, so a filter on `id` cannot replace the id lookup.
- A duplicate key (11000) on a write is `CONFLICT` with `{ collection, id, fields }`, `fields` from the error's `keyPattern`, or `[]` without one. `ensure` runs `createIndex`, with `present` as a `partialFilterExpression` of every `$type` but null, array and the deprecated ones, such as undefined, and an options conflict or a unique index over duplicates passes through.
- Sorts follow three plans. With no ascending optional key, it uses a plain sort, served by an index, because Mongo already puts null last on a descending key. When the first key is the only ascending optional one, it runs two queries: rows with a value (index-served), then rows without, only when the page is short, and never once the cursor is past the values. Any other ascending optional key uses an aggregate with a computed missing flag, which sorts in memory.
- Two known differences from `MemoryStore`. Mongo orders strings by UTF-8 bytes, which differs from JavaScript only for U+E000–U+FFFF against astral characters. `contains` folds case differently outside ASCII.
- Tests run on `mongodb-memory-server`: one single-node replica set per run, pinned to mongod 8.0.14, with a database per test.
- A store keeps a value as JSON would ([0059](decisions/0059-stored-values-follow-json-for-undefined.md)): a key set to `undefined` is left out, at any depth, and an `undefined` array element is `null`. `stored()` in `@latticecms/core/store` does it, and both stores call it in `insert` and on each `update` value. Core calls it when it makes a new document too, so the result and the `created` event equal the row. A `Patch` sets each key it has; a top-level key set to `undefined` removes the field (Mongo `$unset`). It can never change `id`. `collection()` refuses a schema the rule would break: a required key that keeps `undefined`, or an array or tuple element that keeps `undefined` and refuses null, at any depth.
- Every store call that takes a `where` throws a plain `Error` naming the field when a field has no operator or an operator is `undefined` (0059). Mongo would read `{ field: {} }` as equality with `{}`, and a dropped operand widens the filter. A client's `where` is `VALIDATION` for the same filter.
- `MemoryStore` ships in `@latticecms/core` for tests and examples, the way `@hexok/logger` ships `MemoryLogger`. It enforces indexes as Mongo does: a missing field keys as null, an array keys each element, two array fields in one index throw, a row that `present` leaves out has no keys, `ensure` rejects a unique index over existing duplicates, and it rejects an index whose keys exist with other options. Each transaction hands `work` a store of its own, as a Mongo session binds calls, and undoes that store's writes on a throw. Transactions run one at a time. One started on the root store from inside `work`, found by async context, runs beside it, as Mongo's separate one does. A CONFLICT aborts a transaction: Mongo then retries `work` until it times out, and `MemoryStore` throws at once.
- A store receives a parsed `AnyWhere`, not the typed `Where<Doc>`: validation happened before it.

### Writing a store adapter

An adapter package imports `@latticecms/core/store`: `CollectionStore`, the port types (`StoredDoc`, `Patch`, `FindQuery`, `Page`, `Index`, `AnyWhere`, `FieldOps`), `stored`, which keeps a value as a store must (0059), and the cursor helpers (`orderOf(sort, optional)`, `after`, `encodeCursor`, `cursorValues`). It never gets the input schemas or the in-process matcher. The port is outside semver until a second store ships; calling a store from app code is public (core's README, "Stability").

- `FindQuery.optional` names the sort fields a document may lack, filled by core from the output schema ([0037](decisions/0037-an-optional-field-sorts-with-missing-values-last.md)). A store orders a document with no value (missing or null) for an optional key after every document with one, in either direction, and ties it with the others that lack one. Where no ascending key is optional, a plain sort is enough. A required key orders as before.

The conformance suite, `@latticecms/core/store/conformance`, is data: `storeCases`, each `{ name, run(store) }`, asserting with `node:assert/strict`. Any test runner runs it, and core takes no runner dependency. The adapter gives each case a fresh store:

```ts
import { storeCases } from '@latticecms/core/store/conformance'

describe('MongoStore conformance', () => {
  let store: MongoStore
  beforeEach(async () => { store = await freshStore() })
  afterEach(() => store.stop())
  it.each(storeCases)('$name', ({ run }) => run(store))
})
```

`MemoryStore` passes the same suite. When a case needs a capability some stores lack, such as transactions, it declares it, and an adapter filters `storeCases`; until then the suite has no options.

### Where filter

`Where<Doc>` is typed from the collection's document, system fields included. Each store translates it; nothing else reaches the database. A query on a field the schema does not have is a type error and a `VALIDATION` error at runtime.

| Field kind | Operators |
| --- | --- |
| string | `eq`, `ne`, `in`, `nin`, `gt`, `gte`, `lt`, `lte`, `contains`, `exists` |
| number | `eq`, `ne`, `in`, `nin`, `gt`, `gte`, `lt`, `lte`, `exists` |
| boolean, enum (string or number literals) | `eq`, `ne`, `in`, `nin`, `exists` |
| array of strings, numbers or enums | `has` (an element equals the value), `nhas` (no element does), `exists` |
| object, other arrays, anything else | `exists` |

- Several fields, or several operators on one field, all have to match. `and` and `or` take one or more filters and nest.
- Null and missing follow MongoDB's query semantics: `eq: null` matches null or missing, `ne` and `nin` match missing, and a comparison with null or missing is false. A missing or null array has no elements: `has` does not match it, and `nhas` does. `has` and `nhas` refuse a null operand. `exists` asks whether a field has a value, so null does not exist.
- Strings compare by code unit, so ISO timestamps order correctly. `contains` is a case-insensitive literal substring, never a regex.
- One operator table drives the type and the validator. A field's kind is decided from the values it accepts, the same way on both sides, and a table test checks every Zod field form.
- The generated `find` takes `where`, and ts-pf validates it with the same schema.

Pagination is cursor-based ([0008](decisions/0008-cursor-pagination.md)): `limit` + `after`, ordered by the `sort` fields plus `id`.

- `sort` is an array such as `['-createdAt', 'title']`, not an object, because Zod rebuilds object keys in shape order and would reorder the priority. String, number and enum fields sort, optional and nullable ones included. A row with no value comes after every row with one, in either direction ([0037](decisions/0037-an-optional-field-sorts-with-missing-values-last.md)). A sort item is an enum of the sortable keys, ascending and descending, so a client sees every valid key; codegen types it as a union of literals. The default is `['-createdAt']`; `id` is always the last tiebreak.
- `limit` is 1 to 100, default 20. Both defaults are Zod defaults in `find`'s contract input, so the catalog and OpenAPI show them; `Repo.find` reads the same constants.
- A cursor is opaque base64url JSON of the sort and the last document's sort values, with null for a missing one. A cursor from another sort, or a malformed one, is `VALIDATION`. It is not signed: a forged cursor only moves the page start, and `where` still applies.
- The keyset predicate is itself a `Where` (`or` of `eq`/`gt`/`lt` clauses), so a store applies it as it applies any filter and has no pagination code of its own. A total comes from the generated `count` operation, `posts.count({ where })`, which a client calls beside `find` ([0026](decisions/0026-totals-come-from-a-count-procedure.md)). It costs a second query, so admin tables call it and APIs usually don't. Page numbers are not offered, because skip-based pages slow down on large Mongo collections.
- Per-key totals come from `countBy({ field, where?, limit? })`, which returns `{ groups: { key, count }[], more }` from one aggregation ([0046](decisions/0046-a-grouped-count-is-its-own-operation.md)). It is its own operation, not a `count` option, because ts-pf types an output from a list of expansions, not from a scalar input. An array field counts each distinct element once per document; missing, null and `[]` count under `null`. Groups sort by count, then key; past `limit` (at most 1000) the result is cut and `more` is true. A client's `key` is the wide `string | number | boolean | null`; `Repo.countBy` types it from the field. The tenant field is `VALIDATION` unless the call bypasses tenancy.

### Indexes and migrations

- Indexes are declared on the collection. `ensure()` creates missing ones at startup and never drops one.
- Data migrations are `{ id, name, up({ db, session?, signal, logger }) }` objects in an explicit list. `migrate(store, migrations, { logger })` from store-mongo runs the pending ones in order, forward only, and `lattice migrate` calls it. A `_migrations` collection records what ran. A lease lock in `_migrations_lock` stops two processes running them at once; the second waits ([0027](decisions/0027-migrations-lock-in-the-database-they-migrate.md)). A migration is pending when its id has no record. `pendingMigrations(store, migrations)` lists the pending ones after the same checks, with no lock and no writes, so a process can refuse to start until a deploy step migrates.
- There is no schema migration step for Mongo. A breaking field change is a data migration.

## Relations

Relations are IDs plus explicit join collections ([0004](decisions/0004-no-database-joins.md)). The database never joins, so two related collections can sit in different stores, clusters or regions.

| Kind | Declared with | Stored as |
| --- | --- | --- |
| Belongs to one | `authorId: ref('users', { onDelete? })` | An ID field on the child |
| Many to many, or one to many with metadata | `many('categories', { through, fields })` | A join collection, such as `post_categories`, with `postsId`, `categoriesId` and the `fields` |
| A short ordered list with no metadata | `tagIds: z.array(ref('tags'))` | An ID array on the parent, capped by the schema's `max()` |

Join collections are derived from `many(target, { through, fields?, onDelete? })` ([0028](decisions/0028-relations-delete-in-a-store-transaction-as-system-work.md)). The join collection `through` holds `<parent>Id` (cascading from the parent), `<target>Id` (with `onDelete`, `restrict` or `cascade`) and `fields`. It has the system fields, the parent's tenant field, its own events, a unique index on the pair, and a `Repo` in `repos`. It gets no CRUD slice. Each relation adds two operations to the parent's slice. `list` is exposed with the parent's `get`, and `set` with its `update` ([0066](decisions/0066-access-is-not-exposure-and-the-list-is-a-literal.md)):

- `posts.categories.list({ id, where?, sort?, limit?, after? })` returns `{ docs: Link[], next }`. It runs the parent's `read`: the parent is fetched under that scope, so a parent outside it is `NOT_FOUND`.
- `posts.categories.set({ id, links })` replaces the set by diffing: removed links are deleted, new ones inserted, changed fields updated, and unchanged links keep their id. It runs the parent's `update`, inside a transaction, with up to 1000 links and an event per change. A bypass cannot `set`.
- A ref's JSON Schema carries `x-lattice-ref: '<slug>'` wherever the field appears, including a join collection's ids, so a client knows where an id points. The runtime marker and the meta are written together in `ref()`.
- A ref refuses an empty id with "Choose the <singular>" from `labelOf(slug)`, or "Choose one" when `labelOf` cannot singularize, so a required ref needs no `.min(1)`. Its JSON Schema says `minLength: 1`. A check the app chains after it adds a second issue; it does not replace core's.
- Both are family use cases, overridable with `overrides: { categories: { set } }`. A relation name cannot be a field, an action, a method or an override, and `many()` cannot target its own collection.

### Population

- A read takes `populate: ['authorId', 'categories']`, one level deep in v1. `get` populates refs and `many()` relations. `find` and a relation's `list` populate refs only, so a call that type-checks is bounded no matter the data: `many()` on `get` is capped by `set`'s 1000 links, and `posts.categories.list({ id, populate: ['categoriesId'] })` pages through a post's categories with their documents.
- Lattice collects IDs per target collection and calls `getMany` once each. Access and tenancy filters apply to the populated documents too. A target populates whatever operations it exposes.
- A populated document the caller may not read, or one that no longer exists, comes back as `Withheld`, `{ id }` only. A target whose `read` is `false` withholds every document and does not fail the read. `afterRead` runs on populated documents.
- An overridden `get`, `find` or `list` does not populate: its output is plain, so the client type never claims documents the override did not fetch.
- Output types follow `populate`: `authorId` is a `string`, or `User | Withheld` when populated, where `Withheld` is `{ id }`. A caller narrows with a system field, `'createdAt' in post.authorId`: a schema field can be maskable or optional, and differs between collections. ts-pf types this through expandable outputs, so every client gets it without a wrapper ([0022](decisions/0022-populated-reads-use-ts-pf-expandable-outputs.md)).

- `ref(slug)` takes a slug, so two collections can refer to each other. A slug that is not in the framework fails `build()` and `.contract`, in its type and at runtime. The ref marker is a Zod check, so `.min()`, `.optional()` and `z.array()` keep it.
- A write does not check that the referenced id exists: it would cost a query per write, cannot work across stores, and still races a delete. `onDelete` keeps refs from dangling, and population shows a missing target as `Withheld`.
- `ensure()` adds an index for each ref field, led by the tenant field.

### Deleting a parent

Each `ref()` and `many()` declares `onDelete`: `restrict` (default), `cascade` or `nullify` ([0028](decisions/0028-relations-delete-in-a-store-transaction-as-system-work.md)).

- The generated delete runs inside `store.transaction()`. MongoStore uses a transaction on a replica set, and otherwise runs in order with the parent last.
- It plans first: every `restrict` child, however deep, is counted before any write, and one blocks the delete with `REFERENCED`. Then it nullifies, then deletes cascaded children deepest first, then the parent.
- `restrict` counts every referring row in the parent's tenant, whatever the read filter hides, so an archived deal blocks deleting its company. An archived row can be restored, and would then refer to nothing ([0062](decisions/0062-restrict-counts-every-row-inside-one-tenant-field.md)).
- `nullify` unsets an optional ref, nulls a nullable one, or pulls the id from an array. It is a compile error on a required ref. Arrays of refs cannot cascade.
- Cascade recurses and stops at cycles. Each child emits its own `deleted` or `updated` event. With an outbox, all events are stored in the transaction. With a publisher, they publish after it commits.
- The child steps are system work: they skip the caller's access functions. They carry the parent's tenant clause, so another tenant's row neither blocks nor is touched. A global parent's children are found across tenants. Any `onDelete` between two tenant fields throws at `build()`, `restrict` included: the parent's clause cannot check a field that holds another kind of id ([0062](decisions/0062-restrict-counts-every-row-inside-one-tenant-field.md)). So does a cascade from a tenanted collection to a global one, directly or through other global ones, if any tenanted collection refers to that global one, whatever that ref's `onDelete`. A cascade from a global parent fails at a tenanted row whose tenant is missing or not a string, if a tenanted collection refers to that row's collection ([0047](decisions/0047-tenant-of-is-a-map-by-tenant-field.md)).
- A cascade never bypasses a soft delete: a collection that overrides `delete` cannot have a `cascade` ref.
- An override of `delete`, and `Repo.remove`, do not run `onDelete`.
- Different stores (later phases): `restrict` is checked before the delete; `cascade` and `nullify` run in an event handler on `<parent>.deleted`. They are eventually consistent and must be idempotent.

## Auth, access and tenancy

Authentication stays in `@hexok/auth` at the edge ([0006](decisions/0006-use-cases-receive-the-actor.md)). Lattice sees only the app's actor, checks access in a family guard, and scopes every query to the actor's tenant.

### Authentication

The edge authenticates, and Lattice never imports `@hexok/auth`. A ts-pf context function reads the credential, `@hexok/auth`'s `Sessions` (or `resolving()`) turns it into the user, and the edge builds the actor. Lattice parses the actor against the family's actor schema. Swapping to the company IdP changes the composition root only.

The edge's context is `CallContext<ActorInput>`, `{ actor, logger }`: the actor as the schema's input, which Lattice parses once per call. A use case's `FamilyContext<Actor>` has the parsed output and `access`. `Family<Actor, TenantFields, ActorInput>` carries both types, and `ActorInput` defaults to `Actor`. Its `actor` is typed as a valid actor's input, so an edge cannot hand Lattice "no actor" without a cast. A context whose actor did not parse has no actor: reading it throws `UNAUTHORIZED`, and the family's first guard refuses the call before anything reads it. The edge refuses a missing or bad credential itself, with 401 `UNAUTHORIZED`. Lattice rejects a present but invalid actor with the same code. app-template differs: its edge passes an anonymous caller, and a guard refuses it.

The active organization comes from a request header, `x-organization-id` in `examples/crm`. The edge checks membership on every request, with one indexed `count` on the app's `memberships` collection, before the actor exists. So `tenantOf` reads only a checked organization ([0030](decisions/0030-the-edge-checks-membership-per-request.md)). No organization, not a member, and no such organization are one 403 `FORBIDDEN`. Each refusal's reason is logged, never sent. The session holds only the user. A support actor comes from server config, never from the request.

Procedures with no actor, such as login and logout, live on the app's own small ts-pf router (`/auth` in the crm), outside the Lattice families. So does the crm's `organizations`, which lists the caller's organizations by name for a switcher: it needs a session but no organization, and reads memberships and the global `organizations` collection as trusted edge code. In the crm, password hashes live in a store collection that Lattice never registers, so no contract, MCP tool or OpenAPI document can describe them.

### Access

Access is a hexok port, so the decision engine can be replaced:

```ts
abstract class Access<Actor = unknown> extends Port('Access') {
  abstract check(request: AccessRequest<Actor>): Promise<boolean | AnyWhere>
  // The subset of `fields` (the collection's maskable fields) this actor may read. Omitted means withheld.
  abstract readable(request: { actor: Actor; collection: string; fields: readonly string[] }): Promise<readonly string[]>
}

type AccessRequest<Actor> = {
  actor: Actor
  collection: string
  action: 'find' | 'count' | 'countBy' | 'get' | 'create' | 'update' | 'delete' | (string & {})  // custom methods too
  data?: unknown // create only: the parsed input
}

// CallContext<ActorInput> = { actor: ActorInput; logger }  // what a caller passes
// FamilyContext<Actor> = CallContext<Actor> & { access: CallAccess }  // the actor parsed
interface CallAccess {
  scope<C>(collection: C, action: string, data?: unknown): Promise<Scope<C['slug']>> // throws FORBIDDEN on false
}
```

- Access is a filter in the query ([0005](decisions/0005-access-and-tenancy-are-query-filters.md)).
- The port spans every collection, so its `Where` is untyped. The default adapter is typed per collection where the functions are declared.
- The default adapter reads each collection's `access` functions, Payload style. `find`, `count`, `countBy` and `get` run `read`. A missing function denies, and `access: {}` denies everything. A declared method with no function is a compile error. `access` takes every write whether or not `operations` lists it ([0066](decisions/0066-access-is-not-exposure-and-the-list-is-a-literal.md)). `read` is always a key: populating a ref and `ctx.access.scope(C, 'read')` use it, even when no read is exposed.
- A family guard checks access on every use case: generated, override and method. `false` is `FORBIDDEN`, logged once. Each function runs once per call. Create's answer is kept with a copy of its data, so the guard and the create body ask once; an override that changes the data, or a default that differs per parse (an id, a timestamp), asks again. Create's function receives the data parsed by the collection's client input: the guard and the body each parse, and an override parses before it asks. `ctx.access.scope` does not parse. With `.overwrite()` a second parse can change a value, so access would approve one that is not stored. Lattice's procedure handler adds `access` to each call's context; a direct caller makes one with `build().context()` ([0023](decisions/0023-access-reaches-use-cases-through-the-call-context.md)).
- `build({ access })` replaces the default adapter, such as with an adapter for another decision engine.
- A default filter, such as hiding soft-deleted rows, is a `read` filter: `read: () => ({ archived: { eq: false } })`.
- Access functions attach at `framework().collection(C, { access })`, where the actor type is known ([0021](decisions/0021-access-attaches-at-composition.md)). Each gets `{ actor }`, and `create` also gets `data`. `read`, `update`, `delete` and custom methods return `boolean | Where<Doc<C>>`; `create` returns `boolean`. A `Where` on a field the collection lacks is a compile error.
- A `Where` result is ANDed with the caller's `where` in `find`, and is the `where` of `get`, `update` and `delete`. A caller can only narrow it. Access is never checked by loading a row and then deciding.
- `CallAccess.scope()` checks every `Where` answer against the collection's output, from any adapter, before it reaches a store. As for a client's `where`, a field must name an operator and no operator may be `undefined`, so an undefined operand cannot drop a clause. It is stricter in one way: a field set to `undefined` is refused, not left out. A bad answer is an app bug, a plain `Error` naming each path, never a widened filter ([0005](decisions/0005-access-and-tenancy-are-query-filters.md)). An empty `or` matches nothing, so a filter built from an empty list is allowed.
- `false` throws one `FORBIDDEN` error. A row outside a `Where` is `NOT_FOUND`, so callers cannot probe for IDs.
- `Access` is Lattice's port, frozen at 1.0. hexok's authz is shelved, so no adapter is planned. Another decision engine fits as an adapter if it answers list reads with a filter and decides without loading the row ([0068](decisions/0068-access-is-lattices-own-port.md)).

### Field masking

A field can be withheld from some readers ([0031](decisions/0031-masked-fields-are-withheld-at-the-client-boundary.md)):

```ts
export const Deals = collection('deals', { schema, tenant: 'organizationId', maskable: ['amount'] })

framework({ family: AppUseCase }).collection(Deals, {
  access,
  fields: { amount: { read: ({ actor }) => 'support' in actor || actor.role === 'manager' } },
})
```

- `maskable` names schema fields only. The collection gains `clientOutput`, which is `output` with those fields optional. `ClientDoc<C>` is its type, and `Doc<C>` stays whole.
- `fields` is required exactly when the collection has maskable fields, with one rule per field. A rule gets `{ actor }` and returns `boolean | Promise<boolean>`. It runs once per call per collection, through `Access.readable`; the default adapter answers from `fields`, and a missing answer withholds.
- Masking happens at the implemented router, after `execute` and `afterRead`. So it covers generated operations, overrides, methods, relation `list` and `set`, population (under the target collection's rule) and the documents create and update return. A withheld field is absent. Client types show it as optional for everyone.
- Each maskable field schema carries a marker, as `ref` does, so a `pick`, `extend` or `shape.amount` clone is still found. Its JSON Schema also carries `x-lattice-maskable: true`, and it keeps the meta the app gave it, such as a `title`. At `build()`, Lattice walks every procedure's output. A required maskable field, or a schema it cannot see through (`z.lazy`, a transform or pipe, `z.custom`, `z.unknown`), throws. A method declares `Deals.clientOutput`.
- A family guard after access refuses a `where` (at any depth), a `sort` or a countBy `field` on a field withheld from the caller with `VALIDATION`, naming the path. That covers find, count and countBy on every path, including direct `useCases`. A cursor carries its sort, so it cannot carry a withheld value. A maskable field cannot be in a unique index, or be a `ref`.
- On update, a patch that names a field withheld from the caller, with a value or `null`, is `VALIDATION` at that field's path ([0035](decisions/0035-a-caller-cannot-update-a-field-withheld-from-it.md)). The same family guard checks it, on action `update`, before `execute`, so overrides are covered. The update, find, count and countBy bodies run the same check, from one helper, for a call through `generated`. Create keeps blind writes.
- In an app with a maskable or hidden field, the mask also cuts each object in an output to the keys its schema declares, as a Zod parse would. A union or an intersection keeps every key any branch declares. So an output that leaves a field out, such as a method's `clientOutput.pick({ name: true })` returning a whole document, never sends it. A record keeps every key its value schema allows. An object that passes unknown keys through, `z.map()`, `z.set()` or a recursive schema throws at `build()`, as an opaque schema does.
- Repos, direct `useCases` and events' `doc` are server code and stay whole. A document leaves the product through webhooks, which map it to their own payload.
- A maskable field stays in every client type, optional, because a rule can depend on the actor. `hidden` lists fields no client reads or writes: each is a server field, left out of `ClientDoc`, the client's `where`, `sort` and countBy (built from the collection's `queryOutput`), and create and update input ([0064](decisions/0064-a-hidden-field-is-the-servers-alone.md)). At runtime it stays in `clientOutput` as an optional `never` with the mask marker and `x-lattice-hidden: true`, so the mask removes it for every caller wherever an output declares it. Access `Where`s and trusted code read it. It is not a ref, and not also maskable or a server field.

### Tenancy

Row-level tenancy is the only built-in strategy ([0009](decisions/0009-strict-tenant-isolation-in-v1.md)). It covers the team's organization model.

- `family({ actor, actorId, tenantOf })` takes `tenantOf` as a map keyed by tenant field. Each entry returns the actor's tenant id, `tenancy.bypass` for a platform actor, or `tenancy.none` for an actor with no tenant of that kind. The edge picks the organization, and sets the platform flag, from the session, a header or server config. The actor schema validates both. `Family<Actor, TenantFields>` records the map's keys. A collection whose tenant field has no entry is a compile error and a throw ([0047](decisions/0047-tenant-of-is-a-map-by-tenant-field.md)).
- `tenancy.none` makes every valid call on that field's collections `FORBIDDEN`, before any access function runs. A populated ref into one is `{ id }`. An anonymous actor has no tenant, and what it may read is in a global collection.
- `CallAccess` keeps one answer per field for the call. Log lines and spans carry the tenant of the call's own collection, and run no other entry. A call on a global collection has no tenant in its log line.
- A collection with `tenant: 'organizationId'` gets that field in its output, `Doc`, `Where` and `Sort`, never in create or update input. Its JSON Schema carries `x-lattice-tenant: true`, so a client shows it read-only. Create stamps it after `beforeChange`, and update never writes it. A schema field with the tenant's name is a compile error.
- Every `Scope` is the tenant clause ANDed with the access `Where`, and carries `tenantId`. Another tenant's row is `NOT_FOUND`. A `tenantOf` entry that returns anything but a non-empty id, `bypass` or `none` fails the call, so a missing tenant never widens a filter.
- Join collections inherit the parent's tenant field.
- A collection without `tenant` is global, such as a lookup table.
- No cross-tenant sharing in v1. The tenant filter is one clause that the `Access` port can widen later (own organization OR shared to me), so an `Access` adapter can add sharing without changing collections.
- `tenancy.bypass` lets a platform actor (support staff, GodMode) read across one field's tenants. A bypass is read-only on that field's collections: generated writes and repo writes through its scope are `FORBIDDEN`. Its call line carries `tenancy: 'bypass'`, and each bypassed scope logs one `tenancy.bypass` line with the actor, collection and action.
- Server code names its tenant. An event handler uses `tenancy.scope(C, tenantId)`: the tenant clause and no access, and inserts through it are stamped. `unscoped` reads and writes every tenant, but cannot insert into a tenanted collection.
- Generated events of a tenanted collection carry `tenantId: string`. A method's own event declares `tenantId` and fills it from `scope.tenantId`.

Schema-per-tenant and database-per-tenant are possible by routing a collection's `store` per tenant. They are not built in v1.

## Events and side-effects

Events are hexok's event model plus the queue and broadcast ports ([0010](decisions/0010-collection-events-stay-in-the-product.md), [0011](decisions/0011-no-read-events.md)). Use cases publish events with a successful write; event handlers do the side-effects in the worker.

- `collection()` derives three hexok `Event` classes from the schema: `Posts.events.created`, `.updated` and `.deleted`, with tokens `posts.created`, `posts.updated` and `posts.deleted`. Payloads are `{ doc, actorId }`, plus `previous` on update and `tenantId` on a tenanted collection, typed from the schema. They hold no use case references, so the collection stays a pure declaration ([0020](decisions/0020-collection-events-join-the-app-catalog.md)).
- Events carry `doc` as stored (before `afterRead`). [Delivery](#delivery) says when they publish. An override that calls `generated` publishes what the generated operation does. Other overrides and methods publish their own events, through `transaction`'s `events`; Lattice publishes nothing for them.
- `actorId` is the family's `actorId` option, which the family exposes (`AppUseCase.actorId(ctx.actor)`), so log lines and events read one function.
- The app lists them in its own one catalog, next to its hand-written events. It passes `build({ events })` either its `DomainEventPublisher` or `outbox(DomainEvents)`. `build()` is a compile error when that cannot take every collection's events, and the error names each refused token. When `events` may be either, both are checked. `events` is required; an app with no subscribers passes a no-op publisher.

```ts
export class DomainEvents extends EventCatalog('domain-events', {
  postsCreated: Posts.events.created,
  postsUpdated: Posts.events.updated,
  postsDeleted: Posts.events.deleted,
  postPublished: PostPublishedEvent,
}) {}
```
- Handlers are hexok `EventHandler` classes, subscribed in the worker with one consumer group per handler. Delivery is at least once, so a handler stays idempotent with an id from the event's own data, such as `deal.closed:<deal id>`. Where the data has none, the app's subscriber can pass the outbox id to `handle` as a second argument, which the handler declares as optional and the subscriber's handler type must have. The crm's subscriber uses the id only in its logs and spans. A new group on `@hexok/queue-redis` starts at the earliest entry still in the stream, unless `startFrom` says otherwise. The crm's `MemoryQueue` gives an entry only to groups that had already subscribed.
- Collection events are domain events. They stay inside one product and may change with it.
- Another product never subscribes to them. The app maps a domain event to a versioned `@hexok/integration-events` message at the edge.
- Webhooks to customers are a handler that publishes through `@hexok/webhooks`, with its own webhook catalog, so internal fields never reach a customer endpoint.
- Live UI updates use `@hexok/broadcast` (at most once). Lattice does not publish to it by itself.

### What Lattice does not do

- No read events. Reads are logged and traced.
- No pattern subscriptions such as `/^collection\..*\.deleted$/`. A handler names its event, so the worker can check every subscription at startup.
- No event-driven control flow. A rule that must block a write is in the use case, not a handler.

### Delivery

`build({ events })` takes a publisher or an outbox ([0050](decisions/0050-events-can-be-stored-in-an-outbox-with-the-write.md)). One function, `committed` in `outbox.ts`, delivers for both.

| `events` | When events go out | What can be lost |
| --- | --- | --- |
| A publisher | After the write, or after the transaction commits. A publish failure reaches the caller, and the write stays | A crash or a failed publish after the write loses the event |
| `outbox(DomainEvents)` | Each event is a row in `_outbox`, in the write's own store transaction. `OutboxRelay` publishes it | On a replica set or a mongos, nothing until `publish` resolves. After that, delivery is up to the app's queue |

- A row is `{ id, token, payload, createdAt, position }`, written with the store's `insert`. `payload` is a JSON string, so a handler gets exactly what a queue would carry, such as a value's `toJSON()`, whatever the store keeps. An event outside the catalog, or one whose payload `JSON.stringify` refuses, fails the write. Other values are stored as JSON writes them. A row must fit MongoDB's 16 MB, and an update event holds both `doc` and `previous`.
- The rows of one transaction share `createdAt`, and `position` orders them. So they are not stamped one by one.
- Only a generated write and its rows are in the transaction the outbox adds. Access, hooks and update's first read stay outside, so a MongoDB retry does not run them again. A generated operation in an app's `transaction` runs in full on each attempt, with the access answers its context kept.
- Most missing `await`s in `work` fail the transaction. `events.publish` throws once `work` has ended. Each run of `work` is an `Attempt` (`attempt.ts`), which tracks its repo and generated calls. One still running when `work` returns fails the transaction, because its write could commit without its event. The transaction waits for such calls to settle, with no limit, before it rolls back, and whenever `work` throws, so none writes outside it or joins a retry. A call that starts later throws. A helper that was not awaited and is between two calls when `work` ends is not seen: what it wrote commits, and the event it publishes next is refused. Nothing handles the rejection of a call that was not awaited, so by default Node ends the process. Repo calls are tracked at the store, because each makes one store call and makes it at once. There is no standalone `outbox.publish()`: an app's event joins through `transaction`.
- A `CONFLICT` ends a transaction, and Lattice does not retry it: the app runs the whole `transaction` again ([0063](decisions/0063-the-app-reruns-a-transaction-on-conflict.md)). A guarded repo write that misses returns null. When `work` throws a store's error as it was, the driver decides its own retries; a wrapped one ends the transaction. A throw may still have committed.
- An attempt cannot commit what it cannot account for, even when `work` catches the error. A generated call that failed after it wrote owes events that nobody has. A write that failed with anything but a `LatticeError` may have happened. The attempt rejects with that same error, so a store can still retry on it. A refusal that wrote nothing can be caught.
- `ensure()` creates one index on `_outbox`, `{ retryAt, createdAt, position }`, which serves both of the relay's reads. Run it before the first write with an outbox.
- Slugs that start with `_` are refused: `_outbox`, `_outbox_lock`, `_sequences`, `_migrations` and `_migrations_lock` are Lattice's. So are slugs that end with `_versions`, kept for a collection's versions (0067).

`OutboxRelay` is in store-mongo, because it reads MongoDB directly:

- It calls the app's `publish({ id, token, payload, createdAt })`, then deletes the row. So Lattice needs no queue, and the app picks the message format. Delivery is at least once, always with the same id.
- It reads two lists in each pass: rows that never failed, oldest first, then failed rows that are due. It leaves a list at its first failure, so an outage costs about two failed calls a pass. A row that failed before does not stop new ones, but a retry that times out delays them by up to 10 s. It also limits a backlog to 100 new rows a pass. Publishing the two lists side by side would avoid that, but one could still publish after the other's database error released the lease. New rows that all fail hold up the ones behind them, because each pass gets past one.
- A failed row stores `attempts` and `retryAt`, and is retried forever: after 1 s, doubling to 1 minute. So order is approximate. A projection re-reads its source row or compares versions.
- `publish` has 10 seconds. A Redis client holds its commands through an outage, which would block the relay and `stop()`. A call that ran over counts as failed, and may still arrive, as a repeat.
- It reads from the primary with read concern `majority`, so a failover cannot undo a write whose event is out. Its deletes and updates use write concern `majority`, whatever the app's client sets, so the next pass does not read a deleted row.
- `MongoStore` sets no write concern for ordinary writes or for `transaction`: `url`, `client` or the server decides ([0055](decisions/0055-the-app-chooses-its-write-concern.md)).
- Unless it throws first, such as for a bad scope or `if`, `Repo.update` always sends its write, even when no row will match or the patch is empty. Skipping that write is a breaking change: a minor before 1.0 ([0039](decisions/0039-before-1-0-a-breaking-change-is-a-minor-release-with-a-migration.md)), a major after ([0058](decisions/0058-after-1-0-lattice-follows-semver.md)). It writes its patch as given and reads nothing first ([0061](decisions/0061-repo-update-writes-its-patch-as-given.md)). Tests in core (`repo.test.ts`) and store-mongo (`update.test.ts`) check empty patches. Do not add a read that returns null first. The upload recipe's `confirm` deletes its copy after a null, and relies on that write. It needs MongoDB to hold back the answer to that update, sent with `majority` outside a transaction, until a majority has the write that it lost to.
  - **Tested** on 7.0.14, 8.0.14, 8.2.6 and 8.3.13, with three data members: such an update waited while replication was paused, also when it was resent after a failover. A second failover during that wait made it throw, and the file was kept. With `w: 1`, it returned null, and the file was lost. The tests do not show which oplog entry MongoDB waits for.
  - **By reading** the 7.0.14 and 8.0.14 source, it waits for the newest entry. That entry is never older than the write that the update lost to, so a failover should not undo that write.
  - **An empty patch** still sends a write of `updatedAt`. An app relies on that write to make two transactions conflict. A sent write does not promise a changed document, a conflict or a lock: from part of the 8.0.14 source, not tested, MongoDB should change nothing when the new `updatedAt` equals the stored one. `CollectionStore.update` is different: for an empty patch, `MongoStore` only reads.
- A `MongoStore` transaction always reads from the primary, because MongoDB refuses any other read preference there. So does a migration's. The client's read concern still applies.
- One relay works at a time, under a 30 s lease in `_outbox_lock`. It shares its lease code (`lease.ts`) with migrations. Lease writes wait for a majority. A holder counts its lease, and its next renewal, from when the last request was sent, and does not use one whose answer came too late. It takes the longer time of the wall clock and the monotonic one, because the first can be set back and the second can stop while the host sleeps. A timer ends the lease, and can be late after the process was suspended, so `held()` checks the clocks before each publish, each migration record and each run of a migration's transaction. Setting the wall clock forward can end a lease early, which is safe. A step already running cannot be stopped. Releasing is best effort: a lease that was not released expires. Writes that wait for a majority have no time limit, so without one `migrate()` and the relay's `stop()` wait too. Another takes over as soon as it stops, or within about 30 s of a crash. A relay that loses its lease starts no more publishes, and one in progress can finish, so that event can go out twice.
- It polls every `pollMs` (500 by default), and at once after a full batch.
- A standalone MongoDB has no transactions, so the gap stays there, and the relay warns at start. `MemoryStore` rolls back but is not durable, and no relay reads it.

## API surfaces

One generated contract serves every surface. Lattice writes no transport code. Each procedure carries `.meta()` with a `docs` summary and an `mcp` effect, written in one place (`describe.ts`), so MCP tools, OpenAPI operations and codegen comments describe themselves. A summary names the collection by its label ("Get one deal by id."), and a method's comes from its statics. Each procedure also carries `lattice` meta, typed as the exported `LatticeMeta`: its collection, label and operation, plus a relation and its target collection, or a method name. The admin reads it from the catalog instead of guessing from paths ([0033](decisions/0033-the-catalog-carries-lattice-facts-and-the-admin-derives-its-ui.md)). `@ts-pf/docs` and `@ts-pf/mcp` are peers of core.

```ts
const handler = new FetchHandler(app, { onError: onError(logger) })
const fetch = async (request: Request) => {
  const result = await handler.handle(request, {
    prefix: '/rpc',
    context: async (req) => ({
      actor: await actorFrom(req),                     // @hexok/auth at the edge
      logger: logger.child({ requestId: req.headers.get('x-request-id') ?? crypto.randomUUID() }),
    }),
  })
  return result.matched ? result.response : new Response('Not Found', { status: 404 })
}
serve({ fetch })                                       // srvx; or Hono, Bun, Next, Astro

const local = createLocalClient(app, { context: { actor, logger } }) // in-process, same guards and errors
await local.posts.find({ where: { status: { eq: 'published' } }, limit: 20 })
```

| Surface | Package | Notes |
| --- | --- | --- |
| HTTP (POST JSON RPC) | `@ts-pf/server-http` | `POST /rpc/posts/find`. Cacheable GET reads use the userland bridge ts-pf already documents |
| In-process | `@ts-pf/server` `createLocalClient`, or `useCases.*` | Tests, scripts, server-rendered pages. Same guards and errors |
| WebSocket, stdio | `@ts-pf/message-server` | For live admin or CLI tools |
| MCP | `@ts-pf/mcp` | Each operation becomes a tool, run in process through the router, so access, tenancy, masking and spans apply. Every tool carries its summary and effect (`read`, `write`, `destructive`): generated, or from a method's statics. The crm serves `/mcp` over Streamable HTTP with the same bearer session and `x-organization-id` as `/rpc`, and answers a missing session with a 401 challenge. Large apps use tool hosts |
| OpenAPI | `@ts-pf/openapi` | `profile: 'codegen'` for Dart, Swift and Kotlin clients. Populated reads carry `x-ts-pf-expand`. A masked field is optional, with a description; its `where` and `sort` entries say a caller who cannot read it is refused. The crm serves `/openapi.json` to signed-in users only |
| TypeScript clients | `@ts-pf/client` + `client-http`, `@ts-pf/swr`, `@ts-pf/mvc-kit` | Import `contract` only, never server code |
| Split repos | `@ts-pf/codegen` | `.d.ts` from the catalog, plus a breaking-change check in CI |

Errors are a hexok `Errors` catalog mapped once to ts-pf errors, as `app-template`'s `rpc/errors.ts` does. Procedures declare `UNAUTHORIZED` (401), `FORBIDDEN` (403), `NOT_FOUND` (404), `CONFLICT` (409, `{ collection, id, fields }`: the clashing unique index's fields, `['id']`, or `[]` when the store cannot tell; a client's leaves out the tenant field unless it is the only one) and `REFERENCED` (409, `{ collection, id, by: { collection, field, relation? } }`: a `restrict` child blocks a delete; `relation: { collection, name }` names the parent relation when `by.collection` is a join collection). `VALIDATION` is not declared: it is a ts-pf protocol code, and a `LatticeError` or hexok `CodedError` `VALIDATION` is sent as it, with `{ path, message }[]` issues. A `LatticeError` is final at the client boundary: the app's `map` never sees one, so every app sends it in the same shape. An app's own router sends one through `build().clientError` ([0045](decisions/0045-lattice-errors-are-final-at-the-client-boundary.md)).

- `framework({ errors: { declared, map } })` takes the app's own client error map and mapper, the ones app-template keeps in `servers/rpc/errors.ts`, unchanged. Every procedure, generated or not, declares Lattice's codes plus the app's, so an override or method can throw an app domain error and a client narrows on it.
- Overrides and methods throw `LatticeError` (exported) for Lattice's own codes, so an override answers a missing id with the same `NOT_FOUND` as the operation it replaces. Hand-written use cases name the document type as `Doc<typeof Deals>`.
- `build()` returns `onError(logger)` for `FetchHandler`. It logs an unexpected error unless the family already logged it as a failure; an app error the app hides from clients (sent as `INTERNAL`) gets the family's `info` line and one `error` line from `onError`, so an error thrown in a use case is logged once and one the family never saw (a context factory throw, an output-validation `INTERNAL`) is still logged.
- An error that is neither Lattice's nor mapped by the app reaches an HTTP client as `INTERNAL`. An in-process `createLocalClient` caller gets the original error, as ts-pf does for any raw throw.
- With ts-pf input validation on, its check runs first, so unknown keys in a strict input arrive as one grouped issue at the object's path; Lattice's own check would name each key.
- One function in `errors.ts` decides whether a thrown value is an expected refusal: a `LatticeError`, a hexok `CodedError` `VALIDATION`, or a member of a catalog the app lists in `family({ refusals })` ([0060](decisions/0060-the-app-declares-its-refusals.md)). Anything else is a failure, a library's catalog such as `MongoStoreError` included. The family's logging and the use case span use it. The procedure span follows the family: an error the family logged as a failure fails there too, even when the app's map sends it to the client. Whether a refusal is shown to clients is the transport mapping's decision; one it sends as `INTERNAL` is logged by the edge's `onError`.

REST with path parameters is not offered. If an outside partner needs it, it is a projection plus an executor beside `FetchHandler`, the way ts-pf already plans one.

### Admin

`@latticecms/admin` exports `<Admin fetch catalogUrl basePath header />` and `@latticecms/admin/admin.css` ([0032](decisions/0032-the-admin-is-a-react-package-fed-by-the-served-catalog.md)). It renders the served catalog, so its types import no app contract and its type-check does not grow with collections.

- It loads the catalog through the app's `fetch` and narrows it with a type guard over only what it reads. An unreadable catalog names the first thing it could not read. Procedures group by `lattice.collection`, and a relation's target comes from `lattice.target`. Nothing is read from paths.
- It calls procedures by path through `FetchLink`, with swr keys `[path, input]` and its own cache per mount. A refusal is never retried. Focus refetches.
- Its router runs on the History API under `basePath`. It follows back, forward and its own links, not the app's `pushState`. A list keeps its filters, sort and cursors in its query, so back and reload return to them.
- Everything is derived, as 0033 says. Columns are the title field, then required scalars up to six, then `updatedAt`. A maskable field that no loaded document carries is withheld from this caller, because field rules are per actor, so its column is left out. A `VALIDATION` on a filter or sort shows at that control.
- It shows only what the catalog has. Without `find`, the list page has the collection's actions and no list. A document has a page when there is `get`, `delete` or a method that takes an `id`, and nothing links to one that has none. Edit needs `get` and `update`. A relation's tab needs its `list`. A ref whose target has no `find` is an id box. Without `find`, a collection's fields come from `get`.
- Its routes are `/:collection`, `/:collection/new`, `/:collection/:id`, `/:collection/:id/edit` and `/:collection/:id/relations/:relation`.
- One renderer turns an input schema into a form, for create, edit, methods and a relation's link fields: text, date-time (local in, ISO out), enum, number, boolean, ref (a picker over the target's title field), lists, and JSON for anything else. A form sends only what differs from the values it opened with, so edit is a patch and never sends a withheld field.
- One display shows a refusal. `VALIDATION` issues sit at their fields, and the rest show in the alert. `REFERENCED` names the child collection and field, and links to that list filtered to this document. For a relation's link it names the parent collection and relation, and links to the parents' list. A list with no `find` gets no link, and a collection outside the catalog is named by its slug.
- A method whose input has `id` is an action on a document; one without is an action on the list. A write or destructive method confirms first. Delete and a relation's `set` confirm too. After a write, one helper revalidates the touched collections' procedures.
- The crm mounts it at `/admin` inside its own app (`examples/crm/src/web`): a React SPA at `/` on wouter, `@shadalaya/react` with the Atalaya palette, and `@ts-pf/swr` over a client typed by `typeof contract` from a type-only import. It shares the app's session (a `fetch` that adds the token and `x-organization-id`, and signs out on a 401) and its organization switcher. A fresh SWR cache per organization remounts `<Admin>` on a switch. Every page, the admin included, loads lazily behind a page-shaped skeleton. The HTTP handler serves the page at `/`: hashed assets under `/assets/` cached for good, and `index.html` for any other GET that is not an API path, by one list of API paths (`servers/http/api-paths.ts`) that also drives Vite's dev proxy. The app's layout and its resource UI profile are in the crm README.
- A crm test holds the gzipped bundle to budgets read from Vite's manifest: startup at most 191.5 KB (190.1 KB today, 122.6 KB without React), the largest page at most 47 KB (a deal's page, 44.8 KB), and the admin chunk at most 26.8 KB (26.3 KB with its stylesheet). Chromium tests drive the admin and the app against the real server and mongod, and one journey test starts from the demo seed.
- `admin.css` is compiled at the admin's build over its own classes and the shadalaya components it imports. A test checks that list against the imports. It is 8.9 KB gzipped, and the bundle is 64.4 KB gzipped without React, most of it Base UI behind the confirmation dialog. Booleans and enum lists are native checkboxes, which saves 4.9 KB.

### CLI

`@latticecms/cli` is a tool with no exports ([0034](decisions/0034-the-cli-edits-app-code-or-refuses-and-runs-built-code.md)). Its peers are core, `typescript` (5.8 to 6, the app's own, resolved from the app; TypeScript 7, the native compiler, has no JavaScript API and is refused), and store-mongo and `@hexok/logger` as optional peers.

- `lattice collection <slug> [--tenant f | --global] [--label s,p] [--dry-run]` writes the collection (a required `name`, so it has a title field), a test of what the scaffold made that builds nothing (the app's contract has the slug and its six operations, and the schema parses `{ name: 'First' }` and refuses `{}` at `name`), so a later ref, method or override never breaks it, its registration in the composition with access open to any signed-in caller, and its three events in the app's catalog.
- It parses each file with the app's TypeScript and inserts text. It never reprints a file. Inserted text keeps the file's comments, newlines and indentation, and follows Biome's line breaks one level deep. A file it cannot place the edit in, a name that clashes with a declaration or import, or an existing slug is exit 1: nothing is written, and the lines it would have added are printed. Writes are staged and placed together; a failure restores every file.
- `lattice migration <name> [--transaction] [--dry-run]` writes the next numbered migration and appends it to the list, with the same edits. The next id comes from the list's ids, and a gap or a duplicate is refused in `migrate()`'s words. The stub's `up()` throws until it is written, so a deploy can never record an unwritten migration as done.
- `lattice migrate` imports the app's built module, which exports `{ store, migrations }`, and checks both. It starts the store, runs store-mongo's `migrate()` with a console logger, and stops the store. Its output is `migrate()`'s log, and a failure is exit 1 with one line. store-mongo and `@hexok/logger` are resolved from the app, as optional peers, only for this command. The crm's module is `src/servers/scripts/migrate.ts`, and its store settings live in `src/infra/store.ts`.
- Config is the optional `"lattice"` key in the app's `package.json`: the collections directory, the composition, the events catalog, the migrations directory, the built migrate module, and `tenant`, which has no default. Every path must be inside the app; a command checks that the paths it needs exist. The paths default to the crm's layout, and the crm sets `tenant: 'organizationId'`. A bad config is exit 2, naming the key.
- Core exports `reservedNames`, `reservedSlugSuffixes` and `reservedFields` for tools, so the CLI copies none of core's rules.

## Observability

Every generated operation logs and times itself through the family's hexok `hooks()`, with no code in the collection.

- Logging: the call context carries a `@hexok/logger` `Logger`. The edge passes `rootLogger.child({ requestId })`; workers, scripts and tests pass their own. The family's hooks log each call through a child with `actorId`, `collection`, `action`, `durationMs`, and, on a tenanted collection, `tenantId` or `tenancy: 'bypass'` or `'none'`. A context logger, not one given to `framework()` or `family()`, because family hooks are fixed when the family is created and see only the call, and because no module has to import a configured logger at load time. Sentry and New Relic attach through `TeeLogger`, as in `app-template`.
- One line per call that passes the guards: `info` with `outcome: 'ok'` on return; `info` with `outcome: 'refused'`, `catalog` and `code` for a refusal: a `LatticeError`, a `VALIDATION`, or a member of a catalog in `family({ refusals })`; `error` with the stack for anything else.
- The family's guards log their own rejections, since hexok runs guards outside hooks. A refusal is logged exactly once on every path: RPC, in process, or `useCases.*.execute`. Lattice's router middleware logs only ts-pf's own input rejections, which no family sees.
- Errors: `onCatch` logs unexpected errors once. The edge passes `build()`'s `onError(logger)` to `FetchHandler`, so the same error is not logged twice (see [API surfaces](#api-surfaces)).
- Tracing goes through `@opentelemetry/api`, a peer of core and store-mongo. With no SDK registered, the API is a no-op: about 0.1 µs per call. There is no option to turn it off. A call makes this tree:

  ```
  deals/find      SERVER    router middleware, active
  ├── deals.find  INTERNAL  family hooks
  └── find deals  CLIENT    MongoStore
  ```

  - **Procedure span:** made by Lattice's one router middleware, which also maps errors and logs ts-pf's input rejections, so every caller gets it with no wiring. ts-pf's call interceptors attach to callers, not routers. Attributes: `rpc.system: 'ts-pf'`, `rpc.service` (the slug), `rpc.method`, `lattice.outcome` (`ok`, `refused`, `failed`) and `lattice.code`. Guard refusals and input rejections appear only here.
  - **Use-case span:** started in `preExecute`, ended in `postExecute` or `onCatch`, on every path, including direct `useCases` calls under a caller's span. Attributes: `lattice.use_case`, `lattice.collection`, `lattice.action`, `lattice.actor_id`, `lattice.tenant_id` or `lattice.tenancy: 'bypass'`, `lattice.outcome` and `lattice.code`. hexok has no around hook, so the span is never active, and a use case's store calls are its siblings.
  - **Store span:** `{operation} {collection}`, with `db.system.name: 'mongodb'`, `db.namespace`, `db.operation.name` (the Mongo command) and `db.collection.name`. A replica-set transaction is one `transaction` span, with its calls as children. A call that waits its turn there starts its span when it runs.
  - A refusal leaves the status unset. An unexpected throw is `ERROR`, with `error.type`. No span records an exception event, because an error's message and stack can quote a value; the log line carries the error. A store span's `error.type` is a `LatticeError`'s code, the driver's error's name, or the name of an app's own error that ends a transaction. Except for what a `LatticeError` declares, a store throws no error that carries a stored or queried value: `MongoStore` throws a `MongoStoreCallError` in place of the driver's, with its name, code and labels, and gives the driver its own error back inside a transaction, so retries work ([0051](decisions/0051-store-errors-carry-no-values.md)). `start()`, and `migrate()` with the app's `up`, still throw the driver's. No span carries input, a document, a masked value or query text.
  - The tracers are `@latticecms/core` and `@latticecms/store-mongo`, at the package's version. The version is a constant in `src/version.ts`, which `scripts/versions.mjs` writes from `package.json`. No package reads a file of its own at load, so a server bundle may inline them. A bundle that inlines core inlines every package that imports it, store-mongo included ([0057](decisions/0057-packages-read-no-files-at-load.md)).
- Tests: `MemoryLogger`, and an `InMemorySpanExporter` with an async context manager, registered in the test, so assertions can read what was logged and traced.

## Known limits

What the built system does not do yet, or does with a known gap. Each is a candidate for a later phase.

- **Relations.**
  - A collection cannot relate to itself with `many()`; it is a compile error.
  - Population is one level deep, and `find` populates refs only.
- **Repos.** `Repo.update` writes its patch as given and does not re-validate the merged document, as generated update does ([0061](decisions/0061-repo-update-writes-its-patch-as-given.md)). The app checks what its own server code writes.
- **Stores.**
  - `MemoryStore` runs transactions one at a time. A call on the root store sees a transaction's writes before the commit, and does not wait for a row the transaction wrote, so a rollback can restore a row over it.
  - A standalone MongoDB runs a transaction's work in order, without atomicity.
  - `MemoryStore` and MongoDB differ on string order outside the BMP, and on non-ASCII case folding in `contains`.
  - One store serves every collection.
  - `MongoStore`'s `NotStarted`, `Starting` and `Stopped` are catalog errors. A use case that throws one logs it at `info` as a refusal and leaves its span's status unset, though it is a mistake in the app. The caller still gets the error. Unless the app maps it to a client error, the procedure's span is `ERROR`, and the edge's `onError` logs it as an error. A direct use case call, such as a worker's, has neither. By reading, `LifecycleError` from `@hexok/ioredis-lifecycle` has the same problem. Core cannot tell these catalogs from an app's, so do not fix only `MongoStore` or match on code names. A fix changes a documented rule.
  - `MemoryStore` refuses an inserted function with a `DataCloneError` that quotes the function's source, which [0051](decisions/0051-store-errors-carry-no-values.md) does not allow.
  - store-mongo's `withoutValues` passes a `MongoStoreCallError` by `instanceof`, so an object made from one with `Object.create` could carry a value through. `#original in error` would refuse it.
- **Outbox.**
  - A row within a few dozen bytes of 16 MB whose `publish` fails can stop all delivery: it has no room for `attempts` and `retryAt`.
  - `retryAt` uses the relay host's clock. After a takeover by a host whose clock is behind, a retry can be late.
- **The crm.**
  - It sets no body limit, and by reading, srvx has no default on Node. So it reads a body of any size, even from a caller with no session, unless a proxy limits it. Choose `RequestLimitPlugin`, or srvx's `maxRequestBodySize`, which would cover every route, including `/mcp`.
  - By reading, not reproduced: on a deal, Remove stays enabled while a role change saves. SWR gives the remove the last committed list, so the remove can undo the role change.
- **Auth.**
  - The crm's login limit counts failures per email only: concurrent failures can overshoot it, anyone can lock an email for 15 minutes, and per-IP limiting belongs in front of the app.
  - hexok's authz is shelved; `Access` is Lattice's port ([0068](decisions/0068-access-is-lattices-own-port.md)).
- **Tracing.** A use-case span cannot parent its store calls until hexok has an around hook. Log lines do not carry trace ids yet; that would best live in `@hexok/logger`.
- **Field masking.**
  - A field rule sees the actor, not the row. [0031](decisions/0031-masked-fields-are-withheld-at-the-client-boundary.md)'s revisit condition holds: DutyHire needs a field's visibility to depend on the row. 0031 stays. With a rule per row, a filter or sort on the field can reveal the values it hides, so checking the actor once is not enough. When parties may see different parts of a record, keep one canonical record and a projection for each party. Leave out or redact what a party may not see when the projection is written.
  - A method field computed from a masked one, an `afterRead` derivation, an object `.refine()` across a maskable field, and an access `Where` on a maskable field can each reveal something about it. The README says not to write them.
- **Type-check cost.** Budgets count type instantiations, which do not drift with the machine. Measure each with `npx tsc -p <config> --noEmit --composite false --incremental false --extendedDiagnostics`, after building core and store-mongo. Without the two `false` flags it reports 0. `--generateTrace` changes the count, so do not compare a traced run with an untraced one. Measure core too, not only the crm: core once went over its budget, and nobody saw it for several releases. The budgets: core's sources at most 462k (410k), the crm server's check (`tsconfig.check.json`) at most 565k (444k), the crm web check (`tsconfig.web.json`: the app, its browser tests and the server code they start) at most 580k (466k), and the admin's sources at most 27k (26k). Over budget means stop and ask the maintainer. Wall time is reported for context: about 1.0 s, 0.8 s and 0.3 s. The crm's check skips declaration emit, which `tsc -b` still checks, and its admin page and browser test have their own project (`tsconfig.web.json`). A plain tenanted collection costs about 4k in Lattice's own types while nothing evaluates its procedures deeply. A consumer that does (MCP's `all(tk)`, `$coverage`, a typed client) pays more per procedure as the app grows: the read procedures' types are generic over the whole entries map, so each costs O(N) on first evaluation ([0038](decisions/0038-a-ref-names-its-target-by-slug-and-populated-reads-keep-their-type-slope.md)). hexok 2.2.8 and ts-pf 1.0.1 took the crm server check from 647k to 499k, and the crm web check from 497k to 353k. A populated read still costs about 115 instantiations more for each collection in the app (in the guard's test app, about 3.6k per read at 6 collections and 5.6k at 24), because its types are instantiated against the entries map that `.collection()` infers. That slope is accepted, and `npm run type-cost` in core guards it in CI ([0038](decisions/0038-a-ref-names-its-target-by-slug-and-populated-reads-keep-their-type-slope.md)). A plain optional field costs about 1.8k (its where operators across `find` and `count`), and `countBy` about 6k per collection, as any generated procedure does once a typed client and MCP evaluate it ([0046](decisions/0046-a-grouped-count-is-its-own-operation.md)), and a `many()` relation about 44k. Most of a relation's cost is its join collection. Holding a built app in a type inferred from a function result (`Awaited<ReturnType<typeof f>>`, or through `.then()`) re-derives it: the crm's seed test cost 4.1M that way and 0.65M with the named `CrmApp` type. A generic alias over the whole entries map needs stated variances (`in out E`), or every app pays for TypeScript to measure them: `generated` cost the crm about 1.5M instantiations without them. [0003](decisions/0003-collections-compile-at-runtime.md)'s revisit condition does not hold yet.
- **Declaration size.** An app's declarations name what it holds, so they grow with its collections once per export, not with every procedure. `build()` returns `Built`, the contract is `Contract<E, D>` itself once every ref resolves, and `UseCases`, `Repos` and `CollectionEvent` are exported. A type that prints in full instead can reach TS7056 in a larger app. `npm run declarations` in core emits an app of 17 collections, 85 events and one catalog with `skipLibCheck` off, and fails on any error or when `app.d.ts` passes 150 KB (101 KB now; 1,246 KB before 5.7). CI runs it.
- **Labels and meta.** The slug-to-singular default handles common English endings only; `news` or `people` declare a label. A ref cannot see its target's declared label, so its empty-id message uses the default ("Choose the new" for `news`). An app that needs other wording would want `ref(slug, { message })`, not built. Zod meta keys are not checked for typos, because Zod's JSON Schema meta has an index signature.
- **Admin.** An app's Vite build warns about `"use client"` directives in swr and Base UI; the admin README says to filter `MODULE_LEVEL_DIRECTIVE`. `<Admin>` does not move focus to its heading on navigation, so an app that sends a user to `/admin` after sign-in leaves focus on the body. shadalaya's destructive button with the Atalaya palette is 4.36:1, under WCAG AA for its text size. A `REFERENCED` from a `many()` relation links to the parents' list unfiltered: no read gives a target's parents.
- **Getting started.** A reader types or pastes about 290 lines, most of it the edge and the token page. Shrinking them would take exports (a member edge in core, a token page in the admin); not proposed until a second real app repeats them.
- **File uploads.** A collection has no file field. An app stores bytes through its own storage port, and keeps the metadata in a collection, as core's README shows. If Lattice adds a file field, it sits on a port the app supplies. No test compiles or runs that recipe: it was checked outside the repository, with fake storage, and a test needs `@ts-pf/file` as a dev dependency. Real storage, browser uploads and restores were not run. Before changing the recipe, know that:
  - `copy` sends one request. With the SDK's default retries, a late first copy replaced the checked bytes on a fake S3, in 3 of 3 runs. `CopySourceIfMatch` is not used: it needs the ETag in the port, and an ETag can be an MD5 hash. The copy's own `IfNoneMatch: '*'` depends on the storage.
  - `sniff` does not look inside a zip-based format such as DOCX, because its first entry need not show its type. Use a parser.
  - The upload handler has one procedure. One built from the whole app served every call under its larger limit. `mimeType` normalizes the content type, so a plugin that compares the header itself can be bypassed.
  - A cleanup uses the same `if` as `confirm`, or it can delete a file confirmed while it runs. Each collection has its own prefix, and each database its own bucket.
  - An anonymous flow reads its token before the copy, or one token can fill the storage. It keeps used tokens, or a lost answer looks like a failure.
  - It gives one rule for restores, to stop everything that deletes, and not steps. Each review of step-by-step advice found another gap.
- **Typed clients.** A populated read narrows only with the literal `populate` list in the call: a generic procedure passed as a value, or a const-inferred input, gives the wide output. ts-pf's `InferContractErrors` leaves out the protocol errors, `VALIDATION` among them, so the crm writes its `ApiError` out ([brief](briefs/ts-pf-infer-contract-errors.md)).
- **OpenAPI names.** The codegen profile makes up component names for unnamed schemas, such as a where field or Lattice's `Withheld` shape. They can change when the contract changes. Named schemas (`.meta({ id })`) would make them stable.

## Not scheduled

Nothing here is planned. Each item waits for the need it names, and then for the maintainer or a new phase plan.

| Item | Picked up when |
| --- | --- |
| Versions and drafts ([0052](decisions/0052-versions-wait-for-a-product-that-needs-them.md)) | A product needs them |
| A Postgres store, a file field, index and performance tooling, a security review | A product needs one |
| CLI config paths to sibling workspace packages, so `lattice collection` can scaffold when collections and composition are in different packages | An app in a split monorepo uses the CLI |
| An upsert on repos ([0041](decisions/0041-repo-writes-take-a-condition-and-an-id.md)) | Insert, then update on `CONFLICT`, proves awkward. Inside a MongoDB transaction it does not work, because a duplicate key ends the transaction |
| A built-in rerun on `CONFLICT`: an option on `transaction` that reruns the whole of `work`, a bounded number of times ([0063](decisions/0063-the-app-reruns-a-transaction-on-conflict.md)) | A second app writes the same rerun loop |
| `{ if }` on a generated update or delete, and its error code | [0041](decisions/0041-repo-writes-take-a-condition-and-an-id.md)'s revisit condition holds |
| `prepare(data)`: parse, apply defaults and run `beforeChange`, without writing. Declined for now: seeding through the generated create covers StaffDuty | A second app needs a hooked document with no generated operation |
| ts-pf 1.1 in this repository, which has 1.0.1. A clean install of core already gets 1.1 | The next ts-pf change we need, or a changeset of its own |

## Proposed changes to hexok and ts-pf

Phase 0 needed one ts-pf fix, released in 0.5.2: client input is typed by the schema's input type, so a defaulted field is optional for callers. Phase 1 needed one ts-pf feature, expandable outputs, released in 0.6.0 ([0022](decisions/0022-populated-reads-use-ts-pf-expandable-outputs.md)). The other items are later needs or nice to have. Each goes through hexok's scope gate or ts-pf's `DECISIONS.md` process before it lands; this table is the input to that discussion, not approval.

| Item | Where | Needed by | Recommendation | Why |
| --- | --- | --- | --- | --- |
| Expandable outputs: `procedure.output(Wide).expand({ key, at, fields })`, so the output type follows a list in the input | ts-pf | Phase 1 step 9 | Released in 0.6.0 and used | Population changes a read's output per call. ts-pf's client is one non-generic signature per procedure, so no Lattice-side type reaches swr, mvc-kit or codegen clients |
| `family()` statics typed `S & ReservedOk<S>` instead of `ReservedOk<S> & Spec` | hexok | The crm app (2026-11) | Released in hexok 2.2.8 and used; core's peer requires it (brief: [`briefs/hexok-family-statics.md`](briefs/hexok-family-statics.md)) | Intersecting with `Spec` costs about 38k instantiations per collection that has a hand-written use case, and the proposed signature about 22 |
| `all(tk)` matches each tool once | `@ts-pf/mcp` | The crm app (2026-11) | Released in ts-pf 1.0.1 and used | Halves `all()`'s own share. The superlinear part was Lattice's read types ([0038](decisions/0038-a-ref-names-its-target-by-slug-and-populated-reads-keep-their-type-slope.md)); see [`briefs/ts-pf-mcp-all-tools.md`](briefs/ts-pf-mcp-all-tools.md) |
| `RouterImplCheck` decides each node by the implementation's node, so a contract node that may be a procedure or a router type-checks | ts-pf (`@ts-pf/server` `runtime.ts`) | Nice to have | Build it | Lattice builds its router at runtime, with relation routers inside slices. Today it calls `router()` through `rootRouter()`, typed by ts-pf's own declared return and checked by `router()` at runtime (ts-pf 1.0 made `isImplementedProcedure` internal). The fix is a distributive `NodeCheck`, or a public `isImplementedRouter`; a fixed contract keeps every error it has today |
| Export `ExpandResult` and `ExpandedOutput` from `@ts-pf/contract` | ts-pf | Phase 5 step 5.7 | Released in ts-pf 1.2.0 and used; core's peer requires it | A `.d.ts` that names a populating read needs them (TS2883). A populating read's use case types its result with `ExpandResult`, and core's `ReadUseCase` workaround is gone |
| `@hexok/authz` | hexok | Shelved by the maintainer (2026-12-04) | Nothing for Lattice: hexok's authz is shelved; `Access` is Lattice's port | If reopened, an adapter of the frozen `Access` [0068](decisions/0068-access-is-lattices-own-port.md) |
| `openWorldHint` and `idempotentHint` from procedure meta | ts-pf (`@ts-pf/mcp`) | Nice to have | Build it | It maps an effect to `readOnlyHint` and `destructiveHint` only, so every tool is open-world, which is wrong for a closed app. Tools from `all()` also advertise no output schema |
| `Sessions.authenticate` returns when the session ends | hexok (`@hexok/auth`) | Nice to have | Build it | The MCP SDK's `requireBearerAuth` needs `expiresAt`, so the crm answers its own 401 challenge |
| Adapter packages take `hexok` as a peer | hexok (`@hexok/auth`, `auth-jose`, `auth-redis`, and likely others) | Nice to have | Build it | They list `hexok` in `dependencies`, so a split range installs two copies of hexok's classes (0029's reason) |
| An `around` hook on use cases | hexok | Nice to have | Build it | Hooks run as separate awaited steps, so no span or AsyncLocalStorage context can be active during `execute`. A use-case span cannot parent its store calls |
| Trace ids in log lines | `@hexok/logger` | Nice to have | Build it | One OTel-aware logger joins logs and traces for every hexok app and library |
| Spans and context propagation in queue, webhooks and integration-events | hexok | Nice to have | Build it | Every app writes its own consumer span, and no trace crosses the queue. The crm's `subscribeHandler` is a model |
| A public memory queue with delay and retries | `@hexok/queue` | Nice to have | Build it | Every app testing webhooks without Redis writes one. The crm's `test/memory-queue.ts` is a model |
| Export `MessageClass` | `@hexok/integration-events` | Phase 2 step 6 | Released in 0.2.2 and used | A declaration-emitting app could not export a message class (TS2883) |
| Tracing port | hexok | Phase 2 (done) | No new package. Lattice calls `@opentelemetry/api` directly | The OTel API is already vendor-neutral and a no-op without an SDK, so an app can solve this today (gate question 2) |
| Mongo client lifecycle | `@latticecms/store-mongo` | Phase 1 (done) | Kept in Lattice | Only the store uses it. Move to hexok when a second package needs it, the way `ioredis-lifecycle` was extracted |
| Outbox relay | `@latticecms/store-mongo` | Phase 4 (done) | Kept in Lattice | It is Mongo-specific. `@hexok/integration-events` already accepts a stable `id` |
| Middleware context narrowing | ts-pf (`Q4`, deferred to v2) | Nice to have | Wait for ts-pf v2 | Generated routers can declare the actor key up front, as ts-pf documents today |
| Admin metadata on procedures | ts-pf | Phase 3 | Not needed | Procedure `.meta()` and Zod `.meta()` already flow into `catalog()` ([0033](decisions/0033-the-catalog-carries-lattice-facts-and-the-admin-derives-its-ui.md)) |
| Named `EventClass<Token, Schema>` returned by `Event()` | hexok | Phase 5 step 5.7 | Released in hexok 2.3; core needs 2.3.1, whose `EventObject` narrows under `instanceof` | `Event()` returns hexok's `EventClass<Token, S>`, with instances `EventObject<Token, S>`. `CollectionEvent` is an `EventClass`, so a declaration names each event. In core's 17-collection declarations fixture, `events.d.ts` went from 466 KB to 57 KB, and `collections.d.ts` from 38 KB to 18 KB |

## Repository and packages

The repo copies hexok and ts-pf tooling: npm workspaces, Turbo, Biome, Changesets, Vitest, TypeScript 6 (CI also type-checks the built declarations and the crm on 5.9, which both apps use), Node 22+, ESM only, strict `tsconfig` with `exactOptionalPropertyTypes` and `noUncheckedIndexedAccess`. Start with one package and add one only when a phase needs it.

```
packages/
  core/            @latticecms/core            collection(), Where, Sort, family(), framework(), build(),
                                               CollectionStore port, MemoryStore, LatticeError;
                                               ref(), many(), populate, Access port, tenancy,
                                               field masking, procedure meta, catalog facts, spans;
                                               /store (adapter surface), /store/conformance
  store-mongo/     @latticecms/store-mongo     MongoStore, Where translation, migrate(), spans
  admin/           @latticecms/admin           <Admin>: renders the served catalog, on @shadalaya + swr
  cli/             @latticecms/cli             lattice collection, migration and migrate
  docs/            @latticecms/docs            the Starlight site, private: pages generated from the READMEs
examples/
  crm/             The reference app, not a product: HTTP (/rpc, /mcp, /auth, /openapi.json, /catalog.json, /admin)
                   and a worker (webhooks, integration events), shaped like hexok's app-template
```

| Package | Depends on | Peer |
| --- | --- | --- |
| `@latticecms/core` | none | `hexok`, `@ts-pf/contract`, `@ts-pf/server`, `@ts-pf/protocol`, `@ts-pf/docs`, `@ts-pf/mcp`, `zod` 4, `@hexok/logger`, `@opentelemetry/api` |
| `@latticecms/store-mongo` | `mongodb` | `@latticecms/core` (a caret range on a 0.x minor), `hexok`, `zod` 4, `@hexok/logger`, `@opentelemetry/api` |
| `@latticecms/admin` | `@shadalaya/react` `0.1.0` (exact: the prebuilt CSS matches it), `swr` `^2` | `react` and `react-dom` `^19`, `@ts-pf/client-http`, `@ts-pf/protocol`. Core, `@ts-pf/docs` and `@ts-pf/client` are types only, so devDependencies |
| `@latticecms/cli` | none | `@latticecms/core` and `typescript`. `@latticecms/store-mongo` and `@hexok/logger` are optional |

- hexok and ts-pf are peers, so the app and Lattice share one copy of each class and type ([0029](decisions/0029-hexok-and-ts-pf-are-peers.md)). An adapter's peer range on core is a caret range, never `*`. Every package publishes public.
- Each published package's `type-check` also checks its built declarations, as an app sees them through `exports`, with `skipLibCheck` off (`tsconfig.dist.json` over `dist-check/`). Root `skipLibCheck: true` once hid a declaration that failed for every app.
- npm does not check a workspace link against a peer range, so only a packed install catches a wrong internal range. Turbo ignores `peerDependencies` when ordering builds, so an adapter also lists core as a devDependency.
- Packages ship `dist` and `src` (no tests), so source maps resolve. They are MIT licensed. CI runs the four checks. Merging the Release workflow's "Version Packages" pull request publishes through npm trusted publishing: each package trusts `release.yml`'s `publish` job in the `npm` environment, through OIDC, with provenance. No npm token exists. The build runs in a separate job without `id-token`. Changesets gives store-mongo and cli only a patch when a peer range of theirs moves, so the changeset names their minors ([0039](decisions/0039-before-1-0-a-breaking-change-is-a-minor-release-with-a-migration.md)). npm can list a version before its tarball can be downloaded, so a release is checked with a clean install.
- Every `@ts-pf/*` package moves together on one version, ^1.0.0 today. `@latticecms/core` takes one ts-pf major and one hexok major, and raising a range is its own changeset.
- Tests that start a real server on MongoDB run one file at a time, in the crm's `servers` vitest project: each `start()` builds every index in a fresh database, and overlapping builds stall. A new test file that runs the app's `ensure()` on MongoStore goes in that list, whether or not it starts a server. store-mongo's lease tests run after its other files. Each package's mongodb-memory-server setup retries a start on a port collision. A secret value in a test that checks a JSON body has a fraction (`4242.5`), so no random hex id can contain it.
- What tests on MongoDB need to know:
  - A test that needs a write conflict must write a new value. An update that changes nothing makes none.
  - The driver's `timeoutMS` had no effect in mongodb 7.9.1; `socketTimeoutMS` does time a call out. A call that times out on a locked document slows other tests' writes, so stall the test's own connection instead.
  - On the test replica set, `w: 5` makes a commit fail, with code 100. The driver adds `wtimeout: 10000` to a commit that has a write concern.
  - A call that `work` does not await needs a store that answers late: a local MongoDB can finish the write before `work` ends.
  - A fixture that inserts a numbered row takes its number from `next`. A number of its own does not move the counter, so the next create can clash.
- `vitest -u <path>` reads the path as the value of `-u`, and updates nothing in that file. Put `--update` last.
- A type that `.collection()` puts in its result must be exported, or an app that emits declarations fails with TS2883. Core's checks do not see it, and neither does the crm's `type-check`. The crm's `tsc -b` does.
- Parse a value once, and give access the data that will be written. With `.overwrite()`, a second parse can change it, so access could approve a value that is not stored.
- The root README's Getting started is a script: `examples/walkthrough` packs each published package at its own version, installs the tarballs in an empty app, runs the README's bash blocks, writes its file blocks, starts the app and drives the admin in Chromium. A block it cannot classify fails it. It runs as its own CI job, and `npm run walkthrough` locally. `WALKTHROUGH_FROM=registry` runs it against npm.
- A package README is its docs page, as in hexok and ts-pf. `packages/docs` builds the site at crobinson42.github.io/lattice-cms from the READMEs, and the Pages workflow deploys it on every push to main, so it can show what main has and npm does not yet. Its home page is written by hand. Getting started and the package pages are generated at build time and gitignored. The sync rewrites a README's relative links (a package to its page, a Getting started anchor to that page, any other path to GitHub), and a link to a path not in the repository fails the build. A README code block whose first line names a file (`// packages/…` or `// examples/…`) must be a run of that file's lines; `examples/crm`'s `readme-quotes.test.ts` checks it. Core's quick start is a crm file that a test runs.
- No casts. Where a value built at runtime meets a precise type, one asserted overload states the precise type over an erased implementation. There are 8 in core: `build`, `contractOf`, `patchSchema`, `relationsOf`, `repo`, `sortSchema`, `tenantShapes` and `whereSchema`. Adding one needs a reason in review. Each Zod-typed overload states both of Zod's type parameters, or ts-pf callers get `unknown`.
- `rootRouter()` in `build.ts` calls ts-pf's `router()` through its runtime shape, and relies on `router()`'s runtime check of the whole tree (a test proves an incomplete tree throws). It works around a ts-pf typing limit and goes when ts-pf changes (proposed changes table).
- A constraint that any schema must meet, such as `FamilySpec` or `AnyRelation`, uses Zod core's `z.core.$ZodType`, and parses with `z.safeParse(schema, value)`. A concrete classic schema checked against classic `z.ZodType` compares about 60 members, which made each relation cost about 18k instantiations. `AnyCollection` still uses classic types: `Doc<C>` and the shape reads in `build.ts` need them. A method's schemas are classic.
- A compile error that Lattice raises is a `{ '~error': '…' }` property that names the problem. A key union in an error is wrapped in a template literal, so the message prints the union, not an alias.
- `@latticecms/core` ships an agent skill (`skills/lattice/`): a SKILL.md and one reference per concept, from collection to CLI, the way the `hexok` skill does. Its code blocks quote crm files, and `readme-quotes.test.ts` checks them.

## Phased build plan

Each phase ends at a gate; the next starts when its exit holds. Phase 0 builds the whole collection model on `MemoryStore` first, so the API shape is settled before any Mongo, auth or authz work. Durations are set when the previous phase lands.

| Phase | Scope | Exit |
| --- | --- | --- |
| 0. Kernel, in memory (done) | `collection()`, `family()`, `framework()`, `build()`, `MemoryStore`; generated CRUD use cases, contract slice, event classes; overrides, custom methods, family guards, logging | A three-collection example serves `/rpc` and all tests pass on `MemoryStore` |
| 1. Mongo, relations, access, tenancy (done) | `MongoStore`, `Where` translation, indexes, migrations runner; `ref()`, `many()`, join collections, batched population; `Access` port with default functions, row-level tenancy, `count` | `examples/crm` runs on Mongo; tenant isolation tests pass |
| 2. Production wiring (done) | `@hexok/auth` recipe, field masking; integration-events and webhooks recipes, a worker, MCP, OpenAPI; OpenTelemetry spans; CI and the release path | Core and store-mongo 0.1.0 are ready to publish; `examples/crm` is the reference app |
| 3. Admin and CLI (done) | Admin package that renders the served `catalog()` and `.meta()`, on `@shadalaya`; CLI scaffolding and migrations; the agent skill; a tested walkthrough; ts-pf 1.0. Uploads were deferred until an app needs files | The root README's Getting started reaches a signed-in admin with CRUD, as a CI job |
| 4. Hardening for the first products (done) | What StaffDuty and DutyHire found when they adopted 0.2.0: access Wheres that fail closed, repos in a transaction, conditional repo writes, the tenancy map, the operations list, server fields and sequences, the outbox and its relay, and the mounting, anonymous read and upload recipes. The rest is [not scheduled](#not-scheduled) | Each step is released and its records are decided; `examples/crm` uses transactions, conditional writes, sequences and the outbox |
| 5. 1.0 (active) | Settle every limit that would need a breaking change after 1.0, write what is public in each README, and hold still under both apps. Plan: [`plans/phase-5-1-0.md`](plans/phase-5-1-0.md) | core and store-mongo 1.0.0 on npm, both apps on them, and [0058](decisions/0058-after-1-0-lattice-follows-semver.md) decided |

