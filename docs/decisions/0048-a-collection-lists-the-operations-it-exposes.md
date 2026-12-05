---
status: superseded
superseded_by: 0066
strength: default
date: 2026-11-28
revisit: An app needs a relation's `list` without `get`, or its `set` without `update`. Or an app needs an operation on one surface, such as `/rpc`, and off another.
---

# 0048. A collection lists the generated operations it exposes

Extends [0021](0021-access-attaches-at-composition.md), [0026](0026-totals-come-from-a-count-procedure.md), [0028](0028-relations-delete-in-a-store-transaction-as-system-work.md) and [0046](0046-a-grouped-count-is-its-own-operation.md). Their generated operations exist only where a collection exposes them, and `access` takes only the listed writes.

## Decision

`.collection(C, { access, operations })` exposes only the listed generated operations: all seven when left out, none when empty. One left out is not in the contract or `useCases`, so a call to it is the same as a call to an unknown procedure. A collection that exposes nothing has no slice, and stays registered. A relation's `list` is exposed with `get`, and its `set` with `update`. `access` takes the listed writes, the methods, and always `read` ([0021](0021-access-attaches-at-composition.md)). Overriding an operation that is left out is a compile error and a throw.

Repos, refs, population, `onDelete`, events and methods do not depend on the list, and neither does a `read` scope. With the default access, `ctx.access.scope()` for a write left out is `FORBIDDEN`, because `access` cannot name it. A method takes the scope of its own name.

## Why

Access cannot hide an operation. One that every caller is refused still costs types, an MCP tool and an OpenAPI path, and the admin still offers it. The crm kept a second list to hide seven of them from MCP. By a search of their access code, two real apps always refuse at least one on 30 of 38 collections.

Populating a ref and `ctx.access.scope(C, 'read')` run `read` on a collection that exposes no read, so `read` stays a key. A relation operation runs the access of `get` or `update`, so it goes with that operation and needs no option. An override that could never run is a mistake.

## Rejected

- **Inferring the list from `access`.** `read` covers four operations, and a new access function would open a procedure as a side effect.
- **Naming what to hide** (`except`). A new generated operation, as `countBy` was, would be exposed to every app that had hidden the others.
- **A `FORBIDDEN` for an operation left out.** It says the operation exists, and needs a procedure in the contract.
- **Refusing a list typed `Action[]`.** It needs the list's tuple type, to tell it from the default, and still misses a conditional list. The README says to use `as const`.
