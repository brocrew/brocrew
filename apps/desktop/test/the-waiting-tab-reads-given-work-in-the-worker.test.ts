import { snapshotWindowReads } from './helpers/snapshot-window-reads'
import { rmSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { FakeProviderSessions } from '@brobot2/runtime/testing'
import type { AgentToolset } from '@brobot2/runtime'
import { ToolWatchingResumeRuntime } from './lib/provider-double'
import type { Provider } from '@brobot2/shared'
import { type AppDatabase } from '../src/main/db/connection'
import { createSessionStore, type SessionStore } from '../src/main/db/session-store'
import { RuntimeHost } from './helpers/test-host'
import { DEFAULT_PROFILE_ID } from '../src/shared/runtime-ipc'
import {
  fixtureFolder,
  fixtureDatabase,
  numberedFixtureHostPaths,
  RecordingSink,
} from './lib/host-fixture'
import { callOn } from './helpers/call-tool'

/**
 * Card 1344: the window's waiting tab took each running conversation's open given work from the
 * main thread's store, though the worker answer it is composed from already carries it. A cold
 * giver froze main (0.7 s on 0.2.84). It is now read from that answer, and says the same.
 */
let userData: string
let root: string
let db: AppDatabase
let store: SessionStore
let host: RuntimeHost
let order: AgentToolset[]
let clock: number
const window = new RecordingSink('webContents:1')

beforeEach(() => {
  userData = fixtureFolder('brobot2-waiting-tab-')
  root = fixtureFolder('brobot2-waiting-tab-root-')
  db = fixtureDatabase(userData)
  clock = 9_000_000
  store = createSessionStore(db, () => clock++)
  order = []
  const issued = new FakeProviderSessions()
  host = new RuntimeHost({
    store,
    ...snapshotWindowReads(join(userData, 'brobot2.sqlite'), db),
    ...numberedFixtureHostPaths(() => userData, () => clock++),
    createRuntime: (provider: Provider) => new ToolWatchingResumeRuntime(provider, order, issued),
  })
})

afterEach(async () => {
  vi.restoreAllMocks()
  await host.closeAll()
  db.close()
  for (const dir of [userData, root]) rmSync(dir, { recursive: true, force: true })
})

it("the window's waiting tab reads open given work from the worker, and says what main says", async () => {
  const reviewer = await host.createSession(
    { provider: 'claude', profileId: 'reviewer', approvalMode: 'auto', cwd: root },
    window,
  )
  await host.close(reviewer.sessionId, window)
  const { sessionId: ada } = await host.createSession(
    { provider: 'claude', profileId: DEFAULT_PROFILE_ID, approvalMode: 'auto', cwd: root },
    window,
  )
  const tools = order.at(-1)!
  for (const title of ['The schema', 'The review']) {
    const given = await callOn(tools, 'give_work', {
      to: 'new',
      conversation_title: title,
      definition_of_done: 'The requested result and its checks are recorded.',
      profile: 'reviewer',
      title,
      brief: `Fictional ${title.toLowerCase()}`,
    })
    expect(given.outcome, JSON.stringify(given)).toBe('ok')
  }

  // Each answer is composed afresh, not taken from the one kept at the listing's version.
  type Kept = { workspaceAnswers: { listingAnswersKept: Map<string, unknown> } }
  const kept = (host as unknown as Kept).workspaceAnswers.listingAnswersKept
  const givenReads = vi.spyOn(store, 'piecesGivenBy')
  kept.clear()
  const forTheWindow = await host.readForWindow(() => host.whatEachConversationIsWaitingOn())
  expect(givenReads).not.toHaveBeenCalled()

  kept.clear()
  const onMain = host.whatEachConversationIsWaitingOn().conversations
  expect(givenReads).toHaveBeenCalled()
  expect(forTheWindow.conversations).toEqual(onMain)
  const adas = forTheWindow.conversations.find((one) => one.conversation === ada)
  expect(adas?.waitingOnTheWorkOf).toHaveLength(2)
})
