---
status: accepted
strength: default
date: 2026-11-28
revisit: An update override must set a server field and keep the generated update. Or an app needs a sequence that is not a field, such as one number across two collections.
---

# 0049. Server fields are a list, and the store counts their numbers

Extends [0036](0036-an-override-can-call-the-generated-operation.md) and [0019](0019-hooks-are-before-change-and-after-read.md).

## Decision

- `collection(slug, { serverFields: ['number'] })` names fields only the server writes. They are not in create or update input, and one a client sends is dropped. Output, `Where`, `Sort` and repo writes do not change.
- A server field is set by its schema default (on the generated create, `Repo.insert`, and a generated update whose stored value is missing), an override of create, `beforeChange`, or a repo write. `Repo.update` does not parse, so it fills in no default. `.collection()` throws when it exposes create and nothing could set a required one.
- An override gives values apart from the input: `generated.<slug>.create(ctx, input, { number })`. Create's access never sees them in that call. `beforeChange` sees those given.
- With server fields, create checks the whole document after `beforeChange`, and takes only the server fields from that parse. A missing or invalid server field is a plain `Error`, since no client can fix it. Any other issue is `VALIDATION`.
- `repos.tickets.next('number', scope)` returns 1, 2 and so on, for each tenant. `CollectionStore.next(sequence, tenantId?)` counts. In a transaction, a rollback gives the number back. `MemoryStore` skips it if a call outside the transaction took a later one.
- `C.clientInput` is create's input. An override parses its input with it once, takes `next`'s scope from `ctx.access.scope(C, 'create', data)`, and gives the generated create the same data.

## Why

A ticket number must be stored, sortable and never the client's. Reading the highest and adding one races, and each clash aborts a Mongo transaction.

`execute` can receive a caller's raw object. Spreading it into trusted values would let a client set a server field.

A `read` scope refuses a caller who can create and not read. `tenancy.scope` makes the override work out the tenant.

## Rejected

- **Parsing in `ctx.access.scope`, or storing what create's second parse returns.** A second parse can change a value (`.overwrite()`), so access would approve one that is not stored.
- **A marker in the schema.** `maskable` is a list too.
- **Zod's `.omit()`.** It throws on a refined schema. The refinement runs on the whole document instead.
- **`VALIDATION` for a server field a client sends.** Unknown keys are dropped.
- **Lattice numbering the field itself.** A start, a format or a reset would each be an option.
- **Hiding server fields from clients.** Who writes a field and who reads it are separate questions. A `maskable` field with `read: () => false` is already withheld.
