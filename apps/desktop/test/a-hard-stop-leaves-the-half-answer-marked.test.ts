import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { FakeProviderSessions, FakeRuntime, type FakeSessionHandle } from '@brobot2/runtime/testing'
import type { TranscriptEvent } from '../src/shared/conversation-events'
import { openDatabase } from '../src/main/db/connection'
import { turnsTheAppCutIn } from '../src/main/turns-the-app-cut-file'
import { createSessionStore, type SessionStore } from '../src/main/db/session-store'
import { applyEvent, createTranscript } from '../src/renderer/src/lib/transcript'
import { agentToolsFor } from '../src/main/runtime/agent-tools'
import { deferredRelease } from './helpers/test-timing'
import { RecordingSink } from './lib/host-fixture'
import { hostsOverAScratchDatabase } from './lib/hosts-over-a-scratch-database'

const HOUR = 60 * 60_000
let clock = 1_800_000_000_000
const scratch = hostsOverAScratchDatabase('fictional-hard-stop-', {
  synthetic: true,
  idsAcrossHosts: true,
  now: () => clock++,
})

const held: (() => void)[] = []
afterEach(() => held.splice(0).forEach((release) => release()))

/** What a reader of the conversation is shown about how its turns ended. */
const shownEndings = (store: SessionStore, id: string): string[] => {
  const state = createTranscript()
  for (const { event } of store.events(id)) applyEvent(state, event as TranscriptEvent)
  return state.items
    .filter((item) => item.kind === 'notice' && item.text.startsWith('turn '))
    .map((item) => (item.kind === 'notice' ? item.text : ''))
}

const turnRows = (store: SessionStore, id: string) =>
  store
    .events(id)
    .map(({ event }) => event)
    .filter((event) => event.type === 'turn')

/**
 * A conversation whose answer is under way when the app stops hard. The rest of the answer is held
 * back, so the ledger holds the words so far and no ending; `finish` lets the turn end first. At the
 * next start, the copy of the database taken then is all that a stopped app leaves.
 */
async function stoppedHard(
  provider: 'claude' | 'codex',
  finish: boolean,
  quiet = false,
  givenWork = false,
) {
  const window = new RecordingSink('fictional-window')
  const sessions = new FakeProviderSessions()
  const ending = deferredRelease()
  held.push(ending.release)
  const runtime = (): FakeRuntime => {
    const one = new FakeRuntime(provider, { sessions })
    const hold = (handle: FakeSessionHandle): FakeSessionHandle => {
      // Quiet: the turn is open and the provider says nothing at all.
      if (quiet) handle.holdNextTurn()
      const theirs = handle.events.bind(handle)
      // Otherwise the words so far are in the ledger and the rest of the answer is held back.
      handle.events = () =>
        (async function* heldAtItsEnd() {
          for await (const event of theirs()) {
            if (event.type === 'assistant_message') await ending.promise
            yield event
          }
        })()
      return handle
    }
    const start = one.start.bind(one)
    one.start = async (options) => hold(await start(options))
    const resume = one.resume.bind(one)
    one.resume = async (ref, options) => hold(await resume(ref, options))
    return one
  }
  const host = scratch.host({
    createRuntime: runtime,
    turnsTheAppCut: turnsTheAppCutIn(scratch.db),
  })
  const cwd = scratch.folder('fictional-root-')
  const open = async (profileId: string) =>
    (await host.createSession({ provider, profileId, approvalMode: 'auto', cwd }, window)).sessionId
  let sessionId: string
  if (givenWork) {
    // The answer under way is a worker's, answering the brief it was given.
    const giver = await open('fictional-giver')
    sessionId = await open('fictional-worker')
    const give = agentToolsFor(host, giver).tools.find((one) => one.name === 'give_work')!
    await give.call({
      profile: 'fictional-worker',
      to: sessionId,
      title: 'Plants',
      brief: 'Water the fictional plants.',
      definition_of_done: 'They are wet.',
    } as never)
  } else {
    sessionId = await open('fictional-writer')
    await host.send(sessionId, 'Write a fictional note about plants.', window)
  }
  await vi.waitFor(() =>
    expect(
      scratch.store
        .events(sessionId)
        .some(({ event }) => event.type === (quiet ? 'user_turn' : 'assistant_delta')),
    ).toBe(true),
  )
  if (finish) {
    ending.release()
    await vi.waitFor(() => expect(turnRows(scratch.store, sessionId)).toHaveLength(1))
  }
  return {
    host,
    window,
    sessionId,
    ending,
    /** The next start: a new host over the copy, `later` ms after the stop. */
    async nextStart(later = 0, onAServer = false) {
      clock += later
      const copyPath = join(scratch.dir, 'after-the-stop.sqlite')
      await scratch.db.backup(copyPath)
      const copy = scratch.alsoClose(openDatabase(copyPath))
      const store = createSessionStore(copy, () => clock++)
      // What the stopped app had recorded of where this conversation runs.
      if (onAServer)
        store.append(
          sessionId,
          store.nextOrdinal(sessionId),
          {
            type: 'launched',
            onServer: { connectionId: 'fictional-server', serverSessionKey: 'k1' },
          },
          clock++,
        )
      const next = scratch.host({
        store,
        createRuntime: runtime,
        turnsTheAppCut: turnsTheAppCutIn(copy),
      })
      await next.listConversations()
      return { next, store }
    },
  }
}

