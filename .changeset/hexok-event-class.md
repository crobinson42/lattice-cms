---
'@latticecms/core': minor
'@latticecms/store-mongo': minor
'@latticecms/cli': minor
---

**Breaking:** core needs hexok 2.3.1, and `EventClassOf` is removed. hexok 2.3's `Event()` returns a named type, `EventClass<Token, Schema>`, which `EventClassOf` only aliased.

To migrate:

- Run `npm install hexok@^2.3.1` in each workspace that has it.
- Replace `EventClassOf<Token, Schema>` from `@latticecms/core` with `EventClass<Token, Schema>` from `hexok`.

`CollectionEvent` is now a hexok `EventClass`. An app's declarations shrink: in core's 17-collection fixture, a catalog of 85 events went from 466 KB to 57 KB.

store-mongo's hexok peer is `^2.3.1` too, matching core's. store-mongo and cli otherwise take the new core range and change nothing.
