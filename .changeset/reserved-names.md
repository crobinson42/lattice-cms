---
'@latticecms/core': minor
'@latticecms/store-mongo': minor
'@latticecms/cli': minor
---

**Breaking:** Lattice reserves names for generated code it may add later, so adding it is not a breaking change after 1.0. Each is now a compile error and a throw:

- a field, tenant field or link field that starts with `_`, or is named `if`;
- a collection slug, or a `many()` relation's `through`, that ends with `_versions`;
- a method or relation named `upsert`.

To migrate, rename the field, slug, method or relation. A renamed field or slug needs a migration of its stored data. Core exports `reservedSlugSuffixes`, and `lattice collection` refuses those slugs.
