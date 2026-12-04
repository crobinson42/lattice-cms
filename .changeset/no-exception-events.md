---
'@latticecms/core': patch
---

A failed procedure or use case span no longer records an exception event. The event carried the error's message and stack, which can quote a value, such as a driver error's duplicate key or an app error that interpolates input, and any OpenTelemetry exporter shipped it. The span keeps status ERROR, `error.type` and `lattice.outcome: 'failed'`, as store-mongo's spans already do. The log line still carries the error.
