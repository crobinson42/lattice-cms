---
'@latticecms/core': minor
'@latticecms/store-mongo': minor
'@latticecms/cli': minor
---

**Breaking** for a hand-written `CollectionStore` adapter or a hand-written `Repo`: each needs `next`. An adapter adds `next(sequence, tenantId?)`, which adds one to the counter of that pair and returns it, 1 the first time. The conformance suite has its cases. A fake `Repo` adds `next(field, scope)`.

`collection(slug, { serverFields: ['number'] })` names fields only the server writes. They are not in create or update input, and one a client sends is dropped. Clients still read, filter and sort by them, and repos still write them. A schema default, an override of create, `beforeChange` or a repo write sets one. An override gives values as the generated create's third argument: `generated.tickets.create(ctx, input, { number })`. Do not spread them into `input`, which can be the caller's raw object. `.collection()` throws when it exposes create and nothing could set a required server field. On a collection with server fields, create checks the whole document after `beforeChange`, and a missing or invalid server field is a plain `Error`. `C.clientInput` is create's input. An override that asks for create's scope parses `input` with it once, and gives that data to `ctx.access.scope(C, 'create', data)` and to the generated create.

`repos.tickets.next('number', scope)` counts up a server field's numbers: 1, 2 and so on, for each tenant. Calls at the same time get different numbers, and in a transaction a rollback gives the number back. Every insert must take its number from `next`, seeds and tests included. Keep a unique index on the tenant field and the number. The core README has the recipe, "Numbering documents". It replaces the one that read the highest number and tried again on `CONFLICT`.

When you list a field that clients send today, their types lose it and the server drops it, so change those clients first. Before you add a required server field, add a migration that fills it on stored documents. `@latticecms/store-mongo` keeps the counters in `_sequences`. When documents already have numbers, start the counters with a migration, with no writes to the app while it runs. Its README shows one.

`@latticecms/cli` changes only its peer ranges.
