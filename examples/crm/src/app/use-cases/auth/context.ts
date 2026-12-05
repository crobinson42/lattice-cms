import type { Logger } from '@hexok/logger';
import { type StandardSchemaV1, UseCase } from 'hexok';

/**
 * Context for calls made before anyone is known, such as login. It has no
 * actor: this is not a Lattice family, so Lattice's actor stays required.
 */
export type AuthCtx = { readonly logger: Logger };

/** Each auth use case declares the schema of its `execute` input. */
export type AuthSpec = { readonly input: StandardSchemaV1 };

/**
 * The family of auth use cases: no actor. No guard parses input, as in
 * Lattice's families (0065): the auth contract parses it once, and `execute`
 * takes the schema's output. hexok hands `execute` the value it was called
 * with, so a guard could only check it again. A caller with unchecked data
 * parses it with the schema first.
 */
export const AuthUseCase = UseCase.context<AuthCtx, AuthSpec>();
