import { recordForwardedQuestion } from './lib/forwarded-question-fixture'
import { newConversationGive, giveToConversation, openGiverAndGivePages } from './lib/give-fixture'
import { waitFor } from './lib/f093-host'
import { registerToDoRouteCase } from './helpers/to-do-route-case'
import type { PieceRow } from '../src/shared/task-contracts'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { beforeEach, describe, expect, it } from 'vitest'
import { FakeProviderSessions, type FakeSessionHandle } from '@brobot2/runtime/testing'
import type { AgentToolset } from '@brobot2/runtime'
import type { Provider } from '@brobot2/shared'
import type { AppDatabase } from '../src/main/db/connection'
import type { SessionStore } from '../src/main/db/session-store'
import { RuntimeHost } from '../src/main/runtime/runtime-host'
import { agentToolsFor, type ToolName } from '../src/main/runtime/agent-tools'
import { resourcesRoot } from '../src/main/resources/resources'
import { RecordingSink, settleFixtureTurns } from './lib/host-fixture'
import { hostsOverAScratchDatabase, syntheticHomesUnder } from './lib/hosts-over-a-scratch-database'
import { ProviderDouble } from './lib/provider-double'
import { callOn } from './helpers/call-tool'

/** The to-do lifecycle through RuntimeHost and SQLite, with a provider double. */

/** Long enough for every pump and every flush a row arms to have run. */
const settle = (): Promise<void> => settleFixtureTurns(2, 30)

