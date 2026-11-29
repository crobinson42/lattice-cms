---
status: accepted
strength: default
date: 2026-11-28
revisit: One relay cannot keep up, an app needs events in order, a collection lives in another store than one that a transaction writes, or apps compose use cases that each open a transaction.
supersedes: 0040
---

# 0050. Events can be stored in an outbox with the write

Extends [0020](0020-collection-events-join-the-app-catalog.md). [0010](0010-collection-events-stay-in-the-product.md)'s boundary is unchanged. With an outbox, an event leaves through the relay's `publish`, in place of the publisher port that both records name. `publish` is the app's code, and it must send the event only inside the product. Another product still gets a mapped integration message.

## Decision

- `build({ events })` takes a publisher, or `outbox(DomainEvents)`, which is opt-in. With an outbox, a write and its events commit in one store transaction. Each event is a row in `_outbox`, with its payload as a JSON string. With a publisher, events publish after the write, or after the commit in a `transaction`. One function, `committed`, does both.
- `build()` and both factories give `transaction(async ({ repos, generated, events }) => …)`. All three are bound to the transaction's store. `repos` has one per collection, and repos publish no events. Only the overrides factory's `generated` has operations: the overridden ones. `Transaction<R, G, E>` is exported and names only what a use case needs; `G` and `E` default to none. Events from `events.publish` and from generated operations are held for each attempt, in the order the calls finish. It resolves to what `work` returns. A use case called in `work` does not join, and neither does a publish on the app's own publisher: use `events`.
- The store decides how atomic it is ([0028](0028-relations-delete-in-a-store-transaction-as-system-work.md)), so a standalone MongoDB keeps the gap. `work` may run more than once, so it holds no side effects. Without rollback, a throw keeps its writes and drops its events. A repo or generated call still running when `work` ends fails the transaction, which first waits for it to settle, with no limit. So does a generated call that failed after it wrote, or a write that failed with anything but a `LatticeError`, even when `work` catches it. On a store with transactions, so does a `CONFLICT` from a write in it: `MemoryStore` throws, and MongoDB runs `work` again until it times out. Let it end `work`. Transactions do not nest: code inside one takes what `work` received.
- store-mongo's `OutboxRelay` publishes each row at least once, always with the same id, then deletes it. One relay works at a time, under a lease. A failed `publish`, or one over 10 seconds, is retried forever, up to a minute apart. New rows and retried ones are separate lists, each left at its first failure. So rows that failed before do not stop new ones, though a retry that times out delays them by up to 10 seconds, and new rows that all fail hold up the ones behind them. Order is approximate.
- A slug cannot start with `_`.

## Why

A crash between the write and the publish loses the event, and DutyHire's projections depend on each one. Apps write rows that must agree, with their events. An object takes a new key without breaking callers. A Redis client holds calls through an outage, which would block the relay without a limit.

## Rejected

- **Always on.** Every app would need a relay.
- **A store port method for rows.** `insert` is enough.
- **BSON payloads.** A nested `undefined` becomes `null`.
- **Waiting for a call that was not awaited, then committing.** It hides a missing `await`.
- **Committing after any caught error.** A half-done cascade, or a write whose answer was lost, would commit without its events.
- **Refusing to commit after every caught error.** A refusal that wrote nothing, such as `NOT_FOUND`, is safe.
- **Handling the rejection of a call that was not awaited.** It would hide the only report of a missing `await`.
- **Going past a failed row in the same pass.** An outage would fail every row in it.
- **Publishing the two lists side by side.** After a database error in one, the lease could be released while the other still publishes.
- **Claiming each row.** It needs a lease and recovery for each one, and loses rough order.
- **Blocking on a failed row, or giving up.** One stops every event, and the other loses some.
- **Change streams.** They need resume tokens, and a poll at startup too.
- **Keeping published rows.** Nobody has asked for an audit trail.
- **A standalone `outbox.publish()`.** It would store an event apart from its write.
- **Generated operations that publish inside the transaction.** A rollback cannot take an event back.
- **`repo.withTransaction(tx)`, or `{ repos }` on each generated call.** A missed one writes outside the transaction.
- **A transaction in the call context, or a nested one that joins.** Which writes join would be implicit.
- **The raw `CollectionStore`.** It is untyped and skips scopes.
