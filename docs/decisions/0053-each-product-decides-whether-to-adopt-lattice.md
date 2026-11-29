---
status: accepted
strength: default
date: 2026-11-29
revisit: A product needs its existing repositories wrapped as a `CollectionStore`.
supersedes: 0016
---

# 0053. Each product decides whether to adopt Lattice, and Lattice plans no retrofit work

## Decision

- A product's maintainer decides whether and when it adopts Lattice, and when it upgrades.
- Lattice plans no retrofit work. It ships nothing that wraps a product's existing repositories as a `CollectionStore`.

## Why

0016 said that only new internal tools adopt Lattice, and that StaffDuty keeps its current code. Since then, StaffDuty and DutyHire have adopted Lattice from npm, and what they needed became Phase 4.

0016's reason against retrofit work still holds: it means wrapping existing repositories before the API has settled.

## Rejected

- **Keep 0016.** It says that StaffDuty does not use Lattice, which is no longer true.
- **Plan the other products' adoption here.** That is for each product's maintainer.
