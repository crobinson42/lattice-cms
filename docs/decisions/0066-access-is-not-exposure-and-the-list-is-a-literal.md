---
status: accepted
strength: default
date: 2026-12-04
revisit: An app needs a relation's `list` without `get`, or its `set` without `update`. Or an app needs an operation on one surface, such as `/rpc`, and off another. Or an app must build its list at runtime.
supersedes: 0048
---

# 0066. Access is not exposure, and the operations list is a literal

Extends [0021](0021-access-attaches-at-composition.md), [0026](0026-totals-come-from-a-count-procedure.md), [0028](0028-relations-delete-in-a-store-transaction-as-system-work.md) and [0046](0046-a-grouped-count-is-its-own-operation.md). Their generated operations exist only where a collection exposes them.

## Decision

`.collection(C, { access, operations })` exposes only the listed generated operations: all seven when left out, none when empty. One left out is not in the contract or `useCases`, so a call to it is the same as a call to an unknown procedure. A collection that exposes nothing has no slice, and stays registered. A relation's `list` is exposed with `get`, and its `set` with `update`. Overriding an operation that is left out is a compile error and a throw.

`access` takes `read`, `create`, `update`, `delete` and the methods, whatever the list. Repos, refs, population, `onDelete`, events, methods and every scope do not depend on the list.

The list is one literal tuple. A list typed `Action[]`, or a union of lists from a condition, is a compile error.

## Why

The list says which procedures clients can call. Access says who may do a write by any path: a method or override that writes through a repo runs `ctx.access.scope(C, 'create', data)`. Tying access to the list left such a method `FORBIDDEN`, so each method that created rows needed its own copy of the create rule. At runtime the access map never depended on the list, so only the types change.

A widened list put every operation in the contract's types, and an unserved one compiled and then answered `404`. The default is now the operations tuple, so a tuple type tells a list from the default, and a condition is a union of tuples.

## Rejected

- **Inferring the list from `access`.** `read` covers four operations, and a new access function would open a procedure as a side effect.
- **Naming what to hide** (`except`). A new generated operation, as `countBy` was, would be exposed to every app that had hidden the others.
- **A `FORBIDDEN` for an operation left out.** It says the operation exists, and needs a procedure in the contract.
- **Accepting a widened list and documenting it.** The type checker can catch it, and a test of runtime keys is easy to forget.
