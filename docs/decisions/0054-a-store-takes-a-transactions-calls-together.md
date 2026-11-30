---
status: accepted
strength: default
date: 2026-11-29
revisit: The MongoDB driver supports calls at the same time in a transaction, or waiting in turn makes an app's transactions too slow.
---

# 0054. A store takes a transaction's calls together

Extends [0028](0028-relations-delete-in-a-store-transaction-as-system-work.md), which added `transaction` to the port.

## Decision

- Calls on the store that `work` receives may be made together, the first ones too. A store whose database cannot run them together runs them one at a time.
- `MongoStore` has one `TransactionCalls` for each run of `work`. It runs calls in the order they were made, after a failed one too. Calls made before `work` ends finish before the driver commits, aborts or runs `work` again. A later call throws.
- `ensure` takes no session, so it is not queued.
- A queued call has two steps. `prepare` builds its filter, update or document when it is made. The rest sends that in its turn. Only `in` and `nin` lists are copied, not other nested values.
- A migration's `session` is the driver's own, so `up` awaits each call itself.

## Why

The MongoDB driver does not support parallel operations in a transaction. Core made some, to populate two collections.

The driver reuses its session when it runs `work` again. In a test, a write left from a failed run committed in the next.

A waiting update must not see a later change to its `if` guard.

A new index waits for a transaction that used its collection. If `ensure` were queued, that transaction would wait for it too.

The limit is the database's, so the store handles it. Core's other reads stay parallel.

## Rejected

- **Only documenting it.** Core's reads would still break it.
- **Populating one collection at a time in core.** It slows other reads, and misses an app's `Promise.all`.
- **Refusing calls made together.** It breaks core's reads.
- **Dropping the waiting calls when `work` ends.** Timing would decide what commits.
- **Copying arguments deeply.** It must match the driver's encoder. One tried here ran out of memory on a large cycle and dropped a hidden `toBSON`. `structuredClone` drops a BSON value's class.
