import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { SUPPORTED_PROVIDERS } from '@brobot2/runtime'
import { readProviderConfig } from '../src/main/runtime/provider-config'

/**
 * Every character each provider's layout says, as one literal: `toMatch` on a fragment cannot see
 * a changed apostrophe, a lost space or a comma added before "and".
 */
const CLAUDE_LAYOUT = {
  homeEnv: 'CLAUDE_CONFIG_DIR',
  model:
    "programmatic — tools, the prompt, this session's own tools and any external servers granted to it, as MCP servers and the permission rules kept in this home's settings.json (with its enabled hooks in a home this app made) and in the project's .claude/settings.local.json are passed as SDK query() options; the adapter pins settingSources: [] and strictMcpConfig: true, so other file settings here are ignored by design.",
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

const CODEX_LAYOUT = {
  homeEnv: 'CODEX_HOME',
  model:
    "file-based — config.toml in this home is where Codex reads its own MCP servers and preferences, and where BroCrew switches this profile's memory on: features.memories, memories.dedicated_tools, memories.use_memories and memories.generate_memories are merged into the tables already there on every launch, and nothing else in the file is touched — and this session's own tools and the external MCP servers this identity was granted, and Codex's planning tool switched on are not in that file at all: they are declared on the wire when the conversation starts. The tools the app-server remembers, so a resumed conversation comes back with the same ones; the servers and the planning switch it does not, so BroCrew sends them again every time it reopens the conversation",
  authNote: null,
  files: [
    {
      name: 'auth.json',
      note: 'the credential this profile runs on — the workspace’s one Codex sign-in, or a key login',
    },
    {
      name: 'config.toml',
      note: 'MCP servers + preferences, and the memory keys above — Codex writes here too, so BroCrew merges and never rewrites it',
    },
    {
      name: 'brobot-kept-tool-approvals.json',
      note: 'MCP tools always allowed here — declared with their server at every launch, so Codex does not ask about them',
    },
    {
      name: 'rules/default.rules',
      note: 'Codex\'s own "don\'t ask again for commands that start with …" rules — Codex writes and reads them itself',
    },
  ],
}

/**
 * The info block exists to answer "where is this session's config?", so every line
 * of it has to be true. The first version guessed the file list and got it wrong in
 * both directions — it printed a `config.toml` that was not on disk and hid the
 * `.claude.json` that was. These tests pin the behaviour that replaced the guess:
 * the host looks, and reports what it finds.
 */
describe('readProviderConfig', () => {
  let home: string

  beforeEach(() => {
    home = mkdtempSync(join(tmpdir(), 'brobot2-config-'))
  })

  afterEach(() => {
    rmSync(home, { recursive: true, force: true })
  })

  it('reports a Codex home that has auth.json but no config.toml — the exact case that was wrong', () => {
    writeFileSync(join(home, 'auth.json'), '{}')

    const config = readProviderConfig('codex', home)
    const byName = Object.fromEntries(config.files.map((file) => [file.name, file]))

    expect(byName['auth.json']).toMatchObject({ exists: true, path: join(home, 'auth.json') })
    expect(byName['config.toml']).toMatchObject({ exists: false, path: join(home, 'config.toml') })
  })

  it('reports the .claude.json a Claude home actually has — it used to be hidden', () => {
    writeFileSync(join(home, '.claude.json'), '{}')

    const config = readProviderConfig('claude', home)
    const byName = Object.fromEntries(config.files.map((file) => [file.name, file]))

    expect(byName['.claude.json']).toMatchObject({ exists: true })
    expect(byName['settings.json']?.exists).toBe(false)
  })

  it('flips a file to present the moment it appears — the snapshot is re-readable', () => {
    expect(
      readProviderConfig('codex', home).files.find((f) => f.name === 'config.toml')?.exists,
    ).toBe(false)

    writeFileSync(join(home, 'config.toml'), 'model = "gpt-5"\n')

    expect(
      readProviderConfig('codex', home).files.find((f) => f.name === 'config.toml')?.exists,
    ).toBe(true)
  })

  it('states how each provider is configured at all', () => {
    // Codex reads a file; Claude is configured through SDK options and deliberately
    // ignores file settings. Saying so is the part that answers the real question.
    expect(readProviderConfig('codex', home).model).toMatch(/file-based/)
    expect(readProviderConfig('claude', home).model).toMatch(/programmatic/)
    expect(readProviderConfig('claude', home).model).toMatch(/settingSources/)
  })

  it('says where the credential is when it is not one of the files', () => {
    expect(readProviderConfig('claude', home).authNote).toMatch(/Keychain/)
    // Codex's credential IS one of the reported files, so there is nothing to add.
    expect(readProviderConfig('codex', home).authNote).toBeNull()
  })

  it('reads a home that does not exist as "nothing there" rather than throwing', () => {
    const missing = join(home, 'never-provisioned')
    const config = readProviderConfig('claude', missing)

    expect(config.files.every((file) => !file.exists)).toBe(true)
    expect(config.home).toBe(missing)
  })

  it('covers every supported provider, and never invents a path outside the home', () => {
    mkdirSync(join(home, 'sub'), { recursive: true })
    for (const provider of SUPPORTED_PROVIDERS) {
      const config = readProviderConfig(provider, home)
      expect(config.homeEnv).not.toBe('')
      expect(config.model).not.toBe('')
      expect(config.files.length).toBeGreaterThan(0)
      for (const file of config.files) {
        expect(file.path).toBe(join(home, file.name))
        expect(file.note).not.toBe('')
      }
    }
  })

  it.each([
    ['claude', CLAUDE_LAYOUT],
    ['codex', CODEX_LAYOUT],
  ] as const)(
    'says exactly this about %s, character for character, in this order',
    (provider, layout) => {
      expect(readProviderConfig(provider, home)).toStrictEqual({
        home,
        homeEnv: layout.homeEnv,
        model: layout.model,
        authNote: layout.authNote,
        files: layout.files.map(({ name, note }) => ({
          name,
          path: join(home, name),
          note,
          exists: false,
        })),
      })
    },
  )
})
