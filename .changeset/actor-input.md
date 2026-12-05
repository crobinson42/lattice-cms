---
'@latticecms/core': minor
'@latticecms/store-mongo': minor
'@latticecms/cli': minor
---

**Breaking:** a caller's context takes the actor schema's input. Use cases still see its output.

`build().app`'s router context, `createLocalClient`'s context, `build().context()` and an MCP toolkit's `$context` are now typed `CallContext<ActorInput>`, where `ActorInput` is `z.input<typeof actorSchema>`. Lattice parses the actor once per call. So a transform runs once, and the caller can leave out a field with a default. `FamilyContext<Actor>`, `actorId`, `tenantOf`, access functions and use cases keep the parsed output.

`Family` gains a third type parameter, `Family<Actor, TenantFields, ActorInput>`. `Framework` gains a fifth, and `Built` a fifth. Each defaults to `Actor`.

A context whose actor does not parse has no actor. Reading `ctx.actor` throws `UNAUTHORIZED`, and the family's first guard still refuses the call and logs it once.

To migrate: an actor schema with no transform and no default has the same input and output, so the app compiles unchanged. Both known apps' actor schemas are of that kind. With a transform or a default:

```ts
export type ActorInput = z.input<typeof actorSchema>;
// the edge, the MCP toolkit, an uploads handler
const tk = createToolkit(contract).$context<CallContext<ActorInput>>();
```

Pass the actor as the edge has it, not pre-parsed.

store-mongo and cli take the new core range and change nothing else.
