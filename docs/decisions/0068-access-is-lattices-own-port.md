---
status: accepted
strength: default
date: 2026-12-04
revisit: hexok reopens authz and ships a port with two real implementations, or an app needs a decision engine that cannot answer with a filter.
---

# 0068. `Access` is Lattice's own port, frozen at 1.0

Extends [0005](0005-access-and-tenancy-are-query-filters.md) and [0021](0021-access-attaches-at-composition.md).

## Decision

- `Access` stays as it is and is public at 1.0: `check({ actor, collection, action, data? })` returns `boolean | Where`, and `readable({ actor, collection, fields })` returns the maskable fields the actor may read.
- It is Lattice's port, not an adapter target for `@hexok/authz`. An app replaces the default adapter with `build({ access })`.
- An adapter for another decision engine, hexok's included if it is reopened, is written against this `Access`. Adding one is a minor.

## Why

The maintainer shelved `@hexok/authz` on 2026-12-04, with no shape and no date. Its three unmerged designs are not a roadmap. Waiting would hold 1.0 on a package nobody is building, and changing `Access` now would guess at its shape.

To fit, a future authz must give two things:

- **A `Where` answer for list reads**, not only yes or no (0005). A list cannot be checked row by row without leaking existence and breaking pagination.
- **A decision without loading the row.** `check` sees the actor, the collection, the action and, for create, the data. It never sees a stored document.

## Rejected

- **Wait for authz before 1.0.** Nothing is scheduled.
- **Add request fields for a future engine.** hexok asked for none, and an unused field is a public promise.
