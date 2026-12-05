---
status: accepted
strength: default
date: 2026-12-04
revisit: hexok gains a mark for an expected error, or an app needs one code of a catalog to be a refusal and the rest a failure.
---

# 0060. The app declares its refusals

## Decision

- A refusal is a `LatticeError`, a hexok `CodedError` `VALIDATION`, or a member of a catalog in `family({ refusals })`. It is logged at info, and its spans' status stays unset.
- Anything else is a failure: logged at error, with status ERROR and `error.type`. A member of an unlisted catalog is a failure, a library's included, such as `MongoStoreError`.
- `refusals` lists catalog classes. It is optional and empty by default.
- The procedure span records a failure the family logged, even when the app's map sends the client a declared code.
- `MongoStoreCallError` stays a plain `Error` ([0051](0051-store-errors-carry-no-values.md)). 0051's reason against a catalog, that Lattice logged catalogs as refusals, is gone. Its code is the driver's, which a catalog cannot list.

## Why

Any hexok catalog member was a refusal. A call to a `MongoStore` that was not started was logged at info as `refused`, and the router did not log it again. The app's mistake was hidden where an operator looks. hexok has no mark for an expected error and will not add one, and only the app knows which errors a caller acts on.

## Rejected

- **Any catalog is a refusal.** Every library's errors read as the caller's fault.
- **A mark on the catalog, in hexok.** hexok declined it, and a library would choose for the app.
- **Single codes.** No app needs part of a catalog. Codes can come in a minor.
- **`refusals` required.** Every app would write `[]`. The migration names the list.
- **Checking at `framework()` that mapped catalogs are listed.** The map is a function; its codes cannot be read.
- **The router keeps its own verdict.** One call would be refused on one span and failed on the other.
