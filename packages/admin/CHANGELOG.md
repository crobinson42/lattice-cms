# @latticecms/admin

## 0.2.3

### Patch Changes

- [#88](https://github.com/crobinson42/lattice-cms/pull/88) [`3475c2b`](https://github.com/crobinson42/lattice-cms/commit/3475c2b7d66a1337466cfc37131333d33ba406e0) Thanks [@crobinson42](https://github.com/crobinson42)! - The README has a "Stability" section: the admin stays on 0.x after core's 1.0.

## 0.2.2

### Patch Changes

- [#76](https://github.com/crobinson42/lattice-cms/pull/76) [`39a7cc0`](https://github.com/crobinson42/lattice-cms/commit/39a7cc0468d60af34c70feb11599e3da39be243c) Thanks [@crobinson42](https://github.com/crobinson42)! - **Breaking** for apps with a maskable field: a client now receives only the keys each output declares. Before, a method whose output left a field out, such as `Deals.clientOutput.pick({ title: true })`, still sent every field the returned document held, maskable ones included. Now each object in an output is cut to its declared keys, as a Zod parse would cut it. A union or an intersection keeps every key any branch declares. Keys an `afterRead` hook adds, and stored fields the schema no longer has, are cut unless the output declares them. An output that passes unknown keys through (`z.looseObject()`, `.loose()`, `.passthrough()`), or that holds `z.map()`, `z.set()` or a recursive schema, now throws at `build()`.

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

## 0.2.1

### Patch Changes

- [#35](https://github.com/crobinson42/lattice-cms/pull/35) [`052d27d`](https://github.com/crobinson42/lattice-cms/commit/052d27d3158993ddb76e83f6f967d6eafa4de490) Thanks [@crobinson42](https://github.com/crobinson42)! - A method whose input has no JSON Schema, such as one that takes a file or a `z.date()`, is no longer shown. The admin cannot build a form for it, so a required field could not be sent. This also hides such a method when all its fields are optional, though it could be called with no input.

## 0.2.0

### Minor Changes

- [#27](https://github.com/crobinson42/lattice-cms/pull/27) [`e27af83`](https://github.com/crobinson42/lattice-cms/commit/e27af8304a2064edddb2ceb5b7f678882d105a21) Thanks [@crobinson42](https://github.com/crobinson42)! - The admin works with a collection that leaves out some generated operations. Without `find`, its page shows its actions and says it cannot be listed, and a ref to it is an id box. A document has a page when its collection has `get`, `delete` or a method that takes an `id`, and nothing links to one that has none. Edit needs both `get` and `update`. After a create with no `get`, it opens the list, and with no `find` either it says what was created. After a delete with no `find`, it says what was deleted. Without `get`, a method's returned document is shown on the page. A `REFERENCED` refusal names a relation whose parent is not in the catalog.

## 0.1.3

### Patch Changes

- [#25](https://github.com/crobinson42/lattice-cms/pull/25) [`fc30962`](https://github.com/crobinson42/lattice-cms/commit/fc30962409b68597fac8007597c9d9b3ac5fd274) Thanks [@crobinson42](https://github.com/crobinson42)! - The npm package includes `CHANGELOG.md`, so a release's migration steps come with it.

## 0.1.2

### Patch Changes

- [#20](https://github.com/crobinson42/lattice-cms/pull/20) [`9df6bfe`](https://github.com/crobinson42/lattice-cms/commit/9df6bfeba4f3791d6f0ca9db352a649f859cab1a) Thanks [@crobinson42](https://github.com/crobinson42)! - The admin reads a catalog that has `countBy` procedures.

## 0.1.1

### Patch Changes

- [#4](https://github.com/crobinson42/lattice-cms/pull/4) [`66d2468`](https://github.com/crobinson42/lattice-cms/commit/66d246810820613c55450be4e8ff5129265b69af) Thanks [@crobinson42](https://github.com/crobinson42)! - The filter menu labels an array field's `has` and `nhas` as "has" and "does not have".

## 0.1.0

### Minor Changes

- [`9f4095d`](https://github.com/crobinson42/lattice-cms/commit/9f4095ddaadeff1e04db873247fc8aa86fb292bd) Thanks [@crobinson42](https://github.com/crobinson42)! - First release. `<Admin>` renders an admin for a Lattice app from the catalog the app serves, with no per-collection code, and `@latticecms/admin/admin.css` styles it with no Tailwind in the app.

  - Props: `fetch` (the app's, with its session and organization), `catalogUrl`, `basePath` and an optional `header`. The app keys it by organization.
  - The catalog is read with a type guard over what the admin uses, and an unreadable one names what it lacks. Procedures are grouped by their `lattice` meta, and called by path through a ts-pf `FetchLink` and swr, refetched on focus.
  - Pages on the History API under `basePath`: the collection index, a list (columns from the schema, a filter per field, a one-column sort, Next and Back over cursors, and a count, kept in the URL), and a document (populated refs as links, a tab per relation, withheld fields absent, system fields read-only). Unknown routes and missing documents show not-found.
  - Writes from one form renderer over the procedure's input schema: create, edit (only the changed fields, never a withheld one; clearing an optional field sends `null`), delete after a confirmation (a `REFERENCED` refusal links to what still refers to the document, or names the relation whose links do), methods as document or collection actions, and a relation tab that pages its links and sets them all at once. A ref is picked by searching its target's title; a field outside the subset is JSON text.
  - After a write, what it changed refetches in place. After a delete, the list fetches fresh, so it never shows the deleted document.
  - Refusals show: a `VALIDATION` issue at the filter, column or form field its path names, and any other code with its message.
  - About 56 kB gzipped without React, which the crm's bundle test holds to a budget.

  Install the peers in the app: `npm install @latticecms/admin react@^19 react-dom@^19 @ts-pf/client-http@^1 @ts-pf/protocol@^1`. See the [README](./README.md#install).
