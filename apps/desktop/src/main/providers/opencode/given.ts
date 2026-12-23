import { opencodeToolName } from '@brobot2/runtime/opencode'
import { sizesAdded, type GivenDeferral } from '../../../shared/what-this-agent-was-given'
import { mcpNamesOfEach, type GivenPolicy } from '../given-policy'
import { conventionFileIn, repositoryConventionChain } from '../repository-instructions'
import { workspaceInstructionFile } from './layout.mjs'

const EVERY_REQUEST: GivenDeferral = {
  kind: 'in-every-request',
  says: 'OpenCode hands the model every one of these, in full, in every request.',
}

export const given: GivenPolicy = {
  nativeFiles: (cwd) =>
    repositoryConventionChain(cwd).flatMap(
      (dir) => conventionFileIn(dir, [workspaceInstructionFile]) ?? [],
    ),
  toolNames: (server, names, published, externalServers) => {
    const declarations = names.map((name) => opencodeToolName(server, name))
    return {
      declarations,
      namesOnlyText: declarations.join('\n'),
      ...mcpNamesOfEach(server, published, externalServers),
    }
  },
  toolWasSent: (name, disabled) => !disabled.includes(name),
  repositoryOrigin:
    'This folder’s own file, written by whoever works in it — a person or an agent; this app can’t tell which. OpenCode reads it itself.',
  deferral: () => EVERY_REQUEST,
  externalDeferral: () => EVERY_REQUEST,
  otherServers: (_published, _server, granted) =>
    granted.length === 0
      ? { size: sizesAdded([]), why: null }
      : {
          size: null,
          why: 'OpenCode hands other servers’ tools over in full, and this app keeps none of their descriptions, so it can’t count them.',
        },
  namespaceText: () => null,
  planningKey: 'mode',
}