describe.each(['claude', 'codex'] as const)(
  'a hard stop in the middle of an answer, %s',
  (provider) => {
    it('leaves the same mark as closing the window: one "turn interrupted", the app’s word', async () => {
      const stopped = await stoppedHard(provider, false)
      const { store } = await stopped.nextStart(2 * HOUR)
      stopped.ending.release()
      expect(turnRows(store, stopped.sessionId)).toEqual([
        { type: 'turn', state: 'interrupted', wordOf: 'this-app' },
      ])
      expect(shownEndings(store, stopped.sessionId)).toEqual([
        'turn interrupted — this app’s word, not the provider’s',
      ])
    })

    it('leaves what a close leaves, not a second mark beside it', async () => {
      const closed = await stoppedHard(provider, false, true)
      // The window is closed in order: the app ends the turn itself and says so.
      await closed.host.close(closed.sessionId, closed.window)
      expect(turnRows(scratch.store, closed.sessionId)).toEqual([
        { type: 'turn', state: 'interrupted', wordOf: 'this-app' },
      ])
      // A start after that finds no turn open to mark again.
      const { store } = await closed.nextStart()
      expect(turnRows(store, closed.sessionId)).toHaveLength(1)
    })

    it('leaves what the launch says of the work it held as it was: the app restarted', async () => {
      const stopped = await stoppedHard(provider, false, false, true)
      const { store } = await stopped.nextStart(2 * HOUR)
      stopped.ending.release()
      const types = store.events(stopped.sessionId).map(({ event }) => event.type)
      // The launch settles the work first; the mark follows, so the work still says why it stopped.
      expect(types.filter((type) => type === 'turn')).toHaveLength(1)
      expect(types.indexOf('work_restarted')).toBeGreaterThan(-1)
      expect(types.indexOf('turn')).toBeGreaterThan(types.indexOf('work_restarted'))
      expect(store.piecesOwnedBy(stopped.sessionId)).toMatchObject([
        { state: 'stalled', stalledBecause: 'app_restarted' },
      ])
    })

    it('marks nothing when the answer had ended before the stop', async () => {
      const stopped = await stoppedHard(provider, true)
      const { store } = await stopped.nextStart()
      expect(turnRows(store, stopped.sessionId)).toMatchObject([{ state: 'completed' }])
      expect(shownEndings(store, stopped.sessionId)).toEqual(['turn completed'])
    })

    it('marks a turn cut days ago as well: the first start after a long gap is the one that settles it', async () => {
      const stopped = await stoppedHard(provider, false)
      const { store } = await stopped.nextStart(3 * 24 * HOUR)
      stopped.ending.release()
      expect(turnRows(store, stopped.sessionId)).toEqual([
        { type: 'turn', state: 'interrupted', wordOf: 'this-app' },
      ])
    })

    it('stands at the cut-off answer, with whatever is written after the start below it', async () => {
      const stopped = await stoppedHard(provider, false)
      const { next, store } = await stopped.nextStart(2 * HOUR)
      stopped.ending.release()
      const window = new RecordingSink('fictional-window')
      await next.send(stopped.sessionId, 'A fictional follow-up.', window)
      const types = (): string[] => store.events(stopped.sessionId).map(({ event }) => event.type)
      await vi.waitFor(() => expect(types()).toContain('assistant_message'))
      const half = types().lastIndexOf('assistant_delta', types().indexOf('turn'))
      expect(types().indexOf('turn')).toBeGreaterThan(half)
      expect(types().indexOf('turn')).toBeLessThan(types().lastIndexOf('user_turn'))
    })

    it('marks nothing on a conversation a server runs: its agent may have gone on', async () => {
      const stopped = await stoppedHard(provider, false)
      const { store } = await stopped.nextStart(0, true)
      stopped.ending.release()
      expect(
        turnRows(store, stopped.sessionId).filter((row) => row.state === 'interrupted'),
      ).toEqual([])
    })

    it('keeps the way the turn was read as cut: ended "unknown" by the app, not by the provider', async () => {
      const stopped = await stoppedHard(provider, false)
      const { store } = await stopped.nextStart(2 * HOUR)
      stopped.ending.release()
      expect(store.turns(stopped.sessionId).map((turn) => turn.endReason)).toEqual(['unknown'])
    })
  },
)

