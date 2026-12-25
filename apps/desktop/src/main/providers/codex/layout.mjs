export const CODEX_INSTRUCTIONS_FILE = 'AGENTS.md'
/** Read before `AGENTS.md` in the same folder; an existing override shadows it even when empty. */
export const CODEX_OVERRIDE_FILE = 'AGENTS.override.md'
export { CODEX_INSTRUCTIONS_FILE as workspaceInstructionFile }
export const conversationDirectories = Object.freeze(['sessions', 'archived_sessions'])
export const pluginDirectories = Object.freeze([Object.freeze(['cache', 'remote_plugin_catalog'])])
export const signInFile = 'auth.json'
/** Names by which its home is known under any other, and how many of them it takes. */
export const homeSigns = Object.freeze({
  names: ['sessions', 'auth.json', 'installation_id', 'models_cache.json', 'history.jsonl'],
  least: 2,
})
