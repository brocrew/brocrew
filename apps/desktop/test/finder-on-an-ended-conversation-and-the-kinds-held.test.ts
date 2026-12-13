import { neutralHostDeps, RecordingSink } from './lib/host-fixture'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { FakeRuntime } from '@brobot2/runtime/testing'
import { openDatabase, type AppDatabase } from '../src/main/db/connection'
import { applyMigrations } from '../src/main/db/migrate'
import { createSessionStore } from '../src/main/db/session-store'
import { readProviderConfig } from '../src/main/runtime/provider-config'
import { RuntimeHost } from './helpers/test-host'
import {
  DOCUMENT_FORMS,
  FORM_OF_EXTENSION,
  HELD_FORMS_WITH_EXTENSIONS_SAID,
} from '../src/shared/documents'

/**
 * 🔴 **736 · the same choices the CLI offers — the desktop half of the small items** (`733` F-4,
 * `733` F-5). The rulings' runtime halves — R94–R98 — are pinned where each adapter's own tests
 * live (`claude-runtime.test.ts`, `codex-runtime.test.ts`, `the-cli-decides-what-to-ask.test.ts`),
 * and measured on the loopback (`probe:tool-calls-as-the-cli`, `probe:codex-mcp-tool-approval`).
 *
 * ⛔ **No real home, no real credential**: every home here is a scratch dir, and the one `auth.json`
 * is a dummy.
 */

class NullSink extends RecordingSink {
  override readonly aPersonIsBehindIt = false
}

const migrations = join(dirname(fileURLToPath(import.meta.url)), '../src/main/db/migrations')

/* ------------------------------------------ §1 · `733` F-5 — Finder on an ENDED conversation */

describe('§1 · an ended conversation’s paths are revealed from its ledger row (`733` F-5)', () => {
  let userData: string
  let home: string
  let db: AppDatabase
  let host: RuntimeHost
  const revealed: string[] = []

  beforeEach(() => {
    userData = mkdtempSync(join(tmpdir(), 'brobot2-736-'))
    home = join(userData, 'provider-homes', 'codex')
    mkdirSync(home, { recursive: true })
    mkdirSync(join(userData, 'work'), { recursive: true })
    revealed.length = 0
    db = openDatabase(join(userData, 'brobot2.sqlite'))
    applyMigrations(db, migrations)
    let counter = 0
    host = new RuntimeHost({
      store: createSessionStore(db),
      ...neutralHostDeps(() => userData),
      createRuntime: (provider) => new FakeRuntime(provider),
      prepareProviderHome: () => home,
      providerHomePath: () => home,
      resolveCwd: (_sessionId, requested) => requested ?? join(userData, 'work'),
      newSessionId: () => `sess_${++counter}`,
      readProviderConfig,
      revealPath: (path) => revealed.push(path),
    })
  })

  afterEach(async () => {
    await host.closeAll()
    db.close()
    rmSync(userData, { recursive: true, force: true })
  })

  const anEndedConversation = async (): Promise<string> => {
    const sink = new NullSink()
    const created = await host.createSession(
      { provider: 'codex', cwd: join(userData, 'work') },
      sink,
    )
    await host.close(created.sessionId, sink)
    return created.sessionId
  }

  it('🔴 its folder, its home and a config file it lists are revealed — from the row, not a slot', async () => {
    // ⛔ On `main`: every press answered `no-path` — *"this session has no such path"* — once
    // closing had removed the slot, though the panel still drew each row (and its Open read them,
    // `733`).
    writeFileSync(join(home, 'auth.json'), '{ "note": "a dummy, in a scratch home" }\n')
    const id = await anEndedConversation()

    expect(host.revealPath(id, { of: 'cwd' })).toEqual({ ok: true, path: join(userData, 'work') })
    expect(host.revealPath(id, { of: 'home' })).toEqual({ ok: true, path: home })
    expect(host.revealPath(id, { of: 'config-file', name: 'auth.json' })).toEqual({
      ok: true,
      path: join(home, 'auth.json'),
    })
    expect(revealed).toEqual([join(userData, 'work'), home, join(home, 'auth.json')])
    // …and a file the row names that is not there is `gone`, as for a live one.
    expect(host.revealPath(id, { of: 'config-file', name: 'config.toml' })).toEqual({
      ok: false,
      reason: 'gone',
    })
  })

  it('⚑ THE CONTROLS — a provider-reported source still names nothing once ended, and an unknown id nothing at all', async () => {
    // ⚑ The provider's own instruction list lives on the live handle and is never recorded, so an
    // ended conversation's provider row has no path to reveal — said, not guessed.
    const id = await anEndedConversation()
    expect(host.revealPath(id, { of: 'instruction-source', index: 0 })).toEqual({
      ok: false,
      reason: 'no-path',
    })
    expect(host.revealPath('sess_nobody', { of: 'cwd' })).toEqual({ ok: false, reason: 'no-path' })
    expect(revealed).toEqual([])
  })
})

/* -------------------------------- §2 · `733` F-4 — the kinds of file a model is told the store holds */

describe('§2 · the long form is any kind of file this app holds, rendered from the list (`733` F-4)', () => {
  // ⚑ Not a control — a pin on the rendering itself, which exists only since `736`.
  it('⚑ the words are RENDERED from the store’s own list, so a kind added there is said here', () => {
    // Every extension the store takes is in the tool's words, and every form the store knows.
    for (const extension of Object.keys(FORM_OF_EXTENSION)) {
      expect(HELD_FORMS_WITH_EXTENSIONS_SAID, extension).toContain(extension)
    }
    expect(DOCUMENT_FORMS.length).toBe(5)
    expect(HELD_FORMS_WITH_EXTENSIONS_SAID).toBe(
      'a Markdown file (.md), a page (.html, .htm), an image (.png, .jpg, .jpeg, .gif, .webp, .svg), a PDF (.pdf) or any other file',
    )
  })
})
