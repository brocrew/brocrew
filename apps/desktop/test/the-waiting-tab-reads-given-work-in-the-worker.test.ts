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
import { waitFor } from './helpers/test-timing'

/**
 * Card 1344: the window's waiting tab took each running conversation's open given work, and the
 * questions raised in it, from the main thread's store, though the worker answer it is composed
 * from already carries both. A cold giver froze main (0.7 s on 0.2.84). Both are now read from
 * that answer, and the tab says the same.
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
    ...numberedFixtureHostPaths(
      () => userData,
      () => clock++,
    ),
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
  const helpers: string[] = []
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
    helpers.push(given.agent as string)
  }
  // Each helper ends its first turn without a reply and is closed, so the state holds still while
  // the two answers are made.
  await waitFor(
    () => store.piecesGivenBy(ada).filter((piece) => piece.state === 'stalled').length === 2,
    'both pieces to stall',
  )
  for (const helper of helpers) await host.close(helper, window)

  // Each answer is composed afresh, not taken from the one kept at the listing's version.
  type Kept = { workspaceAnswers: { listingAnswersKept: Map<string, unknown> } }
  const kept = (host as unknown as Kept).workspaceAnswers.listingAnswersKept
  const composed = () => {
    kept.clear()
    const reads = [vi.spyOn(store, 'piecesGivenBy'), vi.spyOn(store, 'questionsRaisedIn')]
    try {
      const { conversations } = host.whatEachConversationIsWaitingOn()
      return { conversations, readsOnMain: reads.map((read) => read.mock.calls.length) }
    } finally {
      for (const read of reads) read.mockRestore()
    }
  }
  const forTheWindow = await host.readForWindow(composed)
  const onMain = composed()

  // Open given work and raised questions, each read on main only when no window read is open.
  expect(forTheWindow.readsOnMain).toEqual([0, 0])
  expect(onMain.readsOnMain.every((count) => count > 0)).toBe(true)
  expect(forTheWindow.conversations).toEqual(onMain.conversations)
  const adas = forTheWindow.conversations.find((one) => one.conversation === ada)
  // The stopped-work line is drawn from the worker answer's label and stall time.
  expect(adas?.stoppedWork?.map((one) => one.label)).toContain('W2.1')
})
