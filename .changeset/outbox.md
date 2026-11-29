---
'@latticecms/core': minor
'@latticecms/store-mongo': minor
'@latticecms/cli': minor
---

**Breaking** for each call to `transaction`: `work` now receives one object, `{ repos, generated, events }`, on `build()` and in both factories. Change `async ({ deals }, generated) =>` to `async ({ repos: { deals }, generated }) =>`. Most old callbacks no longer compile. Check by hand each one that uses no repos, because some still do. `Transaction<R, G, E>` has a third type, the events a use case publishes. **Breaking** too: a collection or join collection slug that starts with `_` throws.

`events.publish(event)` in `work` publishes an app's own event with its writes. Events from `events` and from `generated` go out in the order the calls finish, and none do when `work` throws. Await each call: a publish after `work` has ended throws. With a publisher, they go out after the commit.

**Breaking** for a missing `await`: a repo call or a generated operation that is still running when `work` ends now fails the transaction, with `a call outlived its transaction`. Reads count too. Before, a write could commit without its event, or join a retry of `work`. The transaction waits for that call to settle, however long it takes. A call that starts after `work` has ended throws and writes nothing. To fix either, await the call. A helper that is not awaited can still lose its event, if `work` ends between its write and its publish.

**Breaking** for a caught error: a transaction can no longer commit after some failures, even when `work` catches the error. It rejects with that error, and the driver may retry on it. Let it end `work`. These are the failures:

- A generated operation that failed after it wrote, such as a cascade that stopped partway. Its writes would commit without their events.
- A repo write or a generated write that failed with anything but a `LatticeError`, such as a lost connection. It may have written.

A refusal that wrote nothing, such as `NOT_FOUND` or `REFERENCED`, can still be caught. A `CONFLICT` still ends a MongoDB transaction, as before.

`build({ events: outbox(DomainEvents) })` is new and opt-in. It stores each event in `_outbox`, in the same transaction as its write, so on a replica set or a mongos no crash between the two loses it. `OutboxRelay` in `@latticecms/store-mongo` gives each one to the app's `publish`, then deletes it. Without a relay, nothing is published.

- Delivery is at least once, always with the same id. Order is approximate, so a projection reads its source row again or compares versions.
- `publish` has 10 seconds. One that rejects or takes longer is tried again, forever, up to a minute apart. One that ran over can still arrive, as a repeat. An event that already failed does not stop new ones, but a retry that times out delays them by up to 10 seconds, and a backlog then moves at most 100 events for each such retry. New events that all fail hold up the ones behind them: about two a second get past by default, or one every 20 seconds if each times out.
- One relay works at a time, under a lease. Another takes over when it stops, or within about 30 seconds of a crash.
- Each event adds an insert, and each generated write runs in a transaction. An event must fit MongoDB's 16 MB limit, and an update's holds both `doc` and `previous`. A payload that `JSON.stringify` refuses, such as one with a bigint, fails the call and rolls back the write. Other values are stored as JSON writes them, so a `Date` becomes a string.
- A standalone MongoDB has no transactions, so the gap stays there, and a write stays when its event cannot be stored.

To move an app to the outbox, in this order:

1. If `publish` sends the id, deploy subscribers that read both the old message and the new one, such as `{ id, payload }`.
2. Run `ensure()` from a build that uses the outbox, before its first write.
3. Start the relay.
4. Switch `events` to the outbox.

To go back, switch `events` to the publisher. Keep the relay and those subscribers running until `_outbox` is empty and the queue holds none of the new messages.

In `@latticecms/store-mongo`, these fixes:

- The migrations lease counts its safety margin and its next renewal from when a request is sent, not from the answer. It does not use a lease whose answer came too late, and its writes wait for a majority, even when the client sets `w: 1`. Without a majority, `migrate()` waits with no limit. A slow answer could let two processes run the same migration at once. It also measures time on two clocks, so setting the system clock back does not extend a lease. Setting it forward can end one early, with `LockLost`. After a process was suspended, it checks the time before it records a migration, and stops with `LockLost` when the lease is over. It checks before each run of a migration's transaction too, so the driver no longer starts `up` again after that.
- A lease that cannot be released no longer fails a run that worked, or replaces its error. It expires instead.
- `migrate()` reads and writes `_migrations` on the primary, with read and write concern `majority`, whatever the client sets. A stale read could run a migration again.
- A transaction reads from the primary, whatever read preference the client sets, and so does a migration's with `transaction: true`, which also commits with a majority. MongoDB refuses any other there. The client's read concern still applies, so one set to `available` or `linearizable` still fails in a transaction. With an outbox, that is every generated write.

`@latticecms/cli` changes only its peer ranges.
