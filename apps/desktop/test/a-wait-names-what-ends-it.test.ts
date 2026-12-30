import { givePagesToWorker, giveToConversation, openGiverAndGivePages } from './lib/give-fixture'
import { HandleKeepingRuntime as ProviderDouble } from './helpers/handle-keeping-runtime'
import { waitFor } from './lib/f093-host'
import type { PieceRow } from '../src/shared/task-contracts'
import type { TranscriptEvent } from '../src/shared/conversation-events'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { FakeProviderSessions, type FakeSessionHandle } from '@brobot2/runtime/testing'
import type { AgentToolset } from '@brobot2/runtime'
import type { Provider } from '@brobot2/shared'
import type { SessionStore } from '../src/main/db/session-store'
import { readLocalTimeFrom, type LocalZone } from '../src/shared/local-time'
import { RuntimeHost } from '../src/main/runtime/runtime-host'
import { agentToolsFor, type ToolName } from '../src/main/runtime/agent-tools'
import { resourcesRoot } from '../src/main/resources/resources'
import { RecordingSink, numberedLaunches } from './lib/host-fixture'
import { settle } from './helpers/test-timing'
import { hostsOverAScratchDatabase } from './lib/hosts-over-a-scratch-database'
import { callOn as call } from './helpers/call-tool'

/**
 * A wait names what will end it.
 *
 * A helper (Ada) marks a piece as waiting on purpose with `update_work`'s `on`: another piece or a
 * question it asked an agent, a question it asked a person, a time, or a background task in its
 * own conversation. Each is checked before anything is written, and the line keeps it. A wait that
 * names nothing — `waiting: true`, as before — is refused, and so is a wait on the person that
 * names a question only asked in chat. A mark from before a wait named its target is told to its
 * holder and giver as a wait that needs classifying, and never listed for the person.
 *
 * A real `RuntimeHost` over a real SQLite ledger, real migrations and the real tools; the only
 * double is the provider.
 */

/** The provider double: it keeps the handles it gives out, so a test can report background work. */

