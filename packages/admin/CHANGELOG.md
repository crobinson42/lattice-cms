# @latticecms/admin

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
