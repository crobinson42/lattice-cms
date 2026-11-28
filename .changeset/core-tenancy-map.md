---
'@latticecms/core': minor
---

**Breaking.** `family({ tenantOf })` is a map keyed by tenant field, so an app can have more than one kind of tenant. Wrap the function under the name your collections give as `tenant`:

```ts
// before
tenantOf: (actor) => actor.organizationId,
// after
tenantOf: { organizationId: (actor) => actor.organizationId },
```

- A collection whose tenant field has no entry is a compile error and a throw. Code that called `AppUseCase.tenantOf(actor)` calls `AppUseCase.tenantOf.organizationId?.(actor)`. `Family`'s second type parameter is now the map's keys, in place of a boolean.
- An entry may return `tenancy.none`, for an actor with no tenant of that kind, such as an anonymous one. Every valid call on that field's collections is `FORBIDDEN`, before any access function runs. Code that calls an entry itself must handle `tenancy.none` in its return value. The README has an "Anonymous reads" recipe.
- A `tenancy.bypass` covers only its own field's collections.
- Log lines and use case spans carry the tenant of the call's own collection. A call on a global collection no longer logs `tenantId` or `tenancy`, so check any dashboard or alert that reads them there.
- `onDelete` still stays inside the parent's tenant. A `cascade` or `nullify` between collections with different tenant fields now throws at `build()`, for a `many()` target too. If two names mean one kind of tenant, such as `organizationId` and `orgId`, use one name in both collections and rename the stored field, as below. Otherwise, use `restrict` and handle `<parent>.deleted`. `restrict` there counts only rows whose tenant id equals the parent's. Between two kinds of tenant it counts none if their ids never share a value, and the delete leaves the refs dangling. If they can share one, another tenant's row can block the delete.
- A cascade from a tenanted collection to a global one, directly or through other global ones, now throws at `build()` if any tenanted collection refers to that global one, whatever that ref's `onDelete`. Before, such a delete could delete or change another tenant's rows, or reveal them in a `REFERENCED`. Give each global collection on the path a tenant, as below, or do not cascade along it. The check reads the declared refs, not access or overrides.
- A cascade from a global document now fails when it reaches a tenanted document whose tenant is missing or not a string, if a tenanted collection refers to that document's collection. Before, the next `onDelete` steps reached every tenant's rows. Give such rows their tenant in a migration, and the rows of their `many()` relations' `through` collections too.

Both migrations below also cover the `through` collection of each of the collection's `many()` relations, because join rows store the parent's tenant. A join row left behind is invisible: its relation lists nothing, and deleting a tenanted document skips it.

Do not use `transaction: true` for them: MongoDB refuses to drop an index in a transaction. So a migration can stop partway and run again. Make each step safe to repeat, and skip a collection or an index that does not exist. On a new database none do, because migrations run before `ensure()`.

To rename a tenant field:

1. Stop every instance of the old version. It cannot see renamed rows, and it would write more under the old name.
2. In a migration, drop the indexes on the old name first. While a unique one remains, renamed rows lose that part of its key, so two tenants' rows can clash and stop the rename partway.
3. In the same migration, rename the field on the rows that have the old one. First check that none of those rows also has a field with the new name: `$rename` overwrites it. Then check that no row still has the old one.
4. Run `ensure()`, which creates the new indexes, then start the new version.

A global collection can take a tenant only if each of its documents belongs to one tenant. To find out, follow the refs to and from each document, join rows and other global documents included. Do not follow a ref to a document whose collection stays global, such as a shared tag. If a document or join row of such a collection refers to this one, decide by hand whether tenants share it. If the refs lead to more than one tenant, or your app shares the document in another way, do not give its collection a tenant: do not cascade to it instead, which needs no migration. To give a collection a tenant:

1. Stop every instance of the old version. It would write rows with no tenant. Then look for shared documents again.
2. In a migration, drop the unique indexes without the tenant field. `ensure()` never drops an index, so they would still clash across tenants.
3. In the same migration, set the tenant on every row. Do not change its refs, so a second run finds the same tenant. Decide by hand about a row that no ref ties to a tenant.
4. At the end of the same migration, check two things, and throw if either fails. Every row has a non-empty string as its tenant, `through` rows too. And every ref to or from those rows that joins two collections with the same tenant field, and whose target exists, points at a row in the same tenant. If this finds a shared document, remove every tenant this migration set, `through` rows too, before you keep that collection global.
5. Run `ensure()`, then start the new version.

The README and the agent skill say that core runs on Node only, and how a browser bundle imports it. The README also says that a write through `repos` publishes no event.
