---
'@latticecms/core': minor
'@latticecms/store-mongo': minor
'@latticecms/cli': minor
'@latticecms/admin': patch
---

**Breaking** for apps with a maskable field: a client now receives only the keys each output declares. Before, a method whose output left a field out, such as `Deals.clientOutput.pick({ title: true })`, still sent every field the returned document held, maskable ones included. Now each object in an output is cut to its declared keys, as a Zod parse would cut it. A union or an intersection keeps every key any branch declares. Keys an `afterRead` hook adds, and stored fields the schema no longer has, are cut unless the output declares them. An output that passes unknown keys through (`z.looseObject()`, `.loose()`, `.passthrough()`), or that holds `z.map()`, `z.set()` or a recursive schema, now throws at `build()`.

To migrate, declare every key a client needs in the output, and replace a loose object with `z.object()`. Generated operations are unchanged. The same rules apply to any app with a hidden field.

New: `collection({ hidden })` lists fields no client reads or writes. Trusted code, events and access rules still read them.

```ts
const Talent = collection('talent', {
  schema: z.object({ name: z.string(), blocked: z.array(z.string()).default([]) }),
  hidden: ['blocked'],
});
// An access rule reads it: a caller never sees a row that blocks it.
.collection(Talent, { access: { read: ({ actor }) => ({ blocked: { nhas: actor.userId } }) } })
```

A hidden field is a server field: it is in `serverFields` and needs no `fields` rule. It is left out of these:

- `ClientDoc<C>` and `CreateInput<C>`;
- the client's `where`, `sort` and countBy `field`, which the collection's new `queryOutput` types. A `where`, `sort` or `field` that names it anyway is `VALIDATION`;
- create and update input. A write that sends it drops it.

No client receives it from generated operations, methods, overrides or populated documents. Its JSON Schema shows it as an optional field that is never sent, with `x-lattice-hidden: true`, and the admin leaves it out.

A field marked `maskable` with `read: () => false` can move to `hidden`, which drops its `fields` rule. A maskable field stays in client types, optional, because its rule can depend on the actor.

store-mongo and cli take the new core range and change nothing else.