describe('writing the mark of a cut turn', () => {
  const crashedMidTurn = (id: string): { turn: string } => {
    const { store } = scratch
    store.create({
      id,
      provider: 'claude',
      cwd: '/work',
      approvalMode: 'ask',
      profileId: 'default',
    })
    store.append(
      id,
      0,
      {
        type: 'session',
        state: 'started',
        ref: { provider: 'claude', sessionId: `p_${id}`, cwd: '/work', rotation: 0 },
      },
      1_700_000_000_000,
    )
    store.append(id, 1, { type: 'user_turn', text: 'a fictional question' }, 1_700_000_000_001)
    store.append(id, 2, { type: 'status', state: 'working' }, 1_700_000_000_002)
    store.append(id, 3, { type: 'assistant_delta', text: 'Half an' }, 1_700_000_000_003)
    store.settleOrphanRuns(1_700_000_100_000, new Set())
    return { turn: store.turns(id)[0]!.id }
  }

  it('writes it once, and a second ask writes nothing', () => {
    const { turn } = crashedMidTurn('sess_cut')
    expect(scratch.store.markTheCutTurn('sess_cut', turn, 1_700_000_100_001)).toMatchObject({
      sessionId: 'sess_cut',
      event: { type: 'turn', state: 'interrupted', wordOf: 'this-app' },
    })
    expect(scratch.store.markTheCutTurn('sess_cut', turn, 1_700_000_100_002)).toBeNull()
    expect(turnRows(scratch.store, 'sess_cut')).toEqual([
      { type: 'turn', state: 'interrupted', wordOf: 'this-app' },
    ])
    // The turn is still read as cut: ended unknown, by the app.
    expect(scratch.store.turns('sess_cut').map((one) => one.endReason)).toEqual(['unknown'])
  })

  it('writes nothing for a turn a newer turn follows', () => {
    const { turn } = crashedMidTurn('sess_cut')
    scratch.store.append(
      'sess_cut',
      scratch.store.nextOrdinal('sess_cut'),
      { type: 'user_turn', text: 'and then another' },
      1_700_000_100_001,
    )
    expect(scratch.store.markTheCutTurn('sess_cut', turn, 1_700_000_100_002)).toBeNull()
    expect(turnRows(scratch.store, 'sess_cut')).toEqual([])
  })

  it('writes nothing for a turn that ended with a word of its own', () => {
    scratch.store.create({
      id: 'sess_done',
      provider: 'claude',
      cwd: '/work',
      approvalMode: 'ask',
      profileId: 'default',
    })
    scratch.store.append('sess_done', 0, { type: 'user_turn', text: 'a fictional question' }, 1)
    scratch.store.append('sess_done', 1, { type: 'turn', state: 'completed' }, 2)
    const [turn] = scratch.store.turns('sess_done')
    expect(scratch.store.markTheCutTurn('sess_done', turn!.id, 3)).toBeNull()
    expect(turnRows(scratch.store, 'sess_done')).toMatchObject([{ state: 'completed' }])
  })
})
