---
status: accepted
strength: default
date: 2026-12-04
revisit: An app needs a ref or many() between two tenant fields with its typing and population, or needs archived children to stop counting and cannot change its delete or its ref.
---

# 0062. `restrict` counts every row, inside one tenant field

Extends [0028](0028-relations-delete-in-a-store-transaction-as-system-work.md): `restrict` counts what the read filter hides. This replaces [0047](0047-tenant-of-is-a-map-by-tenant-field.md)'s `restrict` between two tenant fields, and its rejection of refusing every ref between them.

## Decision

- **`restrict` counts every referring row in the parent's tenant, whatever the read filter hides.** An archived child blocks its parent's delete with `REFERENCED`.
- **Any `onDelete` between two tenant fields throws at `build()`, `restrict` included,** for a `ref()` or a `many()` target. The app uses one field name, or stores the id without `ref()` or `many()` and handles `<parent>.deleted`.

## Why

An archived row can be restored, and would then refer to nothing. An app that wants the parent gone archives it too, in its own delete override, or makes the ref `nullify`.

`restrict` between two tenant fields ran the parent's clause on the child's field. For two kinds of id, it counted nothing and the ref dangled with no error; if the kinds shared a value, another tenant's row blocked the delete. It was right only for two names of one kind, and Lattice cannot tell that case from the others. So all three are refused. None of the crm, StaffDuty and DutyHire declares such a ref. One rule now covers every `onDelete`.

## Rejected

- **Not counting archived rows, or `restrict: { where }`.** Restorable rows would dangle. A filter is additive.
- **Counting across tenants.** Each ref needs an index without the tenant, another tenant's row blocks the delete, and `REFERENCED` reveals it.
- **Documenting it.** Silent dangling refs would become a 1.x promise.
- **An `onDelete: 'unchecked'` that keeps the `ref()`.** Nobody has asked for it, and it is additive.
