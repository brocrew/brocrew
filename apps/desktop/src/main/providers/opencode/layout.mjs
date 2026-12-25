export const workspaceInstructionFile = 'AGENTS.md'
/** OpenCode keeps its conversations in its data folder, under the profile's provider home. */
export const conversationDirectories = Object.freeze(['data'])
export const pluginDirectories = Object.freeze([])
/** Names by which its home is known under any other, and how many of them it takes. */
export const homeSigns = Object.freeze({
  names: ['data', 'config', 'state', 'cache'],
  least: 4,
})
