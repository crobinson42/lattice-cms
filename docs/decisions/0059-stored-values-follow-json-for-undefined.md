---
status: accepted
strength: default
date: 2026-12-04
revisit: A store can keep `undefined`, or an app needs an array that holds `undefined` and refuses null.
supersedes: 0056
---

# 0059. Stored values follow JSON for undefined

[0056](0056-insert-leaves-out-keys-set-to-undefined.md) left out only top-level keys set to `undefined`. This record extends that rule to values at any depth, and to filters.

## Decision

- **Values.** A store keeps a value as JSON would. A key set to `undefined` is left out, at any depth. An `undefined` array element is stored as `null`. `stored()` in `@latticecms/core/store` does this, and both stores use it in `insert` and in each `update` value. Core uses it when it makes a new document, so what a create returns and its `created` event equal the row. A `Patch` key set to `undefined` still removes the field.
- **Schemas.** `collection()` refuses a schema the rule would break. A required key that keeps `undefined` fails, such as `z.unknown()`, `z.any()`, `z.custom()`, `z.void()`, `z.undefined()` or a union with `z.undefined()`; make it optional. An array or tuple element that keeps `undefined` and refuses null fails too. A default that replaces `undefined` passes. The check covers nested objects, arrays, tuples and record values.
- **Filters.** A `Where` field needs at least one operator, and no operator may be `undefined`. A client's filter breaking this is `VALIDATION`, and code-built filters already throw. Both stores throw a plain `Error` that names the field. A field set to `undefined` is left out, as a missing one is.

## Why

MongoDB and JSON have no `undefined`. MongoDB stored a nested one as `null`, and `MemoryStore` kept it, so the stores disagreed. A key whose schema refused null then broke the document's next update. JSON's rule is already what HTTP, queues and the outbox do, so a value reads the same everywhere. In a filter, a dropped operand widens the match. Mongo read `{ field: {} }` as equality with `{}`, while `MemoryStore` matched every row.

## Rejected

- **Leaving an undefined array element out.** It moves the elements after it.
- **Refusing an undefined element at write time.** JSON already writes `null`, and the build check catches every schema that refuses it.
- **The driver's `ignoreUndefined`.** It drops an undefined filter condition, so the filter matches every document.
- **Keeping `undefined` for a required field.** A store does not know the schema, and MongoDB cannot keep it.
- **Treating `{ eq: undefined }` as no condition.** It makes `{ ownerId: { eq: user?.id } }` match every row the caller can read.
