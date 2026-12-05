---
status: accepted
strength: default
date: 2026-12-04
revisit: An app ships a bad stored document through `Repo.update` that a check could have caught without a read, or a store can check a merged document inside its write.
---

# 0061. Repo.update writes its patch as given

## Decision

- `Repo.update(id, patch, scope, { if? })` sends its typed patch to the store as given. It parses nothing, reads nothing and does not check the merged document. It removes a key set to `undefined`, drops the tenant field and stamps `updatedAt`.
- Unless it throws first, for a bad scope or `if`, it always sends its write, even when no row will match or the patch is empty. A direct `CollectionStore.update` with an empty patch writes nothing.
- Checking what an app's own server code writes is the app's job. The types refuse a key that is not a field, and a value of the wrong type.

## Why

A repo is trusted, like a hexok repository. Before 1.0, a check that throws where `update` now writes is a minor; after 1.0 it is a major ([0058](0058-after-1-0-lattice-follows-semver.md)), so this is settled now. StaffDuty, and the upload recipe's `confirm`, rely on the write being sent.

## Rejected

- **Check the merged document.** It needs a read before the write: that is load-then-check ([0005](0005-access-and-tenancy-are-query-filters.md)), it races another writer, and it puts a read that can fail in front of the write apps rely on.
- **Parse each patched field with its field schema.** The patch is `Partial<z.output<…>>`. A schema with a transform, a pipe or `.overwrite()` refuses or changes an output value, and a default would turn a removing `undefined` into a value. Moving the patch to `z.input` breaks every caller, and still cannot run object-level refines.
- **Refuse, at runtime, a key that is not a field.** The types already refuse it, so only a cast reaches it, and no app has hit one.
