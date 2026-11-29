---
status: accepted
strength: default
date: 2026-11-28
revisit: Support staff need to write across tenants, an app needs a bypass decided by something the actor cannot carry, or a second app needs restrict, cascade or nullify between two tenant fields.
supersedes: 0024
---

# 0047. `tenantOf` is a map by tenant field, and `tenancy.none` is no tenant

Extends [0009](0009-strict-tenant-isolation-in-v1.md): a `tenantOf` entry returns `tenancy.bypass`. This replaces 0009's `tenancy.bypass(actor)`.

## Decision

- **A call's tenant comes from the family, with one entry per tenant field.** `family({ tenantOf: { organizationId: (a) => … } })`. An entry returns a tenant id, `tenancy.bypass` for a platform actor, or `tenancy.none` for an actor with no tenant of that kind. Anything else fails the call. The actor schema validates the bypass flag. The edge sets it per request.
- **A tenanted collection needs an entry for its field.** Without one, `.collection()` is a compile error and a throw. Only the map's own keys count.
- **Access keeps one answer per field per call.** An answer for one field says nothing about another.
- **`none` refuses.** Every valid call on the field's collections is `FORBIDDEN`, before any access function runs.
- **A bypass reads only, on its own field's collections.** It has no tenant clause there. Generated create, update and delete, and a relation's `set`, are `FORBIDDEN`, and so are a repo's writes through its scope. The call's log line carries `tenancy: 'bypass'`, and each bypassed scope is logged with the actor, collection and action.
- **Logs and spans carry the tenant of the call's own collection.** No other entry runs for them. A call on a global collection has none.
- **Every scope carries the tenant clause.** `ctx.access.scope()` ANDs it with the access `Where`. The clause is not part of the access answer, so create is stamped too. The tenant field is in the output, `Doc` and `Where`, never in create or update input, and update never writes it.
- **Server code says which tenant it works in.** `tenancy.scope(C, tenantId)` adds the tenant clause and no access, and stamps the tenant on insert. `unscoped` reads and writes across tenants, but on a tenanted collection it cannot `insert` or take a number with `next`. That is a compile error and a throw.
- **`onDelete` stays inside the parent's tenant, as [0028](0028-relations-delete-in-a-store-transaction-as-system-work.md) says.**
  - A `cascade` or `nullify` between two tenant fields throws at `build()`. The app does that work in a handler of `<parent>.deleted`.
  - `restrict` between two tenant fields keeps the parent's clause. When the fields hold different kinds of id that never share a value, it counts nothing, and the delete leaves the refs dangling.
  - A cascade from a tenanted collection to a global one, directly or through other global ones, throws at `build()` if any tenanted collection refers to that global one, whatever that ref's `onDelete`. The check reads declared refs only, never access or overrides.
  - A cascade from a global parent fails at a tenanted row whose tenant is missing or not a string, if a tenanted collection refers to that row's collection. Otherwise the next steps would have no clause.

## Why

[0009](0009-strict-tenant-isolation-in-v1.md) logs every bypass. When the family decides, the decision is made once, on every path: RPC, local and `build().context()`. Otherwise every context builder repeats it. Read-only is the narrow start: support can look, and a mistaken write cannot touch another tenant. A row without a tenant would be invisible to every tenant, so no path may insert one.

A marketplace has organizations and professionals. One function cannot say which id a collection needs, so it could stamp one kind of id in the other's field. An anonymous actor has no tenant, and 0024 offered it only an id or a bypass.

Writes do not check refs, so any tenant can store another's id. If `onDelete` found children across tenants, deleting a row could delete or change another tenant's rows, and another tenant's row could block a delete. Field names cannot tell the safe cases apart: an app may name one kind of tenant `organizationId` in one collection and `orgId` in another. With the parent's clause, a `cascade` or `nullify` between different kinds of id would match nothing and leave orphans with no error, so it throws. The exception is two kinds of id that share a value: there `restrict` can still count another tenant's row, and Lattice cannot tell from field names.

A global document has no tenant to pass on. Below one, a delete that started inside a tenant would reach every tenant's rows, and a `restrict` would reveal them. A delete that starts at a global document still finds children across tenants, as 0028 says: no tenant owns that document.

## Rejected

- **`tenantOf(actor, field)`:** the compiler cannot check that each field is handled.
- **`onDelete` across tenants when the fields differ:** built first. Review reproduced a delete in one organization removing another's rows, when the two collections named the organization differently.
- **Carrying the first tenant through global documents:** the shared document is still deleted, so other tenants' refs to it dangle, and it needs a rule for a tenant field that differs further down.
- **Refusing every ref between tenant fields:** `restrict` is the default, so every such `ref()` would fail.
- **`restrict` counting across tenants:** another tenant's row could block a delete, and would reveal that it exists.
- **Reading `undefined` as `none`:** a forgotten value would look deliberate.
- **`bypass` for anonymous reads:** only access rules would protect every tenant's rows.
- **A per-context `tenancy.bypass(actor)` set by the edge:** every context builder repeats the decision, and the argument repeats an actor the family already has.
- **A read-write bypass:** widen it when a real support case needs it.
- **Banning `unscoped` on tenanted collections in favor of a `tenancy.all`:** one more name for the same explicit opt-out.
- **`unscoped('reason')`:** a string at every call, and a repo has no logger to log it with.
