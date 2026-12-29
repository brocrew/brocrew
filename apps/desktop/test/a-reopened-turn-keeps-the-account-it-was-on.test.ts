import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ResumeOptions, SessionRef, StartOptions } from '@brobot2/runtime'
import { FakeRuntime, type FakeSessionHandle } from '@brobot2/runtime/testing'
import { openDatabase, type AppDatabase } from '../src/main/db/connection'
import { applyMigrations } from '../src/main/db/migrate'
import { createSessionStore, type SessionStore } from '../src/main/db/session-store'
import { RuntimeHost } from './helpers/test-host'
import { deferred, settle } from './helpers/test-timing'
import {
  fixtureProviderConfig,
  migrationsFolder,
  neutralHostDeps,
  RecordingSink,
} from './lib/host-fixture'

/** Login revisions and account names live only in memory; no sign-in file or program is used. */
class AccountCodex extends FakeRuntime {
  account: string | null = 'fictional-a'
  revision = 0
  readonly handles: FakeSessionHandle[] = []
  readonly sent: { account: string | null; text: string }[] = []
  readonly reopening = deferred()
  readonly mayReopen = deferred()
  afterLaunch?: () => void

  constructor() {
    super('codex')
  }

  private wire(handle: FakeSessionHandle, first: boolean): FakeSessionHandle {
    const account = this.account
    const revision = this.revision
    Object.assign(handle, {
      signInTag: () => (account === null ? null : `native-account:${account}`),
      checkSignIn: async () => this.revision !== revision,
      signInIsTheSameAccount: async () => account !== null && this.account === account,
    })
    const send = handle.send.bind(handle)
    handle.send = async (text, origin, accepted) => {
      this.sent.push({ account, text })
      if (!first) return send(text, origin, accepted)
      accepted?.()
      this.revision++
      // The first input was accepted and began answering before the login was refused.
      await handle.runTurnRefusedOnItsLogin('A partial fictional answer.')
    }
    this.handles.push(handle)
    return handle
  }

  override async start(options: StartOptions): Promise<FakeSessionHandle> {
    return this.wire(await super.start(options), true)
  }

  override async resume(ref: SessionRef, options: ResumeOptions): Promise<FakeSessionHandle> {
    this.reopening.resolve()
    await this.mayReopen.promise
    const handle = this.wire(await super.resume(ref, options), false)
    this.afterLaunch?.()
    return handle
  }
}

describe('an interrupted turn reopens on its account', () => {
  let root: string
  let db: AppDatabase
  let store: SessionStore
  let host: RuntimeHost
  let codex: AccountCodex
  const window = new RecordingSink()

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'brobot2-reopen-account-'))
    db = openDatabase(join(root, 'test.sqlite'))
    applyMigrations(db, migrationsFolder)
    store = createSessionStore(db)
    codex = new AccountCodex()
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    let next = 0
    host = new RuntimeHost({
      store,
      ...neutralHostDeps(() => root),
      createRuntime: () => codex,
      prepareProviderHome: () => join(root, 'empty-home'),
      providerHomePath: () => join(root, 'empty-home'),
      resolveCwd: () => join(root, 'work'),
      readProviderConfig: fixtureProviderConfig,
      newSessionId: () => `sess_${++next}`,
    })
  })

  afterEach(async () => {
    codex.mayReopen.resolve()
    await host.closeAll()
    db.close()
    rmSync(root, { recursive: true, force: true })
    vi.restoreAllMocks()
  })

  it.each([
    ['the same account throughout', 'fictional-a', undefined, true],
    ['another account at launch', 'fictional-b', undefined, false],
    ['an unnamed account at launch', null, undefined, false],
    ['a different account after launch', 'fictional-a', 'fictional-b', false],
  ] as const)('checks %s after a delayed start', async (_case, account, later, continues) => {
    const { sessionId } = await host.createSession(
      { provider: 'codex', connectionId: 'codex:sign-in', model: 'fake-codex-a' },
      window,
    )
    const words = 'Count the fictional seedlings.'
    await host.send(sessionId, words, window)
    await codex.reopening.promise
    // The old life has confirmed account A's new login; the new start has not read it yet.
    codex.account = account
    codex.revision++
    if (later !== undefined)
      codex.afterLaunch = () => {
        codex.account = later
        codex.revision++
      }
    codex.mayReopen.resolve()
    await vi.waitFor(() =>
      expect(
        store
          .events(sessionId)
          .flatMap(({ event }) => (event.type === 'work_recovery' ? [event.phase] : []))
          .slice(-2),
      ).toEqual(['pending', expect.not.stringMatching('pending')]),
    )
    await settle()
    expect(codex.handles).toHaveLength(2)
    expect(codex.sent).toHaveLength(continues ? 2 : 1)
    if (continues) {
      expect(codex.sent[1]?.account).toBe('fictional-a')
      expect(codex.sent[1]?.text).toMatch(/^Your turn was cut off at /)
      expect(codex.sent[1]?.text).not.toContain(words)
    }
    expect(codex.sent.filter((sent) => sent.text.includes(words))).toHaveLength(1)
    const turns = store.events(sessionId).filter(({ event }) => event.type === 'user_turn')
    expect(turns).toHaveLength(continues ? 2 : 1)
  })
})
