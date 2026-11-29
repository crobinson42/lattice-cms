---
'@latticecms/core': patch
---

Docs only. The upload recipe's cleanup rules now say to give each database its own bucket, a restored copy included: in a shared bucket, each one's job can delete the other's files. The job that deletes objects is now optional, and only for a versioned bucket, since it can delete files whose rows are lost or out of date. If rows are lost or wrong, or before a restore in place, or as a copy that may replace the database, stop everything that deletes, lifecycle rules included. These rules are not a full restore procedure. There is also a rule for erasing a file for good. The recipe also covers how to sign a file's size, why a conditional PUT is no substitute for the copy, the AWS SDK's checksum setting, images shown inline, and apps that accept any file type.

A handler that gets an outbox event's id needs a subscriber type with the second argument. If handlers share a dedupe store, its key needs the handler's token.
