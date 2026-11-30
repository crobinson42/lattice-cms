---
'@latticecms/core': patch
---

Docs only. Do not use a number from `next` outside the database until its transaction commits: after a rollback, another call can get it. On MongoDB, a failover can undo any write or commit that no majority has confirmed, a `next` included.

If your app uses the upload recipe on MongoDB, set write concern `majority` on every client that writes its rows, even if you run no cleanup jobs. Otherwise, failovers and repeated calls to `confirm` can leave a ready row whose file was deleted.

Also check the job that deletes objects, and how you erase files for good:

- Count the rows for each key. Do not look up many keys with one `find`, which returns 20 rows by default.
- On MongoDB, an ordinary read can see a removal that a failover can still undo. Count in a transaction, through the `repos` that `work` receives, on a store with read and write concern `majority`, even if the job writes no rows. Delete the object only after the transaction resolves with 0.
- Before you erase an object that no row names, check the same way, and check that it is at least a day old.
- Follow the README's new rule for giving rows the keys of old objects.

The README also says what to do when the answer to `confirm` is lost. On MongoDB, a failover can also undo a ready file that `get` returns, unless its store has read concern `majority`.
