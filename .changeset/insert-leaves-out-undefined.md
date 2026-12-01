---
'@latticecms/core': minor
'@latticecms/store-mongo': minor
---

**Breaking:** inserting a document leaves out its top-level keys set to `undefined`. `MongoStore` stored them as `null`, and `MemoryStore` kept them. An optional field that refuses null, such as `z.string().optional()`, then broke its own schema on MongoDB, and an event that carried the row, such as `deleted`, did not parse.

- Both stores' `insert` leave the key out, as `update` already removes it. What a generated create, a relation's `set` and `Repo.insert` return, and the `created` event, leave it out too.
- On MongoDB, a `nullish` field given `undefined` is now missing, not `null`. An explicit `null` is still stored, and Lattice's filters treat both as no value.
- Some required schemas take `undefined` and refuse a missing key, such as `z.unknown()`, `z.any()`, `z.custom()` and a union with `z.undefined()`. When such a field is given `undefined`, its key is now missing. The document's next generated update is `VALIDATION` unless its patch sets the field to a value, and an event that carries the document does not parse. A server with ts-pf's `validation: { output: true }`, which is off by default, refuses to return the document, so a create or an update can fail after its write is stored.
- An `undefined` inside a value does not change: `MongoStore` stores it as `null`, and `MemoryStore` keeps it.
- `storeCases` in `@latticecms/core/store/conformance` has new cases. One checks this rule. Three check a transaction that inserts a row with another row's unique key. If it removed that row first, the insert works. If it then rolls back, the removed row has its key again. If it kept that row, the insert is `CONFLICT`.

To migrate:

1. Make a top-level field that may have no value optional, such as `z.unknown().optional()`. Check each kind of schema listed above, not only `z.unknown()`. To store a null, give a nullable field an explicit `null`, not `undefined`.
2. Look for code that reads a key as `null` after an insert, or that tells `null` from a missing key, such as a raw MongoDB query with `$exists` or `$type`.
3. In a store adapter of your own, leave the keys out in `insert`, then run `storeCases`.
4. On MongoDB, clear the nulls that older versions stored. First make sure that no running process can still write them: in a rolling deploy, an old process can write one after the migration, which does not run again. Then run a migration for each optional field whose schema refuses null:

   ```ts
   await db.collection('profiles').updateMany(
     { $expr: { $eq: [{ $type: '$nickname' }, 'null'] } },
     { $unset: { nickname: '' } },
   );
   ```

   Name each field. Leave `nullable` and `nullish` fields alone, because their nulls are valid. Do not filter with `{ nickname: null }` or `{ nickname: { $type: 'null' } }`. Both also match an array that has a null in it, so `$unset` would delete that array. Do not clear the nulls with generated updates: their `updated` events carry the null in `previous`.

**Not covered:** events that already carry such a null, such as those in a queue or an outbox, do not change. A migration publishes no events.
