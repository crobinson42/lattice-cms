---
status: accepted
strength: default
date: 2026-11-29
revisit: A product needs versions or drafts.
supersedes: 0015
---

# 0052. Versions and drafts wait for a product that needs them, and live in a separate collection

## Decision

- Versions and drafts are not built, and no phase schedules them.
- If they are built, a versioned collection gets `<slug>_versions`, a real collection with its own access and tenancy. A draft is a version with status `draft`.
- Reconsider a `softDelete` option ([0023](0023-access-reaches-use-cases-through-the-call-context.md)) with them.

## Why

0015 had them built in Phase 4. That phase did what the first two products needed, and neither asked for versions.

0015's reasons for the design still hold. The main collection stays lean and its queries stay simple. History on the document grows without bound and risks MongoDB's 16 MB document limit.

## Rejected

- **Build them now.** With no product to test the design against, its API would be a guess.
- **History on the document.** It grows without bound, as above.
