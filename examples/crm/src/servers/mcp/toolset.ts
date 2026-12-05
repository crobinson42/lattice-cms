import type { CallContext } from '@latticecms/core';
import { all, createToolkit } from '@ts-pf/mcp';
import type { ActorInput } from '../../app/use-cases/context.js';
import { contract } from '../rpc/contract.js';

const tk = createToolkit(contract).$context<CallContext<ActorInput>>();

/**
 * The API's procedures as MCP tools, each named by its path. Every one
 * carries its summary and effect from the contract: Lattice writes them for
 * generated operations, and a method declares them on its use case.
 */
export const crmTools = tk.$toolset({
  tools: [all(tk)],
});

// A procedure the toolset leaves out fails this line, until this line
// excludes it.
tk.$coverage({ toolsets: [crmTools] });
