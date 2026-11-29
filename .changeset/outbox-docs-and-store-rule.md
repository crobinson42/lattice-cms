---
'@latticecms/core': patch
---

Docs only. The `CollectionStore` docs say that an error a store throws carries no stored or queried value, so a store written by hand must not throw its driver's own errors. The outbox section says that payloads are stored as plain JSON, and to leave an event that carries a secret out of the outbox's catalog. Its migration steps now cover an app's own publishes, and say that `publish` can send the payload alone. They also say that the relay's `publish` gets an event's token, not its key in the catalog. If an app's topics are the keys and a token differs from its key, map it to the key, or first deploy subscribers that read both topics. Otherwise the subscribers miss those events.
