---
'@latticecms/core': minor
'@latticecms/store-mongo': minor
---

**Breaking:** stored values follow JSON's rule for `undefined`, at any depth, and a filter can no longer drop a condition by setting it to `undefined` ([0059](https://github.com/crobinson42/lattice-cms/blob/main/docs/decisions/0059-stored-values-follow-json-for-undefined.md)).

- **Values.** A key set to `undefined` is left out at any depth, not just at the top level. An `undefined` array element is stored as `null`. Before, `MongoStore` stored a nested `undefined` as `null`, and `MemoryStore` kept it. Both stores now call `stored()` from `@latticecms/core/store` in `insert` and on each `update` value. What a create returns and its `created` event match the stored row. A class instance, or a value that serializes itself (`toJSON` or `toBSON`), is passed through unchanged.
- **Schemas.** `collection()` throws on a schema this rule would break, at any depth:
  - A required key that keeps `undefined`, such as `z.unknown()`, `z.any()`, `z.custom()`, `z.void()`, `z.undefined()` or a union with `z.undefined()`. Such a key went missing after a write, so the document's next generated update was `VALIDATION`, and its events did not parse.
  - An array or tuple element that keeps `undefined` and refuses `null`, such as `z.array(z.string().optional())`.
  - A default that replaces `undefined` still passes.
  - The Date and transform checks now look inside tuples, record values, intersections and `z.lazy()` too.
- **Filters.** A client's `where` is `VALIDATION` when a field has no operator (`{ status: {} }`) or an operator set to `undefined` (`{ ownerId: { eq: undefined } }`). Before, MemoryStore matched every row and MongoStore matched none. A field set to `undefined` (`{ status: undefined }`) is still left out, as a missing one is. Every store call that takes a `where` throws a plain `Error` naming the field for the same filters. Code-built filters, such as access answers and repo filters, already threw.
- `storeCases` in `@latticecms/core/store/conformance` has three new cases: nested values on insert, nested values on update, and refused filters.

To migrate:

1. Run the app's build or tests. `collection()` names each schema it refuses. Make a key optional, such as `z.unknown().optional()`, or let an element hold `null`, such as `.nullish()`.
2. Look for client code that builds a filter from values that may be `undefined`, such as `{ ownerId: { eq: user?.id } }`. Leave the field out instead: `...(id === undefined ? {} : { ownerId: { eq: id } })`. Over HTTP, such a field arrives as `{}` and is now `VALIDATION`.
3. Look for code that reads `null` where a nested key was set to `undefined`, or that tells the two apart, such as a raw MongoDB query with `$exists` or `$type` on a nested path.
4. In a store adapter of your own, call `stored()` on each inserted document and each `update` value. Throw on a `where` field with no operator or an `undefined` operator. Then run `storeCases`.

Not changed: rows already stored keep their nested `null`s. Lattice's filters reach only top-level fields, so no filter result changes. To clear old nulls, use a migration as in 0.14.0's notes, with the nested path.
