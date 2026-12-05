---
'@latticecms/core': minor
'@latticecms/store-mongo': minor
'@latticecms/cli': minor
---

**Breaking:** `.collection()`'s `operations` list must be one literal. A list typed `Action[]`, or chosen with a condition, is a compile error, because its type held operations the collection does not serve, and a client compiled calls that answered `404`. To migrate, write the list inline, or declare a shared one `as const satisfies readonly Action[]`.

`access` now takes `create`, `update` and `delete` whatever `operations` lists. Access says who may write by any path, and the list says what clients can call. A method that writes through a repo runs the write's rule with `ctx.access.scope(C, 'create', data)`, even when the collection exposes no generated `create`. That scope was `FORBIDDEN` before, because `access` could not name it. Nothing changes at runtime for an app that compiled before.
