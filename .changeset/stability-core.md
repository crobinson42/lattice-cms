---
'@latticecms/core': minor
---

**Breaking:** `labelOf` is no longer exported; read `Collection.label`. No app or package imported it.

The README has a "Stability" section: what is public ahead of 1.0, and what is not. A label derived from a slug may change in a minor, so declare `label` when the words matter.
