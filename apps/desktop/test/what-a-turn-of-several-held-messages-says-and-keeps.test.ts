import { newConversationGive } from './lib/give-fixture'
import type { HandedPath } from '../src/shared/attachment-contracts'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { FakeSessionHandle } from '@brobot2/runtime/testing'
import { classifyHandedPath } from '../src/main/runtime/handed-path'
import { isGiverStallNotice, THE_APP_ITSELF } from './helpers/giver-notice-host'
import {
  aTurnOfSeveral,
  messageNamingItsSender,
  THE_PERSON_AT_A_WINDOW,
} from '../src/main/runtime/turn-origin'
import { MAX_TURN_PARTS, theMessagesOf } from '../src/shared/runtime-ipc'
import { withoutWhatThisAppAdds } from './lib/what-this-app-adds'
import { parkTheQueueGateFor } from './helpers/park-the-queue-gate'
import {
  TheApp,
  callOn,
  letItSettle,
  NOTHING_INJECTED,
  waitFor,
  type HostOptions,
} from './held-messages-fixture'

/**
 * ⚑ **A flush the test can hold at the provider's door**: the handle's `send` is recorded, and — once
 * armed — parked after the provider has taken the words, which is the one window in which a message is
 * both held and with the provider (234 §1).
 */
const aGate = (handle: FakeSessionHandle) => {
  const sends: string[] = []
  let armed = false
  let release = (): void => {}
  const gate = new Promise<void>((resolve) => {
    release = resolve
  })
  let reached = (): void => {}
  const reachedSend = new Promise<void>((resolve) => {
    reached = resolve
  })
  const send = handle.send.bind(handle)
  Object.defineProperty(handle, 'send', {
    value: async (...args: Parameters<FakeSessionHandle['send']>) => {
      if (armed) sends.push(args[0])
      const sent = send(...args)
      if (armed) {
        reached()
        await gate
      }
      return sent
    },
    configurable: true,
  })
  return {
    sends,
    arm: (): void => {
      armed = true
    },
    release,
    reachedSend,
  }
}

