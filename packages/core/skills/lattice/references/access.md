# Access

Access decides what a call may see and change. It is a filter in the query. Lattice never loads a row and then decides whether the caller may see it.

A collection's access functions attach at composition, beside its methods and overrides:

```ts
// examples/crm/src/servers/rpc/contract.ts
/** Any signed-in caller may do this. The edge has already checked the actor. */
const anyone = () => true;

// An archived deal is hidden from every read and can no longer change.
const live = () => ({ archived: { eq: false } });

// A closed deal can no longer change either. Like an archived one, it
// answers update with NOT_FOUND. It closes through deals.close, which
// refuses a second close as AlreadyClosed.
const editable = () => ({
  archived: { eq: false },
  closedAt: { exists: false },
});
```

```ts
// examples/crm/src/servers/rpc/contract.ts
  .collection(Deals, {
    access: {
      read: live,
      create: anyone,
      update: editable,
      delete: live,
      close: live,
    },
```

## How it works

- `access` has one function per action: `read` (find, count, countBy and get), `create`, `update`, `delete`, and one per method.
- Each function receives `{ actor }`, typed by the family's actor schema. `create` also receives `data`, its parsed input.
- `read`, `update`, `delete` and a method return `boolean` or a `Where` on the collection's documents, or a promise of one. `create` returns `boolean`.
- `true` allows every row. `false` refuses the call with `FORBIDDEN`. A `Where` limits the call to the rows that match: a row outside it is `NOT_FOUND` on get, update and delete, and `find` never returns it.
- `operations: ['find', 'get']` beside `access` exposes only those generated operations. The rest are not in the contract, MCP, OpenAPI or the admin, and over HTTP they are `404`. Leave out an operation that nobody may call, instead of leaving out only its access function. A relation's `list` comes with `get`, and its `set` with `update`. `[]` exposes only the methods. Write the list inline, or share one as `[...] as const satisfies readonly Action[]`. A list typed `Action[]`, or chosen with a condition, is a compile error.
- `access` takes every write, listed or not: a method that writes through a repo runs it with `ctx.access.scope(C, 'create', data)`. The list decides what clients can call, not who may write. `read` also runs for populating a ref to the collection.
- It fails closed. A missing function denies, and `access: {}` denies everything. An override uses the function of the action it replaces.
- An access `Where` is ANDed with the caller's `where` and the tenant clause. A caller can only narrow it.

A filter on the actor narrows a global collection to the caller's organization, and lets support read every row:

```ts
// examples/crm/src/servers/rpc/contract.ts
  .collection(Memberships, {
    // A member reads the memberships of the organization it acts in: its
    // team, for a team list or an owner picker. Support reads every one.
    // An organization switcher uses /auth organizations instead, since /rpc
    // needs an organization first. Only trusted code writes them.
    operations: ['find', 'count', 'countBy', 'get'],
    access: {
      read: ({ actor }) =>
        'support' in actor
          ? true
          : { organizationId: { eq: actor.organizationId } },
    },
  })
```

A soft delete is a `read` filter, as `live` is above, with an override of `delete`. Read [override.md](override.md).

## In a hand-written use case

The family checks access before every `execute`: generated operations, overrides and methods. A hand-written use case gets the same filter with `ctx.access.scope(C, action)` and passes the `Scope` to every repo call:

```ts
// examples/crm/src/app/use-cases/deals/close-deal.ts
    const scope = await ctx.access.scope(Deals, 'close');
    return this.deps.transaction(async ({ repos: { deals }, events }) => {
      // The condition is checked in the same write, so two closes cannot
      // both win: the second finds the deal closed and gets null.
      const closed = await deals.update(
        input.id,
        { stage: input.outcome, closedAt: new Date().toISOString() },
        scope,
        { if: { closedAt: { exists: false } } },
      );
```

A deal outside the scope is `null` there, as it is `NOT_FOUND` to a client. The scope and the `if` are one filter in one store call.

## Do not

- Do not load a document and then check the actor against it. Return a `Where` instead.
- Do not pass `unscoped` from a use case that acts for a caller. It skips access and tenancy.
- Do not put authentication in an access function. The edge proves the caller. Access sees the actor it built.
- Do not filter by a maskable field. A `Where` on `amount` reveals a bound on hidden values.

## Errors you will see

- A `Where` that names a field the collection lacks does not compile: TypeScript says the object is not assignable to `boolean | Where<...>`.
- A key that is not an action or a method fails `.collection()` with `'~error'`: `"publish" is not an action of deals`.
- With several such keys, TypeScript may name the type `AccessError<…>` and not the keys.
- An `operations` list typed `Action[]`, or chosen with a condition, fails with `operations must be one literal list, …`. Write it inline, or declare it `as const`.
- An override of an operation that `operations` leaves out fails to compile, and throws `deals overrides "delete", which its operations do not expose`.
- A method with no access function fails with `deals.close has no access function; it is always FORBIDDEN`.
- At runtime, a refusal is `FORBIDDEN`, logged once, and a row outside the filter is `NOT_FOUND`.
