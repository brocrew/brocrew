import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi, type MockInstance } from 'vitest'
import { FakeProviderSessions } from '@brobot2/runtime/testing'
import type { FakeSessionHandle } from '@brobot2/runtime/testing'
import type { Provider } from '@brobot2/shared'
import { type AppDatabase } from '../src/main/db/connection'
import { createSessionStore, type SessionStore } from '../src/main/db/session-store'
import { RuntimeHost } from './helpers/test-host'
import { agentToolsFor } from '../src/main/runtime/agent-tools'
import { resolveSessionCwd } from '../src/main/runtime/scratch-cwd'
import { TASK_IS_OPEN } from '../src/shared/work-report-contracts'
import { ProviderDouble, anOpenGate, type ResumeGate } from './lib/provider-double'
import {
  waitFor,
  fixtureFolder,
  fixtureDatabase,
  RecordingSink,
  syntheticProviderHome,
  neutralHostDeps,
  fixtureProviderConfig,
} from './lib/host-fixture'
import { peopleOpener } from './helpers/person-opens-session'
import { closeAndRemove } from './helpers/scratch-host'
import { deferred } from './helpers/test-timing'

/**
 * Card 1514's live log, 20 Dec 22:48:33Z: a child asked its parent a question while the parent's
 * last provider had not confirmed it stopped, so the start the question asked for was refused. The
 * question is kept for the parent's next start; this file shows what starts the parent once that
 * provider does stop, with nothing else asking for it.
 */

const DRAIN_MS = 40

let userData: string
let root: string
let db: AppDatabase
let store: SessionStore
let host: RuntimeHost
let hosts: RuntimeHost[]
let handles: FakeSessionHandle[]
let gate: ResumeGate
let window: RecordingSink
let warn: MockInstance<typeof console.warn>
let counter: number
let clock: number
const tick = (): number => clock++

beforeEach(() => {
  userData = fixtureFolder('brobot2-1514-ask-')
  root = fixtureFolder('brobot2-1514-ask-root-')
  db = fixtureDatabase(userData)
  clock = 15_140_000
  store = createSessionStore(db, tick)
  counter = 0
  hosts = []
  handles = []
  gate = anOpenGate()
  const issued = new FakeProviderSessions()
  host = new RuntimeHost({
    store,
    ...neutralHostDeps(() => userData),
    createRuntime: (provider: Provider) => new ProviderDouble(provider, handles, issued, gate),
    prepareProviderHome: syntheticProviderHome(() => userData),
    providerHomePath: (provider: Provider) => join(userData, 'provider-homes', provider),
    resolveCwd: (sessionId, requested) => resolveSessionCwd(userData, sessionId, requested),
    newSessionId: () => `sess_${++counter}`,
    now: tick,
    readProviderConfig: fixtureProviderConfig,
    closeDrainTimeoutMs: DRAIN_MS,
  })
  hosts.push(host)
  window = new RecordingSink('webContents:1')
  warn = vi.spyOn(console, 'warn')
})

afterEach(async () => {
  warn.mockRestore()
  await closeAndRemove(hosts, db, userData, root)
})

const { personOpens, bringIdentityIntoBeing } = peopleOpener(() => ({ host, root, window }), 'auto')

const turnsAsking = (sessionId: string, words: string): number =>
  store
    .events(sessionId)
    .filter(({ event }) => event.type === 'user_turn' && event.text.includes(words)).length

it('a question refused a start while its parent was still stopping starts the parent once that provider stops', async () => {
  await bringIdentityIntoBeing('worker')
  const stopping = deferred()
  gate.closeOfTheNextStart = stopping.promise
  const pm = await personOpens('pm')
  const given = (await agentToolsFor(host, pm)
    .tools.find((one) => one.name === 'give_work')!
    .call({
      to: 'new',
      conversation_title: 'migrate the schema',
      definition_of_done: 'The schema is migrated.',
      profile: 'worker',
      title: 'migrate the schema',
      brief: 'migrate the schema',
    })) as { structured: { outcome: string; agent: string } }
  expect(given.structured.outcome).toBe('ok')
  const worker = given.structured.agent
  const piece = store
    .piecesOwnedBy(worker)
    .find((one) => one.giver === pm && TASK_IS_OPEN[one.state])
  if (piece === undefined) throw new Error('the give opened no piece')

  // The parent's provider never confirms its stop within the drain: the app lets the session go,
  // and its launch stays held until the provider really stops.
  await host.close(pm, window)
  const resumesBefore = gate.entered

  const asked = await agentToolsFor(host, worker)
    .tools.find((one) => one.name === 'ask_question')!
    .call({ who_answers: 'the-parent', piece: piece.label, question: 'which schema version?' })
  expect(JSON.stringify(asked.structured)).not.toContain('"refused"')
  expect(
    warn.mock.calls.some(([line]) => String(line).includes('has not confirmed it stopped')),
    'the start the question asked for was refused, as in the live log',
  ).toBe(true)
  expect(turnsAsking(pm, 'which schema version?')).toBe(0)
  expect(gate.entered).toBe(resumesBefore)

  // The provider confirms its stop, and nothing else asks for the parent.
  stopping.resolve()
  await waitFor(
    () => turnsAsking(pm, 'which schema version?') === 1,
    'the kept question to start the parent once its provider stopped',
  )
  expect(gate.entered).toBe(resumesBefore + 1)
})
