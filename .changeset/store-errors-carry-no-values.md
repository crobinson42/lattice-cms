---
'@latticecms/store-mongo': minor
---

**Breaking:** `MongoStore` no longer throws the driver's errors, which can quote stored or queried values in their message, stack and `errorResponse`. Those values reached spans and error logs. A call that fails in the driver, `ensure()` and `transaction` included, now throws an error named `MongoStoreCallError`:

- Its message has the command, the collection, and the driver's error name and code, such as `MongoStore: insert users failed with MongoServerError (121). …`. For `ensure()`, it also has the index's fields. For code 171, it says `cannot index parallel arrays`.
- `driverError` (the driver's error name), `code` (the driver's number, such as `121`) and `errorLabels` are properties. There is no `cause`, `errorResponse`, `codeName`, `keyPattern` or `keyValue`.
- It is a plain `Error`, so a failed call is still logged as an error and still fails its spans. On the use case and procedure spans, `error.type` is now `MongoStoreCallError`. The store's own span keeps the driver's error name.
- `ensure()`'s error for an index that differs keeps its message and no longer has a `cause`.
- `CONFLICT` and `MongoStoreError` do not change. Transactions retry as before when `work` throws the store's error itself. So do those run through `build()`'s `transaction`, also when `work` catches it. An object made from that error, such as a proxy, no longer causes a retry, and neither does an error from a second loaded copy of the package.

To migrate, replace checks on what a store call throws, such as `error instanceof MongoServerError` or `error.name === 'MongoServerError'`. The class is not exported: check `error.name === 'MongoStoreCallError'`, then `error.driverError`, `error.code` or `error.errorLabels`. A check on `error.code` alone still works for the driver's number codes. Any other code is dropped, such as the `ERR_OUT_OF_RANGE` that a 20 MB string gives: check `error.driverError`, which is `RangeError` there. Replace `hasErrorLabel(label)` with `errorLabels.includes(label)`. Look for alerts and dashboards that use the old name too. An app wrapper that hides messages by a name pattern such as `/^Mongo.*Error$/` also matches the new name and hides its safe message.

**Not covered:** `start()` still throws the driver's error. So does `migrate()`: a failed migration's error can quote stored data wherever it is printed, such as `migrate()`'s own error log line, or an app's `console.error` at startup. So can an error from an app's own use of the driver. Logs and traces written before this upgrade may still hold values.

The README also says that the outbox stores payloads, and passes them to the relay's `publish`, without encryption.
