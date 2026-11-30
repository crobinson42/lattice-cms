---
'@latticecms/store-mongo': patch
---

`MongoStore` runs the calls in a transaction one at a time, in the order they were made. The MongoDB driver does not support calls at the same time there, and the README was wrong to say that they work after the first one. Core also made some: a read that populates two collections, when an override calls it in a transaction. `Promise.all` now works anywhere in `work`, and is no faster than awaiting each call.

When `work` ends, `MongoStore` finishes the calls already made and refuses later ones, before the driver commits, rolls back or runs `work` again. Before, a call that was not awaited on the store from `store.transaction()` could join the retry, and its write could commit. An app's own `transaction` from `build()` already waited for its repo and generated calls.

Each call builds its filter, update or document when it is made, so a later change to an `if` guard does not reach a call that waits. A filter's `in` and `nin` lists are copied, and other nested objects and arrays are not. Do not change a call's arguments until it settles.

A nested `transaction` that starts after `work` ends now throws without running its own `work`. Await one that starts before: the outer one does not wait for it.

In a migration with `transaction: true`, await each call that uses `session` before the next one. `MongoStore` cannot order those.
