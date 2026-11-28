---
'@latticecms/core': minor
'@latticecms/store-mongo': minor
'@latticecms/cli': minor
---

`.collection(C, { operations: ['find', 'get'] })` exposes only the generated operations it lists. One left out is not in the contract, `useCases`, the catalog, OpenAPI, MCP or the admin, and over HTTP it is the same `404` as an unknown procedure. `[]` exposes only the methods, and a collection with no methods either has no slice. A relation's `list` is exposed with `get`, and its `set` with `update`. `access` takes only the listed writes, the methods, and always `read`. Overriding an operation that is left out is a compile error and a throw. Repos, scopes, refs, population, `onDelete`, events and methods do not change. Leave `operations` out to expose all seven, as before.

Leaving an operation out removes its types, such as `Contract['notes']['get']`, and turns its `FORBIDDEN` into a `404`. Before you leave one out, change any client that calls it or uses its types. The core README says what to use instead, and how to test access without `find`. `Action`, the name of a generated operation, is exported, so that an app's declarations can name it.

`@latticecms/store-mongo` and `@latticecms/cli` change only their `@latticecms/core` peer range.
