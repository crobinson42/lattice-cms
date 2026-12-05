---
status: accepted
strength: default
date: 2026-12-04
revisit: A planned feature needs a name this list does not hold, or an app needs a reserved name.
---

# 0067. Lattice reserves names for later generated code

Extends [0041](0041-repo-writes-take-a-condition-and-an-id.md), [0052](0052-versions-wait-for-a-product-that-needs-them.md) and [0058](0058-after-1-0-lattice-follows-semver.md). After 1.0, a generated name that is not reserved is a major; one that is reserved is a minor.

## Decision

| Reserved | Kind | For |
| --- | --- | --- |
| A name that starts with `_` | Field, tenant, link field | Later system fields, such as a version number or a soft delete |
| `if` | Field | A condition a client sends beside an update's or a delete's fields, which are flat |
| A leading `_` (already), a trailing `_versions` | Collection slug, `through` | Lattice's own collections, and 0052's `<slug>_versions` |
| `upsert` | Method, relation | A generated upsert operation |

Each is a compile error and a throw, except `through`, which throws. Core exports `reservedSlugSuffixes` beside `reservedFields` and `reservedNames`, so the CLI refuses the same slugs.

A collection's versions and drafts, and their operations, such as publishing a draft or restoring a version, live on `<slug>_versions`. So does undoing a soft delete, which restores the last version: a soft delete adds a `_` field and changes `delete`, and adds no operation to the parent.

## Why

A name Lattice generates later must not land on an app's field, method or collection. Prefixes and suffixes cover open sets of future names in one rule, and no app uses them. Bare words are kept only where a feature has a known name: the plan names an upsert, no app uses `upsert`, and keeping it costs nothing.

DutyHire has `publish` and `archive` methods and `status` and `publishedAt` fields. Draft operations on the parent, or bare system fields, would break it. On `<slug>_versions` they cannot.

`{ if }` on a repo or on a generated write from an override is an options argument, and an upsert on repos is a repo method. Neither reaches an app's names.

## Rejected

- **Reserve `publish`, `restore`, `status`, `version`.** DutyHire uses some of them, and each blocks a common name.
- **A long list of bare words.** It guesses at features no product has asked for.
