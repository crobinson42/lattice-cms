---
'@latticecms/core': minor
'@latticecms/store-mongo': minor
'@latticecms/cli': minor
---

**Breaking:** only the refusals an app declares are logged as refusals. A refusal is a `LatticeError`, a hexok `VALIDATION`, or a member of a catalog listed in `family({ refusals })`. Any other error is a failure: logged at error, and its spans record ERROR with `error.type`.

Before, a member of any hexok `Errors` catalog was a refusal. So a call to a `MongoStore` that was not started was logged at info as `refused`, and the use case span had no error. `MongoStoreError` is now a failure, as is any library's catalog.

An error the family logged as a failure fails on the procedure span too, even when the app's `errors.map` sends the client a declared code. The client still receives that code.

To migrate, list your own catalogs in `family()`:

```ts
export const AppUseCase = family({
  actor,
  actorId: (actor) => actor.userId,
  refusals: [DomainError, QuotaError],
});
```

List each catalog that `errors.map` sends to clients. A hexok package's catalog that is a refusal for your app, such as an auth package's, goes there too. Without the list, your domain errors are logged at error and their spans record ERROR. Nothing else changes: what a client receives is the same.

store-mongo takes core 0.17, and its README says `MongoStoreError` is a failure. cli takes the new core range.
