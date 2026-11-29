---
'@latticecms/cli': minor
---

Takes `@latticecms/store-mongo` 0.14, whose store calls no longer throw the driver's errors. The cli itself does not change. `lattice migrate` can still print a failed migration's error, which can quote stored data.
