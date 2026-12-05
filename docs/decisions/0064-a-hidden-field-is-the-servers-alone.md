---
status: accepted
strength: default
date: 2026-12-04
revisit: An app needs a field that no client reads but clients write, or the JSON Schema entry of a hidden field gets in a client's way.
---

# 0064. A hidden field is the server's alone

Extends [0031](0031-masked-fields-are-withheld-at-the-client-boundary.md) and [0049](0049-server-fields-are-listed-and-numbered-by-the-store.md).

## Decision

- **`collection({ hidden })` lists fields no client reads or writes.** Each is a server field. Client types leave it out: `ClientDoc`, `CreateInput`, and the `where`, `sort` and countBy `field` that `queryOutput` types. Repos, `useCases`, events and access `Where`s read it.
- **A maskable field stays in client types, optional.** Its rule can depend on the actor, and types cannot.
- **Runtime `clientOutput` keeps a hidden field as an optional, marked `never`**, so the mask removes it wherever an output declares it. Its JSON Schema says `x-lattice-hidden`, and the admin skips it.
- **In an app with a maskable or hidden field, the mask cuts each output object to its declared keys.** Union and intersection branches merge their keys and marks. A record keeps the keys its value schema allows. A loose object, or a schema kind the walk does not know, throws at `build()`.

## Why

DutyHire marks about eight fields `read: () => false`. The server refused each one, but client types offered them in `where` and `sort`. A rule's return type cannot say "never", so the marker is a list, like `maskable` and `serverFields`. Only projectors and methods write those fields, so a hidden field is a server field. 0049's split is now whole: a client reads and writes a field, reads it only, reads it per rule, or neither.

The mask found a field only where an output declared it. A method with output `clientOutput.pick({ name: true })` that returned a whole document sent every hidden and maskable field. Cutting to declared keys closes that hole, for 0031 too.

## Rejected

- **Dropping maskable fields from client types.** A permitted reader could not filter by one.
- **`read: false` in `.collection(C, { fields })`.** The contract's types would carry every rule.
- **An object-level marker or a registry entry.** Zod refuses `.pick()` on an object with a check, and `.pick()` and `.extend()` drop a registry entry.
- **ts-pf output validation.** Each transport sets it, so Lattice cannot turn it on.