describe('D-027 · the flush hands a turn of several over, and what the ledger keeps of it', () => {
  let app: TheApp

  beforeEach(() => {
    app = new TheApp()
  })

  afterEach(async () => {
    await app.dispose()
  })

  /** ⚑ A person's words as a window's turn hands them over: under the person's own sender line. */
  const aPersons = (words: string): string => messageNamingItsSender(words, THE_PERSON_AT_A_WINDOW)

  /** ⚑ A file in this app's folder, as the composer would stage it. */
  const anAttachment = async (name: string): Promise<HandedPath> => {
    const path = join(app.root, name)
    writeFileSync(path, 'notes\n')
    const chosen = await classifyHandedPath(path, app.root)
    if (!('handed' in chosen)) throw new Error(chosen.refusal)
    return chosen.handed
  }

  it('§9 · the flush hands ONE string — the lead, then each message under its heading, the app’s own marked — and stamps the turn, not its first message', async () => {
    // ⚑ One conversation holds only a person's words; the other holds the app's own between two of them.
    const everyonePersons = await app.busySession()
    await app.queueNamed(everyonePersons, 'p1')
    await app.queueNamed(everyonePersons, 'p2')
    const mixed = await app.busySession()
    await app.queueNamed(mixed, 'p1')
    const notice = await app.host.queueMessage(
      mixed,
      'the app says X',
      THE_APP_ITSELF,
      [],
      'notice',
    )
    expect(notice.outcome).toBe('queued')
    await app.queueNamed(mixed, 'p3')
    const [theFirst, theSecond] = app.handles
    if (theFirst === undefined || theSecond === undefined)
      throw new Error('two handles were expected')

    // ⚑ Premise: nothing of either has gone, and the first turn's own stamp is a person's.
    expect(app.turns(mixed)).toHaveLength(1)
    expect(theSecond.origins).toEqual([{ kind: 'person' }])

    await app.answerTheNewestCard(everyonePersons)
    await app.answerTheNewestCard(mixed)
    await waitFor(
      () => app.echoes(everyonePersons).length === 2 && app.echoes(mixed).length === 2,
      'both flushes to be handed over',
    )

    // ⛔ ONE string: the lead, each message under its heading — and the app's own words headed as the
    // app's, with no sender line of their own.
    expect(withoutWhatThisAppAdds(app.echoes(mixed).at(-1) ?? '')).toBe(
      `echo: ${aTurnOfSeveral([
        { words: aPersons('p1'), theAppWroteIt: false },
        { words: 'the app says X', theAppWroteIt: true },
        { words: aPersons('p3'), theAppWroteIt: false },
      ])}`,
    )
    expect(app.echoes(mixed).at(-1)).toContain(
      'Message 2 of 3, written by this app.\n\nthe app says X',
    )
    // ⚑ The person's own carry their sender line.
    expect(app.echoes(mixed).at(-1)).toContain('Sent by a person, typed into this app.')

    // ⛔ The turn is stamped by ALL its messages: one of them the app's, so no stamp — even though the
    // FIRST message is a person's. And the control: all a person's, and it is a person's.
    expect(theSecond.origins).toHaveLength(2)
    expect(theSecond.origins.at(-1)).toBeUndefined()
    expect(theFirst.origins).toHaveLength(2)
    expect(theFirst.origins.at(-1)).toStrictEqual({ kind: 'person' })
    expect(app.echoes(everyonePersons).at(-1)).toContain('Message 2 of 2.')
    expect(withoutWhatThisAppAdds(app.echoes(everyonePersons).at(-1) ?? '')).toBe(
      `echo: ${aTurnOfSeveral([
        { words: aPersons('p1'), theAppWroteIt: false },
        { words: aPersons('p2'), theAppWroteIt: false },
      ])}`,
    )
  })

  it('§10 · each part keeps its own attachments and authorship; the turn’s own row carries neither', async () => {
    const id = await app.busySession()
    const file = await anAttachment('a.md')
    await app.host.queueMessage(id, 'p1', app.window, [file])
    const notice = await app.host.queueMessage(id, 'n', THE_APP_ITSELF, [], 'notice')
    expect(notice.outcome).toBe('queued')
    await app.answerTheNewestCard(id)
    await waitFor(() => app.turns(id).length === 2, 'the one turn to be written')

    const [, together] = app.turns(id)
    if (together === undefined) throw new Error('no second turn')
    expect(together.text).toBe('p1\n\nn')
    const [first, second] = together.parts ?? []
    // ⚑ The person's message keeps ITS files and has no authorship key; the app's keeps its authorship
    // and has no files.
    expect(first).toMatchObject({ text: 'p1', attachments: [{ path: file.path }] })
    expect(first).not.toHaveProperty('attribution')
    expect(second).toMatchObject({ text: 'n', attribution: 'app_authored' })
    expect(second).not.toHaveProperty('attachments')
    // ⛔ …and the turn's own row carries neither: who wrote what, and what was attached to which, is on
    // the parts alone.
    expect(together).not.toHaveProperty('attachments')
    expect(together).not.toHaveProperty('attribution')
    // ⚑ The provider was handed the file in the first message's own frame.
    await waitFor(() => app.echoes(id).length === 2, 'the provider to be handed it')
    const heard = app.echoes(id).at(-1) ?? ''
    const message1 = heard.indexOf('Message 1 of 2.')
    const theFile = heard.indexOf('a.md')
    const message2 = heard.indexOf('Message 2 of 2')
    expect(message1).toBeGreaterThan(-1)
    expect(theFile).toBeGreaterThan(message1)
    expect(message2).toBeGreaterThan(theFile)

    // ⚑ The paired positive: ONE held message with a file publishes the turn of one it always did —
    // the files on its own row, and no parts.
    const alone = await app.busySession()
    await app.host.queueMessage(alone, 'solo', app.window, [file])
    await app.answerTheNewestCard(alone)
    await waitFor(() => app.turns(alone).length === 2, 'the turn of one to be written')
    const [, single] = app.turns(alone)
    expect(single).toMatchObject({ text: 'solo', attachments: [{ path: file.path }] })
    expect(single).not.toHaveProperty('parts')
  })

  it('§11 · a person’s command held among others goes alone and bare — the messages before it together, then the command, then the rest (Claude)', async () => {
    const id = await app.busySession()
    for (const text of ['a', 'b', '/compact', 'c']) await app.queueNamed(id, text)
    // ⚑ Control, on a second conversation: no command among them, so all three go as ONE turn.
    const control = await app.busySession()
    for (const text of ['a', 'b', 'c']) await app.queueNamed(control, text)

    // ⚑ Each turn is let end in turn, until nothing is held.
    await app.passToTheNextTurn(id)
    await app.passToTheNextTurn(id)
    await app.answerTheNewestCard(id)
    await waitFor(() => app.turns(id).length === 4, 'every held message to go')
    await app.answerTheNewestCard(control)
    await waitFor(() => app.turns(control).length === 2, 'the control’s turn to go')

    const [, together, command, rest] = app.turns(id)
    expect(app.turns(id).map((turn) => turn.text)).toEqual([
      'the first thing',
      'a\n\nb',
      '/compact',
      'c',
    ])
    expect(together?.parts?.map((one) => one.text)).toEqual(['a', 'b'])
    expect(command).not.toHaveProperty('parts')
    expect(rest).not.toHaveProperty('parts')

    // ⛔ The command reached the provider exactly as typed — no frame, no heading, no lead — and the
    // turn before it carried the two messages and not the command.
    await waitFor(() => app.echoes(id).length === 4, 'the provider to hear all four')
    const heard = app.echoes(id)
    expect(heard[1]).toContain('2 messages were held for you')
    expect(heard[1]).not.toContain('/compact')
    expect(heard[2]).toBe('echo: /compact')

    // ⚑ Each message is ended by its own name, in the order held, and the two that went together were
    // ended before the turn that carried them.
    expect(app.endings(id)).toEqual([
      ['a', 'sent'],
      ['b', 'sent'],
      ['/compact', 'sent'],
      ['c', 'sent'],
    ])
    const order = app.order(id)
    const theTurnOfTwo = order.indexOf('user_turn', order.indexOf('user_turn') + 1)
    expect(order.slice(theTurnOfTwo - 2, theTurnOfTwo + 1)).toEqual([
      'message_unqueued:sent',
      'message_unqueued:sent',
      'user_turn',
    ])

    // ⚑ The control: the same three with no command are ONE turn of three parts.
    expect(app.turns(control)[1]?.parts?.map((one) => one.text)).toEqual(['a', 'b', 'c'])
  })

  it('§12 · a person’s `/compact` held among others on Codex goes to the compaction door, never as words inside a turn', async () => {
    app.shape.compacts = true
    const id = await app.busySession('codex', 'first')
    const handle = app.handles.at(-1)
    if (handle === undefined) throw new Error('no handle was issued')
    for (const text of ['a', '/compact', 'b']) await app.queueNamed(id, text)
    expect(handle.compactions).toBe(0)

    // ⚑ Each turn let end in turn: `a` goes alone (a command waits behind it), then the compaction,
    // then `b`.
    await app.passToTheNextTurn(id)
    await app.answerTheNewestCard(id)
    await waitFor(() => handle.compactions === 1, 'the held /compact to compact')
    await waitFor(() => app.turns(id).length === 4, 'the message behind it to go')
    expect(app.turns(id).map((turn) => turn.text)).toEqual(['first', 'a', '/compact', 'b'])
    for (const turn of app.turns(id)) expect(turn).not.toHaveProperty('parts')
    // ⛔ …and nothing of it reached the model as words, in a turn of several or on its own.
    await waitFor(() => app.echoes(id).length === 3, 'the provider to hear the rest')
    for (const heard of app.echoes(id)) {
      expect(heard).not.toContain('/compact')
      expect(heard).not.toContain('Message 2 of')
    }
    expect(handle.compactions).toBe(1)

    // ⚑ The paired positive, on the same double: with no command held, two messages are ONE turn of two
    // and nothing compacts.
    const plain = await app.busySession('codex', 'first')
    const plainHandle = app.handles.at(-1)
    if (plainHandle === undefined || plainHandle === handle) throw new Error('no second handle')
    await app.queueNamed(plain, 'a')
    await app.queueNamed(plain, 'b')
    await app.answerTheNewestCard(plain)
    await waitFor(() => app.turns(plain).length === 2, 'the turn of two to go')
    expect(app.turns(plain)[1]?.text).toBe('a\n\nb')
    expect(app.turns(plain)[1]?.parts?.map((one) => one.text)).toEqual(['a', 'b'])
    expect(plainHandle.compactions).toBe(0)
  })

  it('§13 · Stop and send joins what waits — but never past a command that waits, and never as a command itself', async () => {
    app.shape.claudeOrdering = true
    const thenTheNewCard = async (id: string): Promise<void> => {
      await waitFor(
        () => app.cards(id).some((card) => card !== 'turn_1_perm'),
        'the new turn’s card',
      )
      await app.answerTheNewestCard(id)
    }

    // (1) A command waits: the words are the replacement, held first and sent alone at the stop, and
    // the command still waits. ⚑ Card 796: held from the press, as a Queue's are, so they end `sent`.
    const commandWaits = await app.busySession()
    await app.queueNamed(commandWaits, '/compact')
    await app.host.sendInterrupting(commandWaits, 'no, do THIS', app.window)
    await waitFor(() => app.turns(commandWaits).length === 2, 'the replacement to go')
    expect(app.turns(commandWaits).map((turn) => turn.text)).toEqual([
      'the first thing',
      'no, do THIS',
    ])
    expect(app.turns(commandWaits)[1]).not.toHaveProperty('parts')
    // ⛔ The command did not go with it, and has not ended: it waits for the replacement's end.
    expect(app.endings(commandWaits)).toEqual([['no, do THIS', 'sent']])
    expect(app.window.held(commandWaits)).toEqual(['/compact'])
    await thenTheNewCard(commandWaits)
    await waitFor(
      () => app.turns(commandWaits).length === 3,
      'the command to go at that turn’s end',
    )
    expect(app.turns(commandWaits)[2]?.text).toBe('/compact')
    expect(app.turns(commandWaits)[2]).not.toHaveProperty('parts')
    expect(app.endings(commandWaits)).toEqual([
      ['no, do THIS', 'sent'],
      ['/compact', 'sent'],
    ])

    // (2) The words ARE a command: they are the replacement, sent alone, and what waited follows.
    const wordsAreACommand = await app.busySession()
    await app.queueNamed(wordsAreACommand, 'the one that was waiting')
    await app.host.sendInterrupting(wordsAreACommand, '/compact', app.window)
    await waitFor(() => app.turns(wordsAreACommand).length === 2, 'the replacement to go')
    expect(app.turns(wordsAreACommand).map((turn) => turn.text)).toEqual([
      'the first thing',
      '/compact',
    ])
    expect(app.turns(wordsAreACommand)[1]).not.toHaveProperty('parts')
    expect(app.endings(wordsAreACommand)).toEqual([['/compact', 'sent']])
    await thenTheNewCard(wordsAreACommand)
    await waitFor(
      () => app.turns(wordsAreACommand).length === 3,
      'what waited to go at that turn’s end',
    )
    expect(app.turns(wordsAreACommand)[2]?.text).toBe('the one that was waiting')
    expect(app.turns(wordsAreACommand)[2]).not.toHaveProperty('parts')

    // (3) The control: nothing goes alone, so the words join what waits — ONE turn, oldest first.
    const nothingAlone = await app.busySession()
    await app.queueNamed(nothingAlone, 'plain')
    await app.host.sendInterrupting(nothingAlone, 'no, do THIS', app.window)
    await waitFor(() => app.turns(nothingAlone).length === 2, 'the one turn to go')
    expect(app.turns(nothingAlone)[1]?.text).toBe('plain\n\nno, do THIS')
    expect(app.turns(nothingAlone)[1]?.parts?.map((one) => one.text)).toEqual([
      'plain',
      'no, do THIS',
    ])
    expect(app.endings(nothingAlone)).toEqual([
      ['plain', 'sent'],
      ['no, do THIS', 'sent'],
    ])
  })

  it('§14a · at most 64 messages go in one turn; the 65th waits for the next', async () => {
    const id = await app.busySession()
    const words = Array.from({ length: MAX_TURN_PARTS + 1 }, (_, index) => `m${String(index)}`)
    for (const text of words) await app.queueNamed(id, text)
    expect(app.window.held(id)).toHaveLength(MAX_TURN_PARTS + 1)

    await app.passToTheNextTurn(id)
    const [, together] = app.turns(id)
    if (together === undefined) throw new Error('no second turn')
    // ⚑ Exactly 64, oldest first — not 65, and not 64 turns.
    expect(together.parts?.map((one) => one.text)).toEqual(words.slice(0, MAX_TURN_PARTS))
    expect(app.turns(id)).toHaveLength(2)
    expect(app.endings(id)).toHaveLength(MAX_TURN_PARTS)
    // ⚑ The 65th still waits, disclosed as held.
    expect(app.window.held(id)).toEqual(['m64'])

    // ⚑ …and goes at the next turn's end, alone: not dropped, not cut.
    await app.answerTheNewestCard(id)
    await waitFor(() => app.turns(id).length === 3, 'the 65th message to go')
    expect(app.turns(id)[2]?.text).toBe('m64')
    expect(app.turns(id)[2]).not.toHaveProperty('parts')
    expect(app.endings(id)).toHaveLength(MAX_TURN_PARTS + 1)
    expect(app.endings(id).every(([, reason]) => reason === 'sent')).toBe(true)
  })

  it('§14b · Stop and send into a full queue does not join it, and into one with room does', async () => {
    app.shape.claudeOrdering = true
    const waiting = (count: number): string[] =>
      Array.from({ length: count }, (_, index) => `m${String(index)}`)

    // ⚑ Full: 64 wait, so the words are the replacement and the 64 follow it as one turn.
    const full = await app.busySession()
    for (const text of waiting(MAX_TURN_PARTS)) await app.queueNamed(full, text)
    await app.host.sendInterrupting(full, 'replace', app.window)
    await waitFor(() => app.turns(full).length === 2, 'the replacement to go')
    expect(app.turns(full)[1]?.text).toBe('replace')
    expect(app.turns(full)[1]).not.toHaveProperty('parts')
    await waitFor(() => app.cards(full).some((card) => card !== 'turn_1_perm'), 'the new card')
    await app.answerTheNewestCard(full)
    await waitFor(() => app.turns(full).length === 3, 'the 64 to go')
    expect(app.turns(full)[2]?.parts?.map((one) => one.text)).toEqual(waiting(MAX_TURN_PARTS))

    // ⚑ The control, one fewer waiting: the words join, as the 64th message of ONE turn.
    const room = await app.busySession()
    for (const text of waiting(MAX_TURN_PARTS - 1)) await app.queueNamed(room, text)
    await app.host.sendInterrupting(room, 'replace', app.window)
    await waitFor(() => app.turns(room).length === 2, 'the one turn to go')
    const parts = app.turns(room)[1]?.parts ?? []
    expect(parts).toHaveLength(MAX_TURN_PARTS)
    expect(parts[0]?.text).toBe('m0')
    expect(parts.at(-1)?.text).toBe('replace')

    // ⚑ One fewer waiting at the press, and the 64th held while the words are being admitted: where
    // they go is decided as they are held, so the queue is full then and they are the replacement.
    const late = await app.busySession()
    for (const text of waiting(MAX_TURN_PARTS - 1)) await app.queueNamed(late, text)
    const gate = parkTheQueueGateFor(app.host, 'replace')
    const pressing = app.host.sendInterrupting(late, 'replace', app.window)
    await waitFor(gate.parked, 'the words to be in their admission')
    await app.queueNamed(late, `m${String(MAX_TURN_PARTS - 1)}`)
    gate.admit()
    await pressing
    await waitFor(() => app.turns(late).length === 2, 'the replacement to go')
    expect(app.turns(late)[1]?.text).toBe('replace')
    expect(app.turns(late)[1]).not.toHaveProperty('parts')
  })

  it('§15 · a Close inside the handover of a turn of two abandons both, once each, and starts no turn', async () => {
    const closed = await app.busySession()
    const closedGate = aGate(app.handles.at(-1) as FakeSessionHandle)
    const stays = await app.busySession()
    const staysGate = aGate(app.handles.at(-1) as FakeSessionHandle)
    try {
      await app.queueNamed(closed, 'one')
      await app.queueNamed(closed, 'two')
      await app.queueNamed(stays, 'one')
      await app.queueNamed(stays, 'two')
      closedGate.arm()
      staysGate.arm()
      await app.answerTheNewestCard(closed)
      await app.answerTheNewestCard(stays)
      await closedGate.reachedSend
      await staysGate.reachedSend

      // ⚑ Both are on the wire, in ONE handover.
      expect(closedGate.sends).toHaveLength(1)
      expect(closedGate.sends[0]).toContain('Message 2 of 2')

      // ⛔ A Close lands inside it: each message is abandoned — the one it cut AND the one behind it —
      // and each says it may have reached the agent.
      await app.host.close(closed, app.window)
      expect(app.endings(closed)).toEqual([
        ['one', 'abandoned'],
        ['two', 'abandoned'],
      ])
      for (const ending of app.rows(closed, 'message_unqueued')) {
        expect(ending.detail).toMatch(/already being sent/)
      }
      closedGate.release()
      await letItSettle()
      // ⛔ …and the resumed flush wrote no second ending and no turn for either.
      expect(app.endings(closed)).toEqual([
        ['one', 'abandoned'],
        ['two', 'abandoned'],
      ])
      expect(app.turns(closed).map((turn) => turn.text)).toEqual(['the first thing'])

      // ⚑ The paired positive, same gate and nobody closing: both end `sent`, and the ONE turn carries
      // both.
      staysGate.release()
      await waitFor(() => app.turns(stays).length === 2, 'the unraced flush to finish')
      expect(app.endings(stays)).toEqual([
        ['one', 'sent'],
        ['two', 'sent'],
      ])
      expect(app.turns(stays)[1]?.parts?.map((one) => one.text)).toEqual(['one', 'two'])
    } finally {
      closedGate.release()
      staysGate.release()
    }
  })

  it('§16 · what a life still owes goes in front of a turn of several, once', async () => {
    let owed = false
    const readInstructions: HostOptions['readInstructions'] = () => ({
      instructions: NOTHING_INJECTED,
      systemHint: undefined,
      memoryLoaded: null,
      ...(owed ? { firstTurnLead: 'OWED LEAD' } : {}),
    })
    /** ⚑ A Codex conversation that holds these messages when the app quits, and is resumed owing its lead. */
    const quitHoldingThenResume = async (messages: string[]): Promise<string> => {
      owed = false
      app.host = app.buildHost({ readInstructions })
      const id = await app.busySession('codex')
      for (const text of messages) await app.queueNamed(id, text)
      await app.host.closeAll()
      owed = true
      app.host = app.buildHost({ readInstructions })
      await app.host.resumeSession(id, app.window)
      await waitFor(
        () => app.echoes(id).length === 2,
        'the resumed life to be handed what was held',
      )
      return id
    }

    const several = await quitHoldingThenResume(['one', 'two'])
    const turnOfTwo = aTurnOfSeveral([
      { words: aPersons('one'), theAppWroteIt: false },
      { words: aPersons('two'), theAppWroteIt: false },
    ])
    // ⛔ The lead is in front of the whole turn, once — not in front of each message, and not inside it.
    expect(withoutWhatThisAppAdds(app.echoes(several).at(-1) ?? '')).toBe(
      `echo: OWED LEAD\n\n${turnOfTwo}`,
    )
    expect(app.echoes(several).at(-1)?.split('OWED LEAD')).toHaveLength(2)
    expect(app.echoes(several).at(-1)).toContain('2 messages were held for you')
    // ⚑ …and a later turn of that life does not owe it again.
    await waitFor(() => app.cards(several).length === 2, 'the resumed turn to park on its card')
    await app.queueNamed(several, 'three')
    await app.answerTheNewestCard(several)
    await waitFor(() => app.echoes(several).length === 3, 'the later turn to be handed over')
    expect(app.echoes(several).at(-1)).toContain('three')
    expect(app.echoes(several).at(-1)).not.toContain('OWED LEAD')

    // ⚑ The paired positive: ONE held message resumed owes the same lead, and no turn of several.
    const alone = await quitHoldingThenResume(['solo'])
    expect(withoutWhatThisAppAdds(app.echoes(alone).at(-1) ?? '')).toBe(
      `echo: OWED LEAD\n\n${aPersons('solo')}`,
    )
    expect(app.echoes(alone).at(-1)).not.toContain('messages were held')
  })
})

