import type { ProviderConfigLayout } from '../provider-configuration'

const CLAUDE_MODEL_NOTE =
  "programmatic — tools, the prompt, this session's own tools and any external servers granted to it, as MCP servers and the permission rules kept in this home's settings.json (with its enabled hooks in a home this app made) and in the project's .claude/settings.local.json are passed as SDK query() options; the adapter pins settingSources: [] and strictMcpConfig: true, so other file settings here are ignored by design."

export const CLAUDE_CONFIG_LAYOUT: ProviderConfigLayout = {
  homeEnv: 'CLAUDE_CONFIG_DIR',
  model: CLAUDE_MODEL_NOTE,
  authNote:
    'auth: Claude Code’s own login (the Keychain on a Mac, its own file on Windows) — the token is injected per launch, never written here',
  files: [
    { name: '.claude.json', note: "the SDK's own state — not a file you edit to add tools" },
    {
      name: 'settings.json',
      note: "this identity's own settings — its permission rules, and its hooks in a home this app made, are read at every launch; nothing else is loaded; a rule chosen to outlive one conversation is kept in the project's .claude/settings.local.json, where the CLI keeps it",
    },
  ],
}
