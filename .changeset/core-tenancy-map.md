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

Both migrations below also cover the `through` collection of each of the collection's `many()` relations, because join rows store the parent's tenant. A join row left behind is invisible: its relation lists nothing, and its `restrict` and `cascade` skip it.

To rename a tenant field:

1. Stop every instance of the old version. It cannot see renamed rows, and it would write more under the old name.
2. In a migration, drop the indexes on the old name first. While a unique one remains, renamed rows lose that part of its key, so two tenants' rows can clash and stop the rename partway.
3. In the same migration, rename the field. Check that no row still has the old one.
4. Run `ensure()`, which creates the new indexes, then start the new version.

To give a global collection a tenant:

1. Stop every instance of the old version. It would write rows with no tenant.
2. In a migration, drop the unique indexes without the tenant field. `ensure()` never drops an index, so they would still clash across tenants.
3. In the same migration, set the tenant on every row. A document that several tenants refer to cannot take one tenant: the others would lose it, and their refs would dangle. Make a copy for each tenant and point its refs at the copy, or do not cascade to that collection.
4. Run `ensure()`, then start the new version.

The README and the agent skill say that core runs on Node only, and how a browser bundle imports it. The README also says that a write through `repos` publishes no event.