describe('D-027 · the work a turn of several drives', () => {
  let app: TheApp

  beforeEach(() => {
    app = new TheApp()
  })

  afterEach(async () => {
    await app.dispose()
  })

  /** ⚑ An identity a give can name: opened by a person, then closed. */
  const bringIdentityIntoBeing = async (profileId: string): Promise<void> => {
    await app.host.close((await app.personOpens(profileId)).id, app.window)
  }

  it('§17 · two pushes handed over in one turn are both on the wire: withdrawing one piece takes neither back', async () => {
    await bringIdentityIntoBeing('worker')
    await bringIdentityIntoBeing('builder')
    const pm = await app.personOpens('pm')
    const pmHandle = app.handles.at(-1)
    if (pmHandle === undefined) throw new Error('the parent has no provider handle')
    const gave: { child: string; piece: string; label: string }[] = []
    for (const profile of ['worker', 'builder']) {
      const given = await callOn(
        pm.tools,
        'give_work',
        newConversationGive(profile, `The ${profile}`, 'go'),
      )
      expect(given.outcome, JSON.stringify(given)).toBe('ok')
      const child = given.agent as string
      app.host.claimSession(child, app.window)
      await waitFor(() => app.cards(child).length > 0, `the ${profile} to park mid-turn`)
      gave.push({ child, piece: given.piece as string, label: given.label as string })
    }
    const [worker, builder] = gave
    if (worker === undefined || builder === undefined) throw new Error('two children were expected')

    // ⚑ The parent is mid-turn when each child's turn ends with its piece open, so each push is HELD.
    await app.host.send(pm.id, 'keep an eye on both', app.window)
    await waitFor(() => app.cards(pm.id).length > 0, 'the parent to park mid-turn')
    const pushesHeld = (): number =>
      app.rows(pm.id, 'message_queued').filter((one) => isGiverStallNotice(one.text)).length
    await app.answerTheNewestCard(worker.child)
    await waitFor(() => pushesHeld() === 1, 'the worker’s push to be held')
    await app.answerTheNewestCard(builder.child)
    await waitFor(() => pushesHeld() === 2, 'the builder’s push to be held behind it')

    // ⚑ The parent's turn ends and ONE handover carries both pushes; it is held open there.
    const handover = aGate(pmHandle)
    handover.arm()
    await app.answerTheNewestCard(pm.id)
    await handover.reachedSend
    expect(handover.sends).toHaveLength(1)
    expect(handover.sends[0]).toContain('Message 2 of 2')

    // ⛔ The parent withdraws the builder's work meanwhile: its push is on the wire already, in the same
    // handover as the worker's, so NEITHER is taken back.
    const withdrawn = await callOn(pm.tools, 'withdraw_task', { piece: builder.piece })
    expect(withdrawn.outcome, JSON.stringify(withdrawn)).toBe('ok')
    await letItSettle()
    expect(app.endings(pm.id)).toEqual([])

    // ⚑ Released, both go, each ended `sent`, in the ONE turn that carries them.
    handover.release()
    await waitFor(() => app.endings(pm.id).length === 2, 'the handover to finish')
    expect(app.endings(pm.id).map(([, reason]) => reason)).toEqual(['sent', 'sent'])
    const carried = app.turns(pm.id).at(-1)
    const messages = carried === undefined ? [] : theMessagesOf(carried)
    expect(messages).toHaveLength(2)
    expect(messages.every((one) => isGiverStallNotice(one.text))).toBe(true)
    expect(messages.some((one) => one.text.includes(`${builder.label} `))).toBe(true)
  })

  it('§18 · an unnamed give hangs under the piece that every message of a turn of several drives', async () => {
    await bringIdentityIntoBeing('worker')
    const pm = await app.personOpens('pm')
    const aGive = async (title: string, brief: string, to: string) => {
      const answer = await callOn(pm.tools, 'give_work', {
        to,
        ...(to === 'new' ? { conversation_title: title } : {}),
        definition_of_done: 'The requested result and its checks are recorded.',
        profile: 'worker',
        title,
        brief,
      })
      expect(answer.outcome, JSON.stringify(answer)).toBe('ok')
      return {
        agent: answer.agent as string,
        piece: answer.piece as string,
        label: answer.label as string,
        delivery: answer.delivery,
      }
    }
    const first = await aGive('the first piece', 'read the first table', 'new')
    const worker = first.agent
    app.host.claimSession(worker, app.window)
    await waitFor(() => app.cards(worker).length > 0, 'the worker to park on its first turn')
    // ⚑ The worker is busy, so the second piece is HELD behind the first turn.
    const second = await aGive('the second piece', 'copy the second column over', first.label)
    expect(second.agent).toBe(worker)
    expect(second.delivery).toBe('held')
    await bringIdentityIntoBeing('helper')
    const reached = (piece: string): boolean =>
      app.turns(worker).some((turn) => theMessagesOf(turn).some((one) => one.piece === piece))

    // ⚑ The first turn ends: the second piece's give is the next turn, and has reached the owner.
    await app.answerTheNewestCard(worker)
    await waitFor(
      () => reached(second.piece) && app.cards(worker).length >= 2,
      'the second turn to park',
    )

    // ⚑ Two new briefs of the SECOND piece are held, and go as ONE turn with its next message.
    for (const brief of ['fix one: rename the ledger', 'fix two: drop the archive']) {
      const held = await callOn(pm.tools, 'update_work', { piece: second.label, brief })
      expect(held, JSON.stringify(held)).toMatchObject({ outcome: 'ok', delivery: 'held' })
    }
    await app.answerTheNewestCard(worker)
    await callOn(pm.tools, 'message_agent', { agent: worker, piece: second.label, text: 'go' })
    await waitFor(() => app.turns(worker).length === 3, 'the one turn of two briefs to go')
    const together = app.turns(worker)[2]
    expect(together?.parts?.map((one) => one.piece ?? one.drives)).toEqual(
      Array(3).fill(second.piece),
    )
    await waitFor(() => app.cards(worker).length >= 3, 'that turn to park')

    // ⚑ Every message of the running turn drives the second piece, so an unnamed give hangs under it.
    const unnamed = await callOn(
      app.toolsFor(worker),
      'give_work',
      newConversationGive('helper', 'a smaller piece', 'do the small part'),
    )
    expect(unnamed.outcome, JSON.stringify(unnamed)).toBe('ok')
    expect(app.store.workById(unnamed.piece as string)?.parent).toBe(second.piece)

    // ⛔ The paired positive: a turn whose two messages drive DIFFERENT pieces is about neither, and
    // the same unnamed give is refused, naming both pieces that have reached the owner.
    await app.answerTheNewestCard(worker)
    await waitFor(
      () => app.rows(worker, 'status').at(-1)?.state === 'idle',
      'the worker to go idle',
    )
    await app.host.send(worker, 'and now?', app.window)
    await waitFor(() => app.cards(worker).length >= 4, 'the worker to park on the person’s message')
    for (const piece of [first, second]) {
      const held = await callOn(pm.tools, 'update_work', {
        piece: piece.label,
        brief: `a new brief of ${piece.label}`,
      })
      expect(held, JSON.stringify(held)).toMatchObject({ outcome: 'ok', delivery: 'held' })
    }
    await app.answerTheNewestCard(worker)
    await callOn(pm.tools, 'message_agent', { agent: worker, piece: first.label, text: 'go' })
    await waitFor(() => app.turns(worker).length === 5, 'the turn of two pieces’ briefs to go')
    expect(
      app
        .turns(worker)[4]
        ?.parts?.map((one) => one.piece ?? one.drives)
        .sort(),
    ).toEqual([first.piece, first.piece, second.piece].sort())
    await waitFor(() => app.cards(worker).length >= 5, 'that turn to park')
    const refused = await callOn(
      app.toolsFor(worker),
      'give_work',
      newConversationGive('helper', 'never begun', 'never sent'),
    )
    expect(refused.outcome, JSON.stringify(refused)).toBe('refused')
    expect(refused.rail).toBe('name-the-piece-you-give-from')
    expect([...((refused.detail as { held?: string[] }).held ?? [])].sort()).toEqual(
      [first.label, second.label].sort(),
    )
  })

  it('§19 · W4.187 · two notes from one sender, handed over in one turn: the sender named in full once, its piece’s title given once', async () => {
    const { pm, worker, label } = await app.aPmItsWorkerAndAPeer()
    const root = app.store.workThatNames(pm.id)?.label ?? ''
    const titled = await callOn(pm.tools, 'update_work', { piece: root, title: 'Ship the clock' })
    expect(titled.outcome, JSON.stringify(titled)).toBe('ok')
    // ⚑ The worker is mid-turn on its brief, so both notes are held, then go as one turn.
    app.host.claimSession(worker, app.window)
    await waitFor(() => app.cards(worker).length > 0, 'the worker to park mid-turn')
    for (const text of ['the first note', 'the second note']) {
      const sent = await callOn(pm.tools, 'message_agent', {
        agent: label,
        piece: label,
        text,
      })
      expect(sent.outcome, JSON.stringify(sent)).toBe('ok')
    }
    await app.answerTheNewestCard(worker)
    const both = (): string | undefined =>
      app.echoes(worker).find((one) => one.includes('the second note'))
    await waitFor(() => both() !== undefined, 'the two notes to be handed over')
    const heard = withoutWhatThisAppAdds(both() ?? '')
    expect(heard).toContain('Message 2 of 2.')
    const firstSender = `(conversation ${root} · Ship the clock)`
    expect(heard.split(firstSender), heard).toHaveLength(2)
    expect(heard.split(`about task ${label} · the index`), heard).toHaveLength(2)
    expect(heard.split(`in your conversation ${label} · the index.`), heard).toHaveLength(2)
    const name = /^From (.+?) \(conversation /m.exec(heard)?.[1] ?? ''
    expect(name).not.toBe('')
    const second = heard.slice(heard.indexOf('Message 2 of 2.'))
    expect(second).toContain(`From ${name} (conversation ${root}), about task ${label}`)
    expect(second).not.toContain('in your conversation')
    expect(second).toContain(`This conversation gave you ${label}.`)
    expect(second).toContain(`Your reply here doesn't reach ${name}:`)
  })
})
