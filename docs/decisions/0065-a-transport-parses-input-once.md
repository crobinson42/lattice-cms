---
status: accepted
strength: default
date: 2026-12-04
revisit: hexok lets a guard hand execute a parsed value, and a transport can say it already parsed the input.
---

# 0065. A transport parses input once

Extends [0036](0036-an-override-can-call-the-generated-operation.md) and [0049](0049-server-fields-are-listed-and-numbered-by-the-store.md).

## Decision

- **A transport parses a client's input**, once, against the procedure's input schema. That covers HTTP, the local client and MCP. `execute` receives the parsed value, so defaults are filled, unknown keys are stripped and transforms have run.
- **No family guard parses input.** Server code that calls `execute` passes `execute`'s declared type, and Lattice passes that value on as is, refinements unchecked.
- **A generated operation's body parses its own input.** Its `execute` takes the schema's input, so a direct caller may leave a default out. A collection schema has no transforms, so the second parse after a transport changes nothing, except that an `.overwrite()` runs again.
- **Nobody tells "sent" from "defaulted".** A field no client may send is a server field (0049), and an override sets it.

## Why

hexok calls `execute` with the value it was given, so a guard can only check input, not replace it. The family's guard checked a value the transport had already parsed against the input schema. That refused a method input whose transform changes the type: `z.string().transform(Number)` arrived as a number and failed as "expected string". On a direct call, it checked the output type that `execute` declares against the input schema. DutyHire's create override could not tell a sent `status: 'draft'` from the default. With `status` as a server field, no client sends it.

## Rejected

- **Parse in the guard, and skip it for router calls.** Lattice cannot see whether a transport validated, and it would be a second path.
- **Ask hexok for a guard that replaces input.** On a router call it would parse a second time, and transforms would still break. `execute` would also need a parameter type for direct callers that differs from the type it receives.
