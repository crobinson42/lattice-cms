---
'@latticecms/store-mongo': patch
---

Docs only. The README has a section on write concern: where it comes from, what timeouts and errors mean, and what to set before the app does something outside the database that it cannot undo. MongoDB's default can be `w: 1` on a replica set with an arbiter. When such a step relies on a read, read in a transaction, through the `repos` that `work` receives, on a store with read and write concern `majority`. `readConcernLevel` in the URL replaces the `readConcern` in `client`. The README also says that after a rollback, another call can get the same number from `next`.
