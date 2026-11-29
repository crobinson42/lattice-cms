---
'@latticecms/core': patch
---

Docs only. In the upload recipe, the storage adapter's `copy` must send one request that nothing retries. The AWS SDK retries by default, and a late first attempt can change a copy after it was checked. Give `copy` its own client with `maxAttempts: 1`, and without `retryStrategy` or `followRegionRedirects`. If `copy` throws, do not use its key again. A brief storage error then fails `confirm`, and the client can call it again. An app that already uses the recipe should check its adapter. Only erasing a file for good names a version, with its own credentials: the cleanup jobs and `remove` never do. After a restore, keep the outbox relay, and handlers that delete files or rows, stopped until you deal with queued and failed events and a restored `_outbox`.
