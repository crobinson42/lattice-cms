---
status: accepted
strength: default
date: 2026-11-28
revisit: The driver can leave values out of its errors, or an app must handle a driver error by more than its name, code and labels.
---

# 0051. Store errors carry no values

## Decision

An error that a `CollectionStore` throws carries no stored or queried value, in its message, stack, `cause` or any other property. Only a `LatticeError` may, with what its `data` declares, such as a `CONFLICT`'s document id.

- `MongoStore` throws a `MongoStoreCallError` in place of any error that is not Lattice's or its own. Its fixed message has the command, the collection if there is one, and the driver's error name and code. `driverError`, `code` and `errorLabels` are properties. The class is not exported.
- Code 171 is the one code the message explains: `cannot index parallel arrays`. The text is fixed, and the conformance suite checks that every store says `parallel arrays`.
- It is a plain `Error`, not a member of a hexok catalog.
- Only a driver or BSON error gives its own name, and only a driver error its code, which must be a number. Another error's name and code can be a value, such as in one that a document's `toBSON` throws.
- It keeps the driver's error in a `#private` field, which only a function inside the package can read. When `work` throws the store's error, `transaction` gives the driver its own. The caller gets what `work` threw. An error made from the store's error, such as a proxy, is not retried. Nor is one from a second loaded copy of the package.
- `start()` throws the driver's error, because it handles no documents. `migrate()` does too, because `up` is the app's code on the raw database.

## Why

Core records a failure on spans, and it reaches the app's logs. A driver's error quotes values: a duplicate key, a query, or a stored string. A filter can hold a secret, such as a password hash in an update's guard. Sometimes the value is only in `errorResponse`.

The driver retries a transaction only for an error of its own class with its own label. A replacement would stop retries.

Replacing every error, and not a list of known ones, covers the kinds nobody listed. It does not stop app code that builds one of the kept errors to carry a value, such as a `toBSON` that throws a `MongoServerError` with the value as a label. The cost: a bug in `MongoStore` loses its message too.

`MemoryStore` breaks the rule in one known case: for a function, which cannot be cloned, the runtime's error quotes the function's source.

## Rejected

- **Cleaning in core or the logger.** Each place that prints an error would need it, and core cannot tell which messages quote a value.
- **The driver's error as `cause`.** Loggers and tracers print it.
- **A catalog error.** Lattice logs those as refusals: no error line, and no failed use-case span.
- **Removing values from the driver's message.** Its format is not a contract.
- **A subclass of `MongoError`.** It would pass the driver's checks, but it ties the public error to the driver's class.
