# Tenancy

A collection with `tenant: 'organizationId'` keeps each tenant's rows apart. Lattice adds the field to the output, stamps it on create, and filters every call by the caller's tenant. A collection without `tenant` is global.

The family says each call's tenant:

```ts
// examples/crm/src/app/use-cases/context.ts
/** The app's one use case family. Generated and hand-written use cases share it. */
export const AppUseCase = family({
  actor: actorSchema,
  actorId: (actor) => actor.userId,
  tenantOf: {
    organizationId: (actor) =>
      'support' in actor ? tenancy.bypass : actor.organizationId,
  },
  // Its domain errors are refusals; any other error is logged as a failure.
  refusals: [DomainError],
});
```

## How it works

- `tenantOf` is a map keyed by tenant field, and each tenanted collection's field needs an entry. An entry returns the actor's tenant id, `tenancy.bypass` for a platform actor such as support staff, or `tenancy.none` for an actor with no tenant of that kind.
- `tenancy.none` makes every valid call on that field's collections `FORBIDDEN`, before any access function runs. A populated ref into one is `{ id }`.
- An answer for one field says nothing about another: a bypass of `organizationId` does not bypass `professionalId`.
- `onDelete` stays inside the parent's tenant. Between two tenant fields, `cascade` and `nullify` throw at `build()`. `restrict` there counts only rows whose tenant id equals the parent's: none, when the fields hold different kinds of id that never share a value.
- A cascade from a tenanted collection to a global one, directly or through other global ones, throws at `build()` if any tenanted collection refers to that global one, whatever that ref's `onDelete`. Give each global collection on the path a tenant, or do not cascade along it. Access and overrides do not change the check.
- The tenant field is in `Doc` and `Where`, never in create or update input. Create stamps it after `beforeChange`. Update never writes it.
- Every scope is the tenant clause ANDed with the access `Where`. Another tenant's row is `NOT_FOUND`, and `find` never returns it, page after page.
- A bypassed call reads across tenants and writes nothing on a tenanted collection: generated create, update and delete are `FORBIDDEN`, and so is a repo write through its scope. Each bypassed scope writes one `tenancy.bypass` log line.
- The actor schema validates the bypass flag. The edge sets it from server config, never from the request.

The crm proves isolation over HTTP:

```ts
// examples/crm/src/servers/http/tenancy.test.ts
    // An id from another organization is not there at all.
    expect(await code(a, 'companies/get', { id: bolt })).toBe('NOT_FOUND');
    expect(await code(b, 'companies/get', { id: acme })).toBe('NOT_FOUND');
    // A where on the tenant field cannot reach past the tenant filter.
    expect(
      await ok(a, 'companies/find', {
        where: { organizationId: { eq: 'org-b' } },
      }),
    ).toMatchObject({ docs: [] });
```

## Server code names its tenant

Code that acts for no caller says which tenant it works in. An event handler reads with `tenancy.scope(C, tenantId)`: the tenant clause, and no access. An insert through it is stamped with that tenant.

```ts
// examples/crm/src/app/event-handlers/deal-closed-integration.ts
    const { dealId, outcome, tenantId } = event.payload;
    const deal = await this.deps.deals.get(
      dealId,
      tenancy.scope(Deals, tenantId),
    );
```

`unscoped` reads and writes every tenant. A script that acts for no tenant passes it. It cannot insert into a tenanted collection, since the row would belong to no tenant.

A global collection, such as the crm's `organizations` and `memberships`, has no tenant field. Its `read` access does the narrowing:

```ts
// examples/crm/src/servers/rpc/contract.ts
  .collection(Organizations, {
    // A member reads the organization it acts in, and support every one.
    // Only trusted code writes them.
    operations: ['find', 'count', 'countBy', 'get'],
    access: {
      read: ({ actor }) =>
        'support' in actor ? true : { id: { eq: actor.organizationId } },
    },
  });
```

## Do not

- Do not put the tenant field in the schema. Lattice adds it.
- Do not take the tenant from the request body. The edge checks membership and puts the tenant on the actor.
- Do not pass `unscoped` in an event handler. Use the event's `tenantId` with `tenancy.scope`. The exception is a `<parent>.deleted` handler for rows with another tenant field: it finds them with `unscoped`, decides which to change, and writes each under `tenancy.scope` with that row's own tenant. Those writes publish no events and run no `onDelete`, so the handler does any work below the rows too.
- Do not write through a bypass. Support reads; a write is a separate, audited path.
- Do not return `tenancy.bypass` for an anonymous actor. Return `tenancy.none`, and put what anyone may read in a global collection. Then check the access of every global collection: `read: () => true` opens it to everyone.

## Errors you will see

- A schema field with the tenant's name fails `collection()` with `'~error'`: `tenant "organizationId" is stamped by Lattice; it cannot be a schema field, a reserved name or an invalid field name`.
- A collection whose tenant field has no entry in `tenantOf` fails `.collection()`: `"notes" is tenanted by "organizationId", but the family's tenantOf has no entry for it`.
- A `cascade` or `nullify` between two tenant fields throws at `build()`: `"applications.jobId" cannot cascade: "applications" is tenanted by "professionalId" and "jobs" by "organizationId", and onDelete stays inside one tenant. If both hold the same tenant id, use one field name. Otherwise use restrict, and handle "jobs.deleted" in an event handler`.
- A cascade to a global collection that a tenanted one refers to throws at `build()`: `"messages.threadId" refers to "threads", which is global, and deleting from "projects" cascades to it by "threads.projectId". The delete would reach every tenant's "messages". Give each global collection on that path a tenant, or do not cascade along it`. For a `many()` relation, it names the relation, then the join's field: `"members.follows" ("member_threads.threadsId")`.
- `insert` with `unscoped` on a tenanted collection does not compile, and throws `"notes" is tenanted, so insert needs a scope with a tenant, such as tenancy.scope()`.
- At runtime, a bypass write is `FORBIDDEN`, as is any call where the entry returned `tenancy.none`, and another tenant's row is `NOT_FOUND`.
