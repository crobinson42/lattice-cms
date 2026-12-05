---
status: accepted
strength: default
date: 2026-12-04
revisit: A second app writes the same rerun loop, or an app needs a rerun on something other than CONFLICT.
---

# 0063. The app reruns a transaction on CONFLICT

Extends [0041](0041-repo-writes-take-a-condition-and-an-id.md) and [0051](0051-store-errors-carry-no-values.md).

## Decision

- **Lattice does not retry a `transaction` on `CONFLICT`.** A `CONFLICT` ends it. The app runs the whole `transaction` again, a limited number of times, and `work` reads again everything its writes depend on.
- **A guarded `update` or `remove` that misses returns null,** in `work` as anywhere. To try again, `work` throws, which rolls back. A hand-made `CONFLICT` carries `{ collection, id, fields: [] }`, the shape of a clash whose fields the store cannot name.
- **The app lets a store's error leave `work` as it was thrown.** The store hands the driver its own error, so the driver decides whether to run `work` again. A wrapped one ends the transaction.
- **A throw does not prove nothing committed.** The app does not undo side effects on a throw.

## Why

The database's own retries run `work` again on a transient error, which is safe because `work` holds no side effects. A `CONFLICT` is different: whether to run again, how often, and what to read again are the app's choices. StaffDuty's `retryingConflicts` is about ten lines and fits this. A built-in retry is additive, so 1.0 does not need it. If one comes, it is an option on `transaction` that reruns the whole of `work`, on `CONFLICT` only, a bounded number of times. It is not a second path beside `transaction`.

## Rejected

- **A built-in retry now.** It adds an option, a default count and a backoff before a second app needs them.
- **A guard miss that throws.** Null lets `work` decide between giving up and trying again. Changing it would break every caller.
- **Retrying a caught `CONFLICT` inside `work`.** MongoDB has aborted the transaction. It never commits.
