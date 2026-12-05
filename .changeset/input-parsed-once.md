---
'@latticecms/core': minor
'@latticecms/store-mongo': minor
'@latticecms/cli': minor
---

**Breaking:** the family no longer checks a use case's input. A transport parses a client's input once (HTTP, the local client and MCP), and `execute` receives the parsed value. Server code that calls `execute` directly passes its declared type, which Lattice no longer parses or checks.

- **Fixed:** a method's input may now use transforms. Before, `z.string().transform(Number)` reached the family's guard as a number, and the guard refused it as `VALIDATION`.
- **Migration:**
  - Server code that hands `execute` data it has not checked, such as a queue message, parses it first.
  - A transport with `validation: { input: false }` now leaves input unchecked.
- **An override cannot tell a value a client sent from a default.** List each field no client may send in `serverFields`, and set it in the override through the generated create's third argument.

store-mongo and cli take the new core range and change nothing else.
