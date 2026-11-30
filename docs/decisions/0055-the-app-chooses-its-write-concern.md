---
status: accepted
strength: default
date: 2026-11-29
revisit: An app loses a write it relied on because it did not set a write concern, or MongoDB's default becomes majority on every replica set.
---

# 0055. The app chooses its write concern

Extends [0025](0025-mongo-store-owns-its-client.md), which gave `MongoStore` its `client` option.

## Decision

`MongoStore` sets no write concern for ordinary writes or an app's transactions. They use the one in `url` or `client`, or the server's default.

The outbox relay and `migrate()` still ask for a majority where they need one, whatever the client sets.

The README says when an app needs `majority`, and how to set it.

## Why

MongoDB's default is `w: 1` on some replica sets with an arbiter, such as two data members and an arbiter. There, a failover can undo a write that succeeded. That matters most when the app then does something it cannot undo, such as deleting a file.

Waiting for a majority costs availability. With two data members and an arbiter, writes wait while one data member is down. Only the app knows which risk it can take, and `client` already sets it.

## Rejected

- **`majority` by default.** It would override an administrator's default. It would also make writes wait on replica sets where they do not wait now.
- **A `writeConcern` option on `MongoStore`.** `client` already has it.
- **A write concern for each call.** It puts a MongoDB setting in the `CollectionStore` port.
