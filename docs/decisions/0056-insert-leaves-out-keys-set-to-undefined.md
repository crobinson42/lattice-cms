---
status: superseded
superseded_by: 0059
strength: default
date: 2026-11-30
revisit: A collection needs a required field that can hold `undefined`, or the stores get one rule for `undefined` inside a value.
---

# 0056. Insert leaves out keys set to undefined

[0036](0036-an-override-can-call-the-generated-operation.md) notes that `undefined` in a store's `Patch` removes the field. This gives insert the same rule.

## Decision

A stored row never has a top-level key set to `undefined`. A store's `insert` leaves the key out, as `update` removes it. Each store does this itself, so a direct `store.insert` follows the rule too. A conformance case checks it.

Core leaves the same keys out when it makes a new document. So what create, relation `set` and `Repo.insert` return, and the `created` event, have the row's top-level keys.

A field that may have no value is optional. Values inside a field do not change.

## Why

The MongoDB driver stores `undefined` as `null`. An optional field that refuses null then breaks its own schema in the stored row. An event that carries that row, such as `deleted`, fails to parse. `MemoryStore` kept the `undefined`, so tests on it did not show this.

Update and JSON already drop such a key. So a required field that takes `undefined` and refuses a missing key, such as `z.unknown()`, could already lose its key in an update or in a queue.

## Rejected

- **The driver's `ignoreUndefined`.** In a filter, it drops an undefined condition, so the filter matches every document.
- **Keeping `undefined` where a required field takes it.** MongoDB has no value for it, and a store does not know the schema.
- **Refusing `undefined`.** zod accepts it for an optional field, and `{ ...input, nickname: maybe }` is ordinary code.
- **Leaving the rule to core.** A direct `store.insert` would still store null.
- **Hiding old nulls in reads and events.** It would be a second rule for one field. Apps clear them with a migration.
- **The same rule inside values.** In an array, leaving out an element moves the ones after it.
