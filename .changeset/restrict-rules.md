---
'@latticecms/core': minor
'@latticecms/store-mongo': minor
'@latticecms/cli': minor
---

**Breaking:** a `restrict` between two tenant fields throws at `build()`, as `cascade` and `nullify` already did. This covers a `ref()`, and a `many()` whose target is tenanted by another field. `restrict` is the default for both.

A collection tenanted by `professionalId` with `jobId: ref('jobs')`, where `jobs` is tenanted by `organizationId`, used to build. Its `restrict` ran the job's organization id against `professionalId`, counted nothing, and let the job's delete leave the ref dangling. Now `build()` throws:

```
"bookings.jobId" cannot restrict: "bookings" is tenanted by "professionalId" and "jobs" by "organizationId", and onDelete stays inside one tenant. If both hold the same tenant id, use one field name. Otherwise store the id without ref() or many(), and handle "jobs.deleted" in an event handler
```

A `many('jobs', { through: 'skill_jobs' })` on such a collection throws the same way, naming `"skills.jobs" ("skill_jobs.jobsId")`.

To migrate:

- **Both fields hold the same kind of tenant id under two names, such as `orgId` and `organizationId`.** Use one name. That is a data migration: rewrite the field in every stored document, and drop the old indexes, which `ensure()` does not remove.
- **Otherwise,** make the field a plain `z.string()`, or the join a collection of your own, and handle `<parent>.deleted`. A plain id loses population, the admin's link to the target, and the index `ensure()` made for the ref. Declare that index in `indexes` if queries need it.

An app whose tenanted collections all use one tenant field, or whose refs point at global collections, is unaffected.

`restrict` also counts rows the read filter hides, so an archived child blocks its parent's delete. This was already the behavior, and it is now documented as the rule.

store-mongo and cli take the new core range and change nothing else.