describe('a wait names what will end it', () => {
  const scratch = hostsOverAScratchDatabase('brobot2-wait-on-', { now: () => tick() })
  let userData: string
  let root: string
  let store: SessionStore
  let host: RuntimeHost
  let handles: FakeSessionHandle[]
  let clock: number
  let window: RecordingSink
  let buildHost: () => RuntimeHost
  const tick = (): number => clock++

  beforeEach(() => {
    ;({ dir: userData, store } = scratch)
    root = scratch.folder('brobot2-wait-on-root-')
    clock = 1_800_000_000_000
    handles = []
    const issued = new FakeProviderSessions()
    buildHost = () =>
      scratch.host({
        resourcesRoot: () => resourcesRoot(userData),
        createRuntime: (provider: Provider) => new ProviderDouble(provider, handles, issued),
        prepareProviderHome: (provider: Provider, profileId?: string) => {
          const home = join(userData, 'provider-homes', profileId ?? 'default', provider)
          mkdirSync(home, { recursive: true })
          return home
        },
        ...numberedLaunches(() => userData, tick),
        startGapMs: 1,
        statesMoved: () => undefined,
      })
    host = buildHost()
    window = new RecordingSink('webContents:1')
  })

  const ok = async (
    toolset: AgentToolset,
    name: ToolName,
    args: Record<string, unknown>,
  ): Promise<Record<string, unknown>> => {
    const answer = await call(toolset, name, args)
    expect(answer, JSON.stringify(answer)).toMatchObject({ outcome: 'ok' })
    return answer
  }
  const pieceOf = (owner: string, piece: string): PieceRow | undefined =>
    store.piecesOwnedBy(owner).find((one) => one.piece === piece)
  const statusRows = (owner: string): TranscriptEvent[] =>
    store
      .events(owner)
      .map((entry) => entry.event)
      .filter((event) => event.type === 'work_status_set')
  const anHourAhead = (): string => new Date(clock + 3_600_000).toISOString()

  /** BroBot gives a piece to its worker, minted Ada the first time; the brief's turn ends with it open. */
  const aPieceGiven = async (
    brobot: string,
    title: string,
    to: string,
  ): Promise<{ ada: string; piece: string; label: string }> => {
    const tools = agentToolsFor(host, brobot)
    const given = await givePagesToWorker(ok, tools, title, to)
    const ada = given.agent as string
    const piece = given.piece as string
    await waitFor(() => pieceOf(ada, piece)?.state === 'stalled', `the brief of ${title} to end`)
    await settle()
    return { ada, piece, label: given.label as string }
  }
  const aHelperWithAPiece = () => openGiverAndGivePages({ host, root, window }, settle, aPieceGiven)
  /** Ada asks about W1.1, of her giver or of a person; the question's id. */
  const asks = async (ada: string, whoAnswers: 'the-parent' | 'a-person'): Promise<string> => {
    const asked = await ok(agentToolsFor(host, ada), 'ask_question', {
      piece: 'W1.1',
      question: 'which pages first?',
      who_answers: whoAnswers,
    })
    await settle()
    return asked.question as string
  }
  const waitsOn = async (
    ada: string,
    on: Record<string, unknown>,
  ): Promise<Record<string, unknown>> =>
    call(agentToolsFor(host, ada), 'update_work', { piece: 'W1.1', status: 'waiting', on })

  describe('a wait on each kind is kept on the line', () => {
    it('another agent’s piece, by its label', async () => {
      const { ada, piece } = await aHelperWithAPiece()
      await ok(agentToolsFor(host, ada), 'create_agent', { profile_slug: 'writer' })
      const other = await ok(agentToolsFor(host, ada), 'give_work', {
        definition_of_done: 'The requested result and its checks are recorded.',
        profile: 'writer',
        to: 'new',
        conversation_title: 'Write the copy',
        title: 'Write the copy',
        brief: 'write the copy',
      })
      await settle()
      expect(await waitsOn(ada, { agent: other.label })).toMatchObject({ outcome: 'ok' })
      expect(pieceOf(ada, piece)).toMatchObject({
        state: 'waiting-on-purpose',
        statusLine: { waiting: true, on: { kind: 'agent', piece: other.piece, label: 'W1.1.1' } },
      })
    })

    it('a question it asked its giver, and a question it asked a person', async () => {
      const { ada, piece } = await aHelperWithAPiece()
      const ofItsGiver = await asks(ada, 'the-parent')
      expect(await waitsOn(ada, { agent: ofItsGiver })).toMatchObject({ outcome: 'ok' })
      expect(pieceOf(ada, piece)?.statusLine?.on).toEqual({ kind: 'agent', request: ofItsGiver })
      const ofAPerson = await asks(ada, 'a-person')
      expect(await waitsOn(ada, { person: ofAPerson })).toMatchObject({ outcome: 'ok' })
      expect(pieceOf(ada, piece)?.statusLine?.on).toEqual({ kind: 'person', request: ofAPerson })
      // ⚑ The person's question is in their queue: the wait and its queue item are one request.
      expect(host.questionsForAPerson().rows.map((row) => row.request.requestId)).toContain(
        ofAPerson,
      )
    })

    it('its giver may mark it waiting on a question its holder asked a person', async () => {
      const { brobot, ada, piece } = await aHelperWithAPiece()
      const ofAPerson = await asks(ada, 'a-person')
      expect(
        await call(agentToolsFor(host, brobot), 'update_work', {
          piece: 'W1.1',
          status: 'Ada asked which pages come first',
          on: { person: ofAPerson },
        }),
      ).toMatchObject({ outcome: 'ok' })
      expect(pieceOf(ada, piece)?.statusLine).toMatchObject({
        by: brobot,
        on: { kind: 'person', request: ofAPerson },
      })
    })

    it('a time ahead', async () => {
      const { ada, piece } = await aHelperWithAPiece()
      const at = anHourAhead()
      expect(await waitsOn(ada, { time: at })).toMatchObject({ outcome: 'ok' })
      expect(pieceOf(ada, piece)?.statusLine?.on).toEqual({ kind: 'time', at: Date.parse(at) })
    })

    it('a background task running in its conversation', async () => {
      const { ada, piece } = await aHelperWithAPiece()
      const handle = handles.at(-1)
      if (handle === undefined) throw new Error('no provider session was started')
      handle.simulateBackgroundWork({ running: [{ id: 'task_build', kind: 'local_bash' }] })
      await settle()
      expect(await waitsOn(ada, { event: 'task_build' })).toMatchObject({ outcome: 'ok' })
      expect(pieceOf(ada, piece)?.statusLine?.on).toEqual({
        kind: 'event',
        background: 'task_build',
      })
    })

    it('and the listed row carries what it waits on', async () => {
      const { ada } = await aHelperWithAPiece()
      const at = anHourAhead()
      await waitsOn(ada, { time: at })
      const row = [...host.resumableSessions(), ...host.unresumableSessions()].find(
        (one) => one.sessionId === ada,
      )
      expect(row?.waitingOnPurpose).toEqual({
        label: 'W1.1',
        status: 'waiting',
        on: { kind: 'time', at: Date.parse(at) },
      })
    })
  })

  describe('a wait that names nothing that will end it is refused, and nothing is written', () => {
    const refusedFor = async (
      args: Record<string, unknown>,
      said: string,
      setUp?: (ada: string, brobot: string) => Promise<Record<string, unknown>>,
    ): Promise<void> => {
      const { brobot, ada } = await aHelperWithAPiece()
      const extra = setUp === undefined ? {} : await setUp(ada, brobot)
      const before = statusRows(ada).length
      const answer = await call(agentToolsFor(host, ada), 'update_work', {
        piece: 'W1.1',
        status: 'waiting',
        ...args,
        ...extra,
      })
      expect(answer.outcome, JSON.stringify(answer)).toBe('refused')
      expect(JSON.stringify(answer.detail)).toContain(said)
      expect(statusRows(ada)).toHaveLength(before)
    }

    it('waiting alone, as before', () =>
      refusedFor(
        { waiting: true },
        'waiting is replaced by on, which names what ends the wait. Send one of: on: {person: ',
      ))

    it('two things at once', () =>
      refusedFor(
        { on: { time: anHourAhead(), agent: 'W1.1' } },
        'on must name exactly one of agent, person, time, event',
      ))

    it('a question asked only in chat: the person has no request', () =>
      refusedFor(
        { on: { person: 'which pages first?' } },
        'a question in your reply is not a request, so ask with ask_question(who_answers: a-person), or ask them to do something with request_action, first',
      ))

    it('a question to its giver named as the person’s', () =>
      refusedFor(
        {},
        'on.person names a question that waits on an agent: name it as on.agent',
        async (ada) => ({
          on: { person: await asks(ada, 'the-parent') },
        }),
      ))

    it('a question to a person named as an agent’s', () =>
      refusedFor(
        {},
        'on.agent names a question that waits on a person: name it as on.person',
        async (ada) => ({
          on: { agent: await asks(ada, 'a-person') },
        }),
      ))

    it('the piece itself', () =>
      refusedFor({ on: { agent: 'W1.1' } }, 'a piece cannot wait on itself'))

    it.each(['holder', 'giver'])(
      'accepts a distinct task the same holder holds, by its %s',
      async (who) => {
        const { brobot, ada, piece } = await aHelperWithAPiece()
        const other = await aPieceGiven(brobot, 'Write the copy', 'W1.1')
        await ok(agentToolsFor(host, who === 'holder' ? ada : brobot), 'update_work', {
          piece: 'W1.1',
          status: 'waiting on the copy',
          on: { agent: other.label },
        })
        expect(pieceOf(ada, piece)?.statusLine?.on).toEqual({
          kind: 'agent',
          piece: other.piece,
          label: other.label,
        })
      },
    )

    it('a piece that has ended', () =>
      refusedFor({}, 'which has ended: name an open piece', async (_ada, brobot) => {
        const other = await aPieceGiven(brobot, 'Write the copy', 'W1.1')
        await ok(agentToolsFor(host, brobot), 'update_work', { piece: other.label, close: true })
        await settle()
        return { on: { agent: other.label } }
      }))

    it('a piece that has ended, naming the open work its holder gave out', () =>
      refusedFor({}, 'name an open piece (W1.1.1), a question', async (ada, brobot) => {
        const other = await aPieceGiven(brobot, 'Write the copy', 'W1.1')
        await ok(agentToolsFor(host, brobot), 'update_work', { piece: other.label, close: true })
        const hers = agentToolsFor(host, ada)
        await ok(hers, 'create_agent', { profile_slug: 'checker' })
        await ok(hers, 'give_work', giveToConversation('new', 'checker', 'Check', 'check it'))
        await settle()
        return { on: { agent: other.label } }
      }))

    it('a time already past', () =>
      refusedFor({ on: { time: new Date(clock - 60_000).toISOString() } }, 'on.time is not ahead'))

    it('a job or task that is not running in its conversation', () =>
      refusedFor(
        { on: { event: 'task_nobody_started' } },
        'on.event names no scheduled job or background task',
      ))
  })

  it('records a backstop more than 30 days ahead', async () => {
    const { ada, piece } = await aHelperWithAPiece()
    const at = clock + 31 * 24 * 3_600_000
    expect(await waitsOn(ada, { time: new Date(at).toISOString() })).toMatchObject({
      outcome: 'ok',
    })
    expect(pieceOf(ada, piece)?.statusLine?.on).toEqual({ kind: 'time', at })
  })

  describe('a time is read on the computer’s clock', () => {
    // Never this process's own zone data, wherever the test runs: an hour behind it in January, an
    // hour ahead of it in April, and back in November.
    const processOffset = (at: number): number => -new Date(at).getTimezoneOffset() * 60_000
    const january = processOffset(Date.UTC(2027, 0, 20)) - 3_600_000
    const april = processOffset(Date.UTC(2027, 3, 20)) + 3_600_000
    const forward = Date.UTC(2027, 3, 1)
    const back = Date.UTC(2027, 10, 10)
    const zone: LocalZone = {
      before: january,
      changes: [
        { at: forward, offset: april },
        { at: back, offset: january },
      ],
      rule: null,
    }
    beforeEach(() => readLocalTimeFrom(() => zone))
    afterEach(() => readLocalTimeFrom(() => null))

    it.each([
      ['2027-01-20T09:00:00', Date.UTC(2027, 0, 20, 9) - january],
      ['2027-01-20T09:00', Date.UTC(2027, 0, 20, 9) - january],
      ['2027-01-20T09:00:00.250', Date.UTC(2027, 0, 20, 9, 0, 0, 250) - january],
      ['2027-04-20T09:00:00', Date.UTC(2027, 3, 20, 9) - april],
    ])('when it says no offset: %s', async (time, at) => {
      expect(Date.parse(time)).not.toBe(at)
      const { ada, piece } = await aHelperWithAPiece()
      expect(await waitsOn(ada, { time })).toMatchObject({ outcome: 'ok' })
      expect(pieceOf(ada, piece)?.statusLine?.on).toEqual({ kind: 'time', at })
    })

    it('at the change where the clock skips it, and the first time where it comes twice', async () => {
      const { ada, piece } = await aHelperWithAPiece()
      const half = 1_800_000
      for (const [wall, at] of [
        [forward + january + half, forward],
        [back + january + half, back + january + half - april],
      ] as const) {
        const time = new Date(wall).toISOString().slice(0, 19)
        expect(await waitsOn(ada, { time })).toMatchObject({ outcome: 'ok' })
        expect(pieceOf(ada, piece)?.statusLine?.on).toEqual({ kind: 'time', at })
      }
    })

    it.each(['2027-01-20T09:00:00Z', '2027-01-20T09:00:00+02:00', '2027-01-20T09:00:00-0330'])(
      'and stays as it is with one: %s',
      async (time) => {
        const { ada, piece } = await aHelperWithAPiece()
        expect(await waitsOn(ada, { time })).toMatchObject({ outcome: 'ok' })
        expect(pieceOf(ada, piece)?.statusLine?.on).toEqual({ kind: 'time', at: Date.parse(time) })
      },
    )
  })

  it('a named task elsewhere in the workspace can end the wait', async () => {
    const { ada } = await aHelperWithAPiece()
    // Another person's conversation, of another profile, gives work to an agent of a third: none of
    // it is Ada's or her giver's to name.
    const { sessionId: stranger } = await host.createSession(
      { provider: 'claude', profileId: 'stranger', approvalMode: 'auto', cwd: root },
      window,
    )
    await settle()
    await ok(agentToolsFor(host, stranger), 'create_agent', { profile_slug: 'outsider' })
    const theirs = await ok(agentToolsFor(host, stranger), 'give_work', {
      definition_of_done: 'The requested result and its checks are recorded.',
      profile: 'outsider',
      to: 'new',
      conversation_title: 'Their work',
      title: 'Their work',
      brief: 'their work',
    })
    const theirLabel = theirs.label as string
    const said = async (agent: string): Promise<unknown> => (await waitsOn(ada, { agent })).detail
    const nothing = await said('W99.9')
    expect(JSON.stringify(nothing)).toContain(
      'on.agent names no open piece and no question you asked',
    )
    expect(await waitsOn(ada, { agent: theirLabel })).toMatchObject({ outcome: 'ok' })
    await ok(agentToolsFor(host, stranger), 'update_work', { piece: theirLabel, close: true })
    await settle()
    expect(JSON.stringify(await said(theirLabel))).toContain('which has ended')
  })

  describe('a mark from before a wait named its target goes to its holder and giver, not the person', () => {
    beforeEach(() => {
      // Build historical rows before any reconciliation receipts exist; the next life reads them.
      ;(host as unknown as { workReconciler: { close(): void } }).workReconciler.close()
    })
    /**
     * A mark as the app wrote it before `on`: `waiting: true` and nothing it waits on. ⚑ Written
     * while Ada runs nothing, so no running life of hers numbers a row the same.
     */
    const anOldMark = async (ada: string, piece: string, by: string): Promise<number> => {
      await host.closeAll()
      await settle()
      const markedAt = clock++
      store.append(
        ada,
        store.nextOrdinal(ada),
        { type: 'work_status_set', piece, line: 'until the designs land', by, waiting: true },
        markedAt,
      )
      host = buildHost()
      await waitFor(
        () =>
          store
            .reconciliationReceipts(ada, piece)
            .some((one) => one.step === 'holder' && one.outcome === 'delivered') &&
          store.theOpenTurn(ada) === null,
        'the historical wait reminder to end',
      )
      clock += 60 * 60_000
      await (
        host as unknown as { workReconciler: { run(holders: Set<string>): Promise<void> } }
      ).workReconciler.run(new Set([ada]))
      await waitFor(
        () => store.reconciliationReceipts(ada, piece).some((one) => one.step === 'person'),
        'the historical wait ladder',
      )
      return markedAt
    }

    it('as a wait that needs classifying: its holder and giver are told, and no row is listed', async () => {
      const { brobot, ada, piece } = await aHelperWithAPiece()
      const markedAt = await anOldMark(ada, piece, brobot)
      expect(pieceOf(ada, piece)?.state).toBe('waiting-on-purpose')
      expect(host.workIncidentsForAPerson().rows).toEqual([])
      expect(store.reconciliationReceipts(ada, piece)).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ step: 'holder', kind: 'wait-needs-classification' }),
          expect.objectContaining({ step: 'giver', kind: 'wait-needs-classification' }),
        ]),
      )
      expect(markedAt).toBeGreaterThan(0)
      // A line that says what the piece waits on leaves nothing to be told.
      expect(await waitsOn(ada, { time: anHourAhead() })).toMatchObject({ outcome: 'ok' })
      await settle()
      expect(store.reconciliationReceipts(ada, piece).at(-1)).toMatchObject({ step: 'resolved' })
      expect(host.workIncidentsForAPerson().rows).toEqual([])
    })

    it('and nothing is listed once the piece has ended either', async () => {
      const { brobot, ada, piece } = await aHelperWithAPiece()
      await anOldMark(ada, piece, brobot)
      expect(host.workIncidentsForAPerson().rows).toEqual([])
      await ok(agentToolsFor(host, brobot), 'update_work', { piece: 'W1.1', close: true })
      await settle()
      expect(host.workIncidentsForAPerson().rows).toEqual([])
    })

    it('and a wait that names its target is no incident', async () => {
      const { ada } = await aHelperWithAPiece()
      expect(await waitsOn(ada, { time: anHourAhead() })).toMatchObject({ outcome: 'ok' })
      expect(host.workIncidentsForAPerson().rows).toEqual([])
    })
  })
})
