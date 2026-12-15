import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { WebContents } from 'electron'
import { FakeProviderSessions, type FakeSessionHandle } from '@brobot2/runtime/testing'
import type { Provider } from '@brobot2/shared'
import { type AppDatabase, openDatabase } from '../src/main/db/connection'
import { applyMigrations } from '../src/main/db/migrate'
import { createSessionStore } from '../src/main/db/session-store'
import { RuntimeHost } from './helpers/test-host'
import { bringBackTheWindow } from '../src/main/window-comes-back'
import { installSessionRelease } from '../src/main/window-navigation'
import { SESSION_RELEASE_EVENTS } from './lib/session-release-events'
import { HandleKeepingRuntime } from './helpers/handle-keeping-runtime'
import { neutralHostDeps, RecordingSink, waitFor } from './lib/host-fixture'

/**
 * 27 Nov: a helper crash across the Mac ended every BroCrew window's page while the main process
 * and its agents ran on. A Dock click or a second launch found a window and did nothing, so only a
 * full Quit brought it back, and the Quit stopped the running turns.
 */
describe("the person's ordinary open brings back a window whose page ended", () => {
  const aWindow = (crashed: boolean) => {
    const reloads: string[] = []
    return {
      reloads,
      webContents: { isCrashed: () => crashed, reload: () => void reloads.push('reload') },
    }
  }

  it('loads the page again in a window whose page process ended', () => {
    const opened: string[] = []
    const window = aWindow(true)
    bringBackTheWindow(window, () => void opened.push('new window'))
    expect(window.reloads).toEqual(['reload'])
    expect(opened).toEqual([])
  })

  it('leaves a live page alone, and opens a window when there is none', () => {
    const opened: string[] = []
    const window = aWindow(false)
    bringBackTheWindow(window, () => void opened.push('new window'))
    bringBackTheWindow(undefined, () => void opened.push('new window'))
    expect(window.reloads).toEqual([])
    expect(opened).toEqual(['new window'])
  })

  it("lets a crashed page and a closed Mac window go, and ends what a navigation or another platform's close started", () => {
    for (const [platform, onClose] of [
      ['darwin', 'lets go'],
      ['win32', 'ends'],
      ['linux', 'ends'],
    ] as const) {
      const handlers = new Map<string, () => void>()
      const contents = {
        on: (event: string, handler: () => void) => void handlers.set(event, handler),
      } as unknown as WebContents
      const calls: string[] = []
      installSessionRelease(
        contents,
        () => void calls.push('ends'),
        () => void calls.push('lets go'),
        platform,
      )
      for (const event of SESSION_RELEASE_EVENTS) handlers.get(event)!()
      expect(SESSION_RELEASE_EVENTS).toEqual(['did-navigate', 'render-process-gone', 'destroyed'])
      expect(calls, platform).toEqual(['ends', 'lets go', onClose])
    }
  })
})

const migrationsFolder = join(dirname(fileURLToPath(import.meta.url)), '../src/main/db/migrations')

describe("a running turn outlives its window's page", () => {
  let userData: string
  let db: AppDatabase
  let host: RuntimeHost
  let handles: FakeSessionHandle[]

  beforeEach(() => {
    userData = mkdtempSync(join(tmpdir(), 'brobot2-lost-window-'))
    handles = []
    db = openDatabase(join(userData, 'brobot2.sqlite'))
    applyMigrations(db, migrationsFolder)
    const issued = new FakeProviderSessions()
    let counter = 0
    host = new RuntimeHost({
      store: createSessionStore(db),
      ...neutralHostDeps(() => userData),
      createRuntime: (provider: Provider) => new HandleKeepingRuntime(provider, handles, issued),
      prepareProviderHome: (provider) => join(userData, 'provider-homes', provider),
      providerHomePath: (provider) => join(userData, 'provider-homes', provider),
      resolveCwd: (profileId, requested) => requested ?? join(userData, 'scratch', profileId),
      newSessionId: () => `sess_${++counter}`,
      readProviderConfig: (_provider, home) => ({
        home,
        homeEnv: 'CLAUDE_CONFIG_DIR',
        model: 'm',
        authNote: null,
        files: [],
      }),
    })
  })

  afterEach(async () => {
    await host.closeAll()
    db.close()
    rmSync(userData, { recursive: true, force: true })
  })

  const aRunningTurnStartedBy = async (page: RecordingSink) => {
    const { sessionId } = await host.createSession({ provider: 'claude' }, page)
    const handle = handles.at(-1)!
    handle.holdNextTurn()
    await host.send(sessionId, 'a long fictional turn', page)
    await waitFor(() => handle.status() === 'working', 'the running turn')
    return { sessionId, handle }
  }

  it('keeps a turn its window started running after the page crashes, for the page to take back', async () => {
    const page = new RecordingSink('webContents:1')
    const { sessionId, handle } = await aRunningTurnStartedBy(page)

    await host.closeSessionsForOwner(page.ownerId, 'it-comes-back')

    expect(host.sessionIds).toEqual([sessionId])
    expect(handle.status()).toBe('working')
    // The reload keeps its WebContents, so the page that comes back has the same owner id.
    const reloaded = new RecordingSink('webContents:1')
    host.claimSession(sessionId, reloaded)
    expect(handle.status()).toBe('working')
    expect(host.sessionIds).toEqual([sessionId])
  })

  it('keeps a turn running after its window closes on a Mac, for the next window to take back', async () => {
    const page = new RecordingSink('webContents:1')
    const { sessionId, handle } = await aRunningTurnStartedBy(page)

    await host.closeSessionsForOwner(page.ownerId, 'it-comes-back')

    expect(host.sessionIds).toEqual([sessionId])
    expect(handle.status()).toBe('working')
    // A Dock click opens a new window, with its own owner id, and opening the conversation claims it.
    const next = new RecordingSink('webContents:2')
    host.claimSession(sessionId, next)
    expect(handle.status()).toBe('working')
    expect(host.sessionIds).toEqual([sessionId])
  })

  it('still ends a conversation a closed Mac window let go of when the person quits', async () => {
    const page = new RecordingSink('webContents:1')
    const { sessionId } = await aRunningTurnStartedBy(page)
    await host.closeSessionsForOwner(page.ownerId, 'it-comes-back')
    expect(host.sessionIds).toEqual([sessionId])

    await host.closeAll()

    expect(host.sessionIds).toEqual([])
  })

  it('still ends what the window started when the window itself goes', async () => {
    const page = new RecordingSink('webContents:1')
    await aRunningTurnStartedBy(page)

    await host.closeSessionsForOwner(page.ownerId)

    expect(host.sessionIds).toEqual([])
  })
})
