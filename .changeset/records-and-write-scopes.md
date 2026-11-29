---
'@latticecms/core': patch
---

Docs only. `operations` does change one kind of scope, and the README now says so. With the default access, `ctx.access.scope()` for a `create`, `update` or `delete` that `operations` leaves out is `FORBIDDEN`, because `access` cannot name that write. A `read` scope is unchanged. In a method, use the scope of the method's own name. No code changed, only comments.
