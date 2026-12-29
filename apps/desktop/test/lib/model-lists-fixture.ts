import { createModelLists as holdModelLists } from '../../src/renderer/src/lib/model-lists'

/** Where a test spells the built-in connections as the host does by default: provider:method. */
const spelled = (provider: string, connectionId: string): boolean =>
  connectionId === `${provider}:sign-in` || connectionId === `${provider}:api-key`

/** The window's model lists over a made-up bridge, with the built-in connections spelled by default. */
export function createModelLists(bridge: Parameters<typeof holdModelLists>[0]) {
  return holdModelLists(
    bridge,
    spelled,
    undefined,
    (provider, connectionId) => connectionId === `${provider}:sign-in`,
  )
}
