---
'@latticecms/core': patch
---

The README no longer promises an `@hexok/authz` adapter. hexok's authz is shelved; `Access` is Lattice's own port, frozen at 1.0, and `build({ access })` takes any adapter of it.
