---
'@latticecms/core': patch
---

Docs only. The `CollectionStore` port says that calls on a transaction's store may be made together, the first ones too. Core already makes some calls together. A store whose database cannot run them together runs them one at a time, as `MongoStore` now does. The README also says not to change a call's arguments until it settles.

The upload recipe has a new rule: `copy` throws if its result has no ETag. S3 can answer 200 with an error in the body, and the AWS SDK can miss it.
