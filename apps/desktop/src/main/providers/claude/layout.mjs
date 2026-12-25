export const CLAUDE_INSTRUCTIONS_FILE = 'CLAUDE.md'
export { CLAUDE_INSTRUCTIONS_FILE as workspaceInstructionFile }
export const conversationDirectories = Object.freeze(['projects'])
export const pluginDirectories = Object.freeze([Object.freeze(['plugins'])])
export const signInFile = '.credentials.json'
/** Names by which its home is known under any other, and how many of them it takes. */
export const homeSigns = Object.freeze({
  names: ['projects', '.claude.json', '.credentials.json', 'shell-snapshots', 'file-history'],
  least: 2,
})
