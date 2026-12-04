---
'@latticecms/core': minor
---

**Breaking:** core's `@ts-pf/*` peers require `^1.2.0`, the release that exports `ExpandResult` and `ExpandedOutput`. To migrate, raise every `@ts-pf/*` package in the app to 1.2.0 together.