describe('a to-do for a person', () => {
  const scratch = hostsOverAScratchDatabase('brobot2-to-do-', { now: () => tick() })
  let userData: string
  let root: string
  let db: AppDatabase
  let store: SessionStore
  let host: RuntimeHost
  let handles: FakeSessionHandle[]
  let counter: number
  let clock: number
  let window: RecordingSink
  const tick = (): number => clock++

  beforeEach(() => {
    ;({ dir: userData, db, store } = scratch)
    root = scratch.folder('brobot2-to-do-root-')
    clock = 1_800_000_000_000
    counter = 0
    handles = []
    const issued = new FakeProviderSessions()
    host = scratch.host({
      resourcesRoot: () => resourcesRoot(userData),
      createRuntime: (provider: Provider) => new ProviderDouble(provider, handles, issued),
      ...syntheticHomesUnder(() => userData),
      newSessionId: () => `sess_${++counter}`,
      now: tick,
      statesMoved: () => undefined,
    })
    window = new RecordingSink('webContents:1')
  })

  const ok = async (
    toolset: AgentToolset,
    name: ToolName,
    args: Record<string, unknown>,
  ): Promise<Record<string, unknown>> => {
    const answer = await callOn(toolset, name, args)
    expect(answer, JSON.stringify(answer)).toMatchObject({ outcome: 'ok' })
    return answer
  }
  const pieceOf = (owner: string, piece: string): PieceRow | undefined =>
    store.piecesOwnedBy(owner).find((one) => one.piece === piece)

  /** BroBot gives a piece to its worker, minted Ada the first time; the brief's turn ends with it open. */
  const aPieceGiven = async (
    brobot: string,
    title: string,
    to: string,
  ): Promise<{ ada: string; piece: string; label: string }> => {
    if (to === 'new')
      await ok(agentToolsFor(host, brobot), 'create_agent', { profile_slug: 'worker' })
    const given = await ok(
      agentToolsFor(host, brobot),
      'give_work',
      giveToConversation(to, 'worker', title, title.toLowerCase()),
    )
    const ada = given.agent as string
    const piece = given.piece as string
    await waitFor(() => pieceOf(ada, piece)?.state === 'stalled', `the brief of ${title} to end`)
    await settle()
    return { ada, piece, label: given.label as string }
  }
  const aHelperWithAPiece = () => openGiverAndGivePages({ host, root, window }, settle, aPieceGiven)
  const giveWriterCopy = async (giver: string) => {
    await ok(agentToolsFor(host, giver), 'create_agent', { profile_slug: 'writer' })
    return ok(
      agentToolsFor(host, giver),
      'give_work',
      newConversationGive('writer', 'Write the copy', 'write the copy'),
    )
  }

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
    callOn(agentToolsFor(host, ada), 'update_work', { piece: 'W1.1', status: 'waiting', on })

  /** Words this app put in front of Ada: delivered, or held for her next turn. */
  const toldAda = (ada: string): string[] =>
    store
      .events(ada)
      .map((entry) => entry.event)
      .flatMap((event) =>
        event.type === 'user_turn' || event.type === 'message_queued' ? [event.text] : [],
      )
  const aToDo = async (
    ada: string,
    args: Record<string, unknown>,
  ): Promise<Record<string, unknown>> =>
    callOn(agentToolsFor(host, ada), 'request_action', { piece: 'W1.1', ...args })

  it('is in the person’s queue as a to-do, with its files kept for the piece, and the piece can wait on it', async () => {
    const { ada, piece } = await aHelperWithAPiece()
    const folder = store.recordedOne(ada)?.cwd
    if (folder === undefined) throw new Error('Ada has no folder')
    writeFileSync(join(folder, 'steps.md'), '# Steps\n\nSign in, then press Allow.\n')
    const asked = await aToDo(ada, {
      action: 'Sign in to the store and press Allow on the new app.',
      resources: ['steps.md'],
    })
    expect(asked, JSON.stringify(asked)).toMatchObject({ outcome: 'ok' })
    const id = asked.question as string
    const [kept] = store.resourcesOf(piece)
    expect(kept).toMatchObject({ name: 'steps.md', role: 'made' })
    const row = host.questionsForAPerson().rows.find((one) => one.request.requestId === id)
    expect(row?.action).toEqual({
      text: 'Sign in to the store and press Allow on the new app.',
      files: [{ resource: kept?.resource, name: 'steps.md' }],
    })
    // The piece waits on it, by the id the tool returned.
    expect(await waitsOn(ada, { person: id })).toMatchObject({ outcome: 'ok' })
    expect(pieceOf(ada, piece)?.statusLine?.on).toEqual({ kind: 'person', request: id })
  })

  registerToDoRouteCase({
    db: () => db,
    store: () => store,
    host: () => host,
    aHelperWithAPiece,
    aToDo,
  })

  it('Done tells the helper once that the person did it; a second answer is refused and tells nobody', async () => {
    const { ada } = await aHelperWithAPiece()
    const asked = await aToDo(ada, { action: 'Press Allow on the new app.' })
    const id = asked.question as string
    expect(await host.answerAction(ada, id, true, null, window)).toMatchObject({ outcome: 'taken' })
    await waitFor(
      () => toldAda(ada).some((text) => text.startsWith('A person did what you asked them to do')),
      'Ada to be told',
    )
    const told = toldAda(ada).filter((text) => text.includes(id))
    expect(told).toHaveLength(1)
    expect(told[0]).toBe(
      `A person did what you asked them to do about W1.1, quoting ${id}.\n\nYou asked: Press Allow on the new app.`,
    )
    expect(host.questionsForAPerson().rows.map((one) => one.request.requestId)).not.toContain(id)
    expect(await host.answerAction(ada, id, false, 'too late', window)).toMatchObject({
      outcome: 'refused',
    })
    await settle()
    expect(toldAda(ada).filter((text) => text.includes(id))).toHaveLength(1)
  })

  it('Can’t do it tells the helper so, with the person’s note', async () => {
    const { ada } = await aHelperWithAPiece()
    const asked = await aToDo(ada, { action: 'Press Allow on the new app.' })
    const id = asked.question as string
    expect(
      await host.answerAction(ada, id, false, 'I have no account there.', window),
    ).toMatchObject({ outcome: 'taken' })
    await waitFor(() => toldAda(ada).some((text) => text.includes(id)), 'Ada to be told')
    expect(toldAda(ada).find((text) => text.includes(id))).toBe(
      `A person could not do what you asked them to do about W1.1, quoting ${id}.\n\nYou asked: Press Allow on the new app.\n\nTheir note: I have no account there.`,
    )
  })

  it('a question that is no to-do is not answered as one', async () => {
    const { ada } = await aHelperWithAPiece()
    const id = await asks(ada, 'a-person')
    expect(await host.answerAction(ada, id, true, null, window)).toMatchObject({
      outcome: 'refused',
      stillOpen: false,
    })
    expect(host.questionsForAPerson().rows.map((one) => one.request.requestId)).toContain(id)
    expect(
      host.questionsForAPerson().rows.find((one) => one.request.requestId === id),
    ).not.toHaveProperty('action')
  })

  it('refuses a to-do that says nothing, or names no piece the helper holds', async () => {
    const { ada } = await aHelperWithAPiece()
    const blank = await aToDo(ada, { action: '   ' })
    expect(blank.outcome, JSON.stringify(blank)).toBe('refused')
    expect(JSON.stringify(blank.detail)).toContain('action must say what to do')
    const elsewhere = await aToDo(ada, { piece: 'W9.9', action: 'Press Allow.' })
    expect(elsewhere.outcome, JSON.stringify(elsewhere)).toBe('refused')
    expect(host.questionsForAPerson().rows).toEqual([])
  })

  it('the listed row names the agent a wait on an agent is on', async () => {
    const { brobot, ada } = await aHelperWithAPiece()
    const other = await aPieceGiven(brobot, 'Write the copy', 'W1.1')
    const listedAda = () =>
      [...host.resumableSessions(), ...host.unresumableSessions()].find(
        (one) => one.sessionId === ada,
      )
    // The row reads its newest open piece, W1.2: it waits on W1.1.1, which Ada gave another agent.
    const theNewest = (on: Record<string, unknown>) =>
      callOn(agentToolsFor(host, ada), 'update_work', { piece: other.label, status: 'waiting', on })
    await callOn(agentToolsFor(host, ada), 'create_agent', { profile_slug: 'writer' })
    const handedOn = await callOn(agentToolsFor(host, ada), 'give_work', {
      ...newConversationGive('writer', 'Check the copy', 'check the copy'),
      under: 'W1.1',
    })
    expect(handedOn).toMatchObject({ outcome: 'ok', label: 'W1.1.1' })
    expect(await theNewest({ agent: 'W1.1.1' })).toMatchObject({ outcome: 'ok' })
    expect(listedAda()?.waitingOnPurpose).toMatchObject({
      label: other.label,
      agentName: host.whatToCallTheConversation(handedOn.agent as string),
    })
    const ofItsGiver = await asks(ada, 'the-parent')
    expect(await theNewest({ agent: ofItsGiver })).toMatchObject({ outcome: 'ok' })
    expect(listedAda()?.waitingOnPurpose).toMatchObject({
      agentName: host.whatToCallTheConversation(brobot),
    })
  })

  it('only the person answers a fresh to-do, and its asker can withdraw a separate one', async () => {
    const { brobot, ada } = await aHelperWithAPiece()
    const asked = await aToDo(ada, { action: 'Press Allow on the new app.' })
    const id = asked.question as string
    const route = (requestId: string) =>
      store.routedRequestsOf(ada).find((row) => row.requestId === requestId)
    const queued = () => host.questionsForAPerson().rows.map((row) => row.request.requestId)

    const recorded = store
      .events(ada)
      .map((entry) => entry.event)
      .find((event) => event.type === 'request_routed' && event.requestId === id)
    expect(recorded).toMatchObject({ type: 'request_routed', to: 'a-person' })
    expect(recorded).not.toHaveProperty('parent')
    expect(route(id)).toMatchObject({ went: { to: 'a-person' }, parent: null, state: 'open' })
    expect(queued()).toContain(id)
    const answer = agentToolsFor(host, brobot).tools.find((one) => one.name === 'answer_question')
    if (answer === undefined) throw new Error('the giver has no answer tool')
    const proxy = await answer.call({
      question: id,
      asked_by: ada,
      answers: [{ part: 'answer', answer: ['Done'] }],
    })
    const refusal = {
      outcome: 'refused',
      rail: 'person-addressed-request',
      reason:
        'Not sent: only the person can answer this request. If you asked it and no longer need it, withdraw it.',
    }
    expect(proxy.structured).toMatchObject(refusal)
    expect(proxy.text).toBe(refusal.reason)
    expect(route(id)?.state).toBe('open')
    expect(queued()).toContain(id)

    expect(await host.answerAction(ada, id, true, null, window)).toMatchObject({ outcome: 'taken' })
    expect(route(id)?.state).toBe('answered')
    expect(queued()).not.toContain(id)
    expect(await host.answerAction(ada, id, true, null, window)).toMatchObject({
      outcome: 'refused',
    })

    const other = await aToDo(ada, { action: 'Open the settings window.' })
    const otherId = other.question as string
    expect(otherId).not.toBe(id)
    expect(queued()).toContain(otherId)
    await ok(agentToolsFor(host, ada), 'withdraw_question', { question: otherId })
    expect(route(otherId)?.state).toBe('withdrawn')
    expect(queued()).not.toContain(otherId)
    const late = await host.answerAction(ada, otherId, true, null, window)
    expect(late).toMatchObject({ outcome: 'refused', stillOpen: false })

    await waitFor(() => toldAda(ada).some((text) => text.includes(id)), 'Ada to be told')
    await settle()
    expect(toldAda(ada).filter((text) => text.includes(id))).toEqual([
      `A person did what you asked them to do about W1.1, quoting ${id}.\n\nYou asked: Press Allow on the new app.`,
    ])
    expect(toldAda(ada).filter((text) => text.includes(otherId))).toEqual([])
  })

  it('a to-do and a question about a piece end when its holder hands the piece back, and the person’s answer then tells nobody', async () => {
    const { ada } = await aHelperWithAPiece()
    const asked = await aToDo(ada, { action: 'Press Allow on the new app.' })
    const toDo = asked.question as string
    const question = await asks(ada, 'a-person')
    const queued = () => host.questionsForAPerson().rows.map((one) => one.request.requestId)
    expect(queued()).toEqual(expect.arrayContaining([toDo, question]))
    const replied = await callOn(agentToolsFor(host, ada), 'reply_to_parent', {
      piece: 'W1.1',
      outcome: 'done',
      summary: 'Finished another way.',
    })
    expect(replied, JSON.stringify(replied)).toMatchObject({ outcome: 'ok' })
    await settle()
    expect(queued()).not.toContain(toDo)
    expect(queued()).not.toContain(question)
    const late = await host.answerAction(ada, toDo, true, null, window)
    expect(late).toEqual({
      outcome: 'refused',
      reason: 'The work that question was about was handed back, so your answer was not sent.',
      stillOpen: false,
    })
    await settle()
    expect(toldAda(ada).filter((text) => text.includes(toDo))).toEqual([])
  })

  it('the listed row names the agent a wait its giver set on its own question is on', async () => {
    const { brobot, ada } = await aHelperWithAPiece()
    const gave = await giveWriterCopy(brobot)
    const bea = gave.agent as string
    await waitFor(
      () => store.piecesOwnedBy(bea).some((one) => one.state === 'stalled'),
      'the writer’s brief to end',
    )
    const ofBea = await ok(agentToolsFor(host, brobot), 'ask_question', {
      question: 'which tone?',
      who_answers: 'an-agent',
      agent: bea,
    })
    const id = ofBea.question as string
    expect(
      await callOn(agentToolsFor(host, brobot), 'update_work', {
        piece: 'W1.1',
        status: 'waiting on the tone',
        on: { agent: id },
      }),
    ).toMatchObject({ outcome: 'ok' })
    const row = [...host.resumableSessions(), ...host.unresumableSessions()].find(
      (one) => one.sessionId === ada,
    )
    expect(row?.waitingOnPurpose).toMatchObject({
      label: 'W1.1',
      on: { kind: 'agent', request: id },
      agentName: host.whatToCallTheConversation(bea),
    })
  })

  // Card 525: nothing passes questions up any more, so the fold closes a copy left open as
  // `forwarding-retired`. Its piece ends alone, and no row is written into the passer's ledger.
  describe('a question passed up and left open is closed as forwarding retired, whatever its piece does', () => {
    /** Ada asks BroBot about W1.1, and BroBot passed it up to the person before forwarding went. */
    const passedUpToThePerson = async (): Promise<{
      brobot: string
      ada: string
      asked: string
      passedUp: string
    }> => {
      const { brobot, ada } = await aHelperWithAPiece()
      const asked = await asks(ada, 'the-parent')
      const passedUp = recordForwardedQuestion(store, tick, {
        asker: ada,
        original: asked,
        forwarder: brobot,
        to: 'a-person',
      })
      expect(passedUp).not.toBe(asked)
      return { brobot, ada, asked, passedUp }
    }
    const stateOf = (askedBy: string, requestId: string): string | undefined =>
      store.routedRequestsOf(askedBy).find((one) => one.requestId === requestId)?.state
    const RETIRED =
      'That question was passed up, and forwarding was retired, so your answer was not sent.'

    for (const [how, ending, end] of [
      [
        'handed back',
        'work-replied',
        (ada: string) =>
          callOn(agentToolsFor(host, ada), 'reply_to_parent', {
            piece: 'W1.1',
            outcome: 'done',
            summary: 'Finished another way.',
          }),
      ],
      [
        'taken back',
        'work-withdrawn',
        (_ada: string, brobot: string) =>
          callOn(agentToolsFor(host, brobot), 'withdraw_task', { piece: 'W1.1' }),
      ],
      [
        'closed',
        'work-closed',
        (_ada: string, brobot: string) =>
          callOn(agentToolsFor(host, brobot), 'update_work', { piece: 'W1.1', close: true }),
      ],
    ] as const) {
      it(`when the piece is ${how}, it ends alone; the copy stays closed, off the queue, and refuses an answer`, async () => {
        const { brobot, ada, asked, passedUp } = await passedUpToThePerson()
        expect([stateOf(ada, asked), stateOf(brobot, passedUp)]).toEqual([
          'open',
          'forwarding-retired',
        ])
        expect(host.questionsForAPerson().rows.map((one) => one.request.requestId)).not.toContain(
          passedUp,
        )
        expect(await end(ada, brobot)).toMatchObject({ outcome: 'ok' })
        await settle()
        expect([stateOf(ada, asked), stateOf(brobot, passedUp)]).toEqual([
          ending,
          'forwarding-retired',
        ])
        expect(
          store
            .events(brobot)
            .some((entry) => entry.event.type === 'question_ended_with_its_piece'),
        ).toBe(false)
        expect(
          await host.respondUserInput(
            brobot,
            passedUp,
            { kind: 'answer', answers: { answer: 'the home page' } },
            window,
          ),
        ).toEqual({ outcome: 'refused', reason: RETIRED, stillOpen: false })
      })
    }

    it('a copy an older version ended with its piece still reads as that ending', async () => {
      const { brobot, passedUp } = await passedUpToThePerson()
      store.append(
        brobot,
        store.nextOrdinal(brobot),
        { type: 'question_ended_with_its_piece', requestId: passedUp, ending: 'work-replied' },
        tick(),
      )
      expect(stateOf(brobot, passedUp)).toBe('work-replied')
    })
  })
})
