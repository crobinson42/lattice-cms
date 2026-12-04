---
'@latticecms/core': minor
---

**Breaking:** `ReadUseCase` is no longer exported. An app's declarations now name the types it holds, so a larger app emits its `.d.ts` with no annotation.

- **Newly exported types.**
  - `Built`, `UseCases` and `Repos`: what `build()` returns, its `useCases`, and its `repos`.
  - `CollectionEvent<Write, Slug, Shape, Tenant>`: a collection's `created`, `updated` or `deleted` event class. `Collection.events` is typed with it, and its `created`, `updated` and `deleted` keys are now `readonly`.
  - `EventClassOf<Token, Schema>`: the class hexok's `Event()` returns. hexok does not name it.

  A declaration file now names these types instead of spelling out every collection. `app.contract` is `Contract<E, D>` itself once every ref resolves.
- **Measured** on an app of 17 collections with 85 events and one catalog, `skipLibCheck` off:
  - `app.d.ts` went from 1,246 KB to 101 KB. Its exports are the definition, the contract, the built app, its router, its use cases, its repos and one populating read.
  - the catalog's `.d.ts` went from 1,986 KB to 466 KB.

  `npm run declarations` in core runs this check in CI.
- **What replaces `ReadUseCase`.** A populating read in `useCases` keeps its type: `execute` is generic in the `populate` list. Its result is typed with `ExpandResult` from `@ts-pf/contract`.

To migrate, take a read's type from the use cases instead of naming `ReadUseCase`:

```ts
// before
import type { ReadUseCase } from '@latticecms/core';
type FindDeals = ReadUseCase<(typeof contract)['deals']['find'], FamilyContext<Actor>>;

// after
type FindDeals = CrmApp['useCases']['deals']['find'];
```

An app that annotated its contract, its built app or its catalog only to emit declarations can drop those annotations.
