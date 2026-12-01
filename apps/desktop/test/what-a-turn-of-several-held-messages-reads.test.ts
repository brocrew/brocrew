import type { HandedPath } from '../src/shared/attachment-contracts'
import type { PersistedEventInfo, TranscriptEvent } from '../src/shared/conversation-events'
import type { UserTurnEvent } from '../src/shared/human-answer-contracts'
import type { PieceRow } from '../src/shared/task-contracts'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { aTurnOfSeveral } from '../src/main/runtime/turn-origin'
import { applyEvent, createTranscript } from '../src/renderer/src/lib/transcript'
import { exchangePreviewLines, whatATurnDelivered } from '../src/shared/last-exchange'
import { theMessagesOf } from '../src/shared/runtime-ipc'
import { derivePieces } from '../src/shared/tasks'
import { theDriveOfTheTurn } from '../src/shared/piece-fold'
import { TheApp, callFull, callOn, waitFor } from './held-messages-fixture'

// The pure readers are checked with no host; the flush and the doors run a real host over a real
// ledger, with a provider double that echoes what it was handed.

let ordinal = 0
let clock = 5_000_000

const row = (event: TranscriptEvent): PersistedEventInfo => ({
  ordinal: ordinal++,
  at: (clock += 1_000),
  event,
})

const aPiece = (piece: string, label: string): TranscriptEvent => ({
  type: 'work_given',
  piece,
  label,
  parent: 'work_root',
  givenBy: 'sess_brobot',
  title: `the ${label}`,
  brief: `do ${label}`,
})
const FIRST = aPiece('work_first', 'W1.1')
const SECOND = aPiece('work_second', 'W1.2')
const working: TranscriptEvent = { type: 'status', state: 'working' }
const idle: TranscriptEvent = { type: 'status', state: 'idle' }
const turnEnds: TranscriptEvent = { type: 'turn', state: 'completed' }
const aTurnOpens = (text: string): TranscriptEvent => ({ type: 'user_turn', text })
// ⚑ **F097 · the giver's note, for the folds below that end a turn**: one a person's own words
// opened would leave the work waiting on them at its end, and those are about what drives what, not
// about who wrote.
const theGiversNoteOpens = (text: string): TranscriptEvent => ({
  type: 'user_turn',
  text,
  attribution: 'app_authored',
  relayedFrom: 'sess_brobot',
  says: 'note',
})

/** ⚑ The pieces a conversation's ledger folds to, in the order they were given. */
const theRows = (entries: TranscriptEvent[]): readonly PieceRow[] => {
  ordinal = 0
  clock = 5_000_000
  return derivePieces('sess_ayo', entries.map(row))
}
const theRowOf = (entries: TranscriptEvent[], piece: string): PieceRow => {
  const found = theRows(entries).find((one) => one.piece === piece)
  if (found === undefined) throw new Error(`no piece ${piece} was folded`)
  return found
}

describe('D-027 · the turn of several, read with no host', () => {
  it('§1 · a turn of several opens with a lead and numbers each message, the app’s own marked as the app’s', () => {
    const three = aTurnOfSeveral([
      { words: 'W1', theAppWroteIt: false },
      { words: 'W2', theAppWroteIt: true },
      { words: 'W3', theAppWroteIt: false },
    ])
    expect(three).toBe(
      '3 messages were held for you and are delivered together in this turn, in the order they were held.' +
        '\n\nMessage 1 of 3.\n\nW1' +
        '\n\nMessage 2 of 3, written by this app.\n\nW2' +
        '\n\nMessage 3 of 3.\n\nW3',
    )
    // ⚑ The app's own words are marked ONCE, on the message that is the app's: a heading that marks
    // every message, or none, fails one of the two.
    expect(three.split(', written by this app')).toHaveLength(2)
    expect(three.indexOf(', written by this app')).toBeGreaterThan(three.indexOf('Message 2 of 3'))
    expect(three.indexOf(', written by this app')).toBeLessThan(three.indexOf('Message 3 of 3'))

    // ⚑ The control, one message fewer and nothing the app's: the lead counts what it was handed,
    // and no heading says anyone but its sender wrote it.
    const two = aTurnOfSeveral([
      { words: 'first words', theAppWroteIt: false },
      { words: 'second words', theAppWroteIt: false },
    ])
    expect(two.startsWith('2 messages were held for you')).toBe(true)
    expect(two.endsWith('Message 2 of 2.\n\nsecond words')).toBe(true)
    expect(two).not.toContain('written by this app')
    // ⚑ Held order is the order of the words.
    expect(two.indexOf('first words')).toBeGreaterThan(-1)
    expect(two.indexOf('first words')).toBeLessThan(two.indexOf('second words'))
  })

  it('§2 · a plain turn is its own one message, a turn with parts is its parts, and a row whose parts do not read is none', () => {
    const aTurn = (parts?: unknown): UserTurnEvent =>
      ({ type: 'user_turn', text: 't', ...(parts === undefined ? {} : { parts }) }) as UserTurnEvent

    // ⚑ A turn with no `parts` key reads as itself, and as the one message it is.
    const plain = aTurn()
    expect(theMessagesOf(plain)).toHaveLength(1)
    expect(theMessagesOf(plain)[0]).toBe(plain)

    // ⚑ A turn with parts is its parts, in order — and never the turn, whose top level is no message.
    const two = [{ text: 'a' }, { text: 'b' }]
    const together = aTurn(two)
    expect(theMessagesOf(together)).toEqual(two)
    expect(theMessagesOf(together)).not.toContain(together)

    // ⛔ The key present and nothing in it that reads is NONE. Never the turn itself, which would
    // read as the person's words (413's default).
    expect(theMessagesOf(aTurn([]))).toEqual([])
    for (const junk of ['x', {}, null]) {
      expect(theMessagesOf(aTurn(junk)), JSON.stringify(junk)).toEqual([])
    }
    expect(theMessagesOf(aTurn([null, 'a', 7, {}, { text: 5 }, { text: 'ok' }]))).toEqual([
      { text: 'ok' },
    ])
  })

  it('§3 · a turn drives one piece only when every message in it names that one', () => {
    // ⚑ Every message names the one piece — by the brief's own `piece` or by the piece it `drives`.
    expect(theDriveOfTheTurn([{ piece: 'work_1' }, { drives: 'work_1' }])).toBe('work_1')
    // ⚑ A turn of one answers what the one message answers.
    expect(theDriveOfTheTurn([{ drives: 'work_2' }])).toBe('work_2')
    // ⛔ Two pieces: the turn is about neither. One message naming none: it drives every open piece,
    // and a turn that does is about no one piece. And no message at all names nothing.
    expect(theDriveOfTheTurn([{ piece: 'work_1' }, { piece: 'work_2' }])).toBeNull()
    expect(theDriveOfTheTurn([{ piece: 'work_1' }, {}])).toBeNull()
    expect(theDriveOfTheTurn([])).toBeNull()
  })

  it('§4a · a turn of several drives what each of its messages drives, and a row whose parts none read drives every open piece', () => {
    const aTurnThatEnded = [FIRST, SECOND, working, theGiversNoteOpens('start'), turnEnds, idle]
    // ⚑ The premise: both pieces read stalled, their turn having ended with them open.
    for (const piece of ['work_first', 'work_second']) {
      expect(theRowOf(aTurnThatEnded, piece)).toMatchObject({
        state: 'stalled',
        stalledBecause: 'turn_ended',
      })
    }

    // ⚑ A turn of two messages that both drive the first piece drives it, and only it.
    const together = [
      ...aTurnThatEnded,
      working,
      {
        type: 'user_turn',
        text: 'a\n\nb',
        parts: [
          { text: 'a', drives: 'work_first' },
          { text: 'b', drives: 'work_first' },
        ],
      } as TranscriptEvent,
    ]
    expect(theRowOf(together, 'work_first')).toMatchObject({
      state: 'working',
      stalledBecause: null,
    })
    expect(theRowOf(together, 'work_second')).toMatchObject({
      state: 'stalled',
      stalledBecause: 'turn_ended',
    })

    // ⚑ The paired positive: a turn of ONE message that drives the first piece reads the same, so the
    // parts arm and the plain arm agree about what drove what.
    const alone = [
      ...aTurnThatEnded,
      working,
      { type: 'user_turn', text: 'a', drives: 'work_first' } as TranscriptEvent,
    ]
    expect(theRows(alone).map((one) => [one.piece, one.state])).toEqual(
      theRows(together).map((one) => [one.piece, one.state]),
    )

    // ⛔ A row whose parts none read names no piece, so it drives every open piece — as a turn that
    // names none does — and never only the first.
    const none = [
      ...aTurnThatEnded,
      working,
      { type: 'user_turn', text: 'x\n\ny', parts: [] } as TranscriptEvent,
    ]
    expect(theRows(none).map((one) => one.state)).toEqual(['working', 'working'])
  })

  it('§4b · messages sent together let go of nothing before the turn that carries them — and a message that is not sent still does', () => {
    const queued = (messageId: string, drives: string): TranscriptEvent =>
      ({
        type: 'message_queued',
        messageId,
        kind: 'notice',
        text: `n-${messageId}`,
        drives,
      }) as TranscriptEvent
    const ended = (messageId: string, reason: 'sent' | 'retracted'): TranscriptEvent =>
      ({
        type: 'message_unqueued',
        messageId,
        reason,
        text: `n-${messageId}`,
      }) as TranscriptEvent
    const bothWaiting = [
      FIRST,
      SECOND,
      working,
      theGiversNoteOpens('start'),
      queued('m1', 'work_first'),
      queued('m2', 'work_second'),
      turnEnds,
      idle,
    ]
    const states = (entries: TranscriptEvent[]): string[] =>
      theRows(entries).map((one) => `${one.state}/${one.stalledBecause ?? 'none'}`)

    // ⚑ Both messages wait: each piece is held for the one that will drive it, and reads working.
    expect(states(bothWaiting)).toEqual(['working/none', 'working/none'])
    // ⛔ One of them is SENT: it lets go of nothing — the turn that carries it also carries the other,
    // and the pieces are still the queue's.
    expect(states([...bothWaiting, ended('m1', 'sent')])).toEqual(['working/none', 'working/none'])
    expect(states([...bothWaiting, ended('m1', 'sent'), ended('m2', 'sent')])).toEqual([
      'working/none',
      'working/none',
    ])
    // ⚑ …and the one turn that delivers both drives both, and its own end stalls them.
    const delivered = [
      ...bothWaiting,
      ended('m1', 'sent'),
      ended('m2', 'sent'),
      working,
      {
        type: 'user_turn',
        text: 'n-m1\n\nn-m2',
        // ⚑ **F097** — the giver's notes, as they were held: no person wrote them.
        parts: [
          {
            text: 'n-m1',
            drives: 'work_first',
            attribution: 'app_authored',
            relayedFrom: 'sess_brobot',
            says: 'note',
          },
          {
            text: 'n-m2',
            drives: 'work_second',
            attribution: 'app_authored',
            relayedFrom: 'sess_brobot',
            says: 'note',
          },
        ],
      } as TranscriptEvent,
    ]
    expect(states(delivered)).toEqual(['working/none', 'working/none'])
    expect(states([...delivered, turnEnds, idle])).toEqual([
      'stalled/turn_ended',
      'stalled/turn_ended',
    ])

    // ⛔ The control, on the same prefix: a message that is NOT sent still lets go. The first
    // message is taken back while the second waits, so nothing waiting drives the first piece, and it
    // stalls on the turn that ended with it; the second is still the queue's.
    expect(states([...bothWaiting, ended('m1', 'retracted')])).toEqual([
      'stalled/turn_ended',
      'working/none',
    ])
  })

  it('§6a · the window draws one item per message, each by its own sender, and counts one turn', () => {
    const state = createTranscript()
    applyEvent(state, {
      type: 'user_turn',
      text: 'one\n\ntwo\n\nthree',
      parts: [
        { text: 'one' },
        {
          text: 'two',
          attribution: 'app_authored',
          relayedFrom: 'sess_ada',
          relayedFromProfile: 'ada',
          says: 'note',
        },
        { text: 'three', attribution: 'app_authored', appNotice: 'a-piece-closed' },
      ],
    } as TranscriptEvent)

    // ⚑ Presence first: three items, each of the kind its own authorship picks.
    expect(state.items.map((item) => item.kind)).toEqual(['user', 'relayed', 'appNotice'])
    expect(state.items.map((item) => ('text' in item ? item.text : null))).toEqual([
      'one',
      'two',
      'three',
    ])
    const relayed = state.items[1]
    expect(relayed).toMatchObject({ kind: 'relayed', relayedFromProfile: 'ada', says: 'note' })
    // ⚑ One prompt, one turn: the Changes pane's axis moves by one for the whole delivery.
    expect(state.changes.turn).toBe(1)

    // ⚑ A part that carries attachments draws them on its own item, and on no other.
    const withFiles = createTranscript()
    const file: HandedPath = { path: '/tmp/a.md', kind: 'file', outsideCwd: false }
    applyEvent(withFiles, {
      type: 'user_turn',
      text: 'with\n\nwithout',
      parts: [{ text: 'with', attachments: [file] }, { text: 'without' }],
    } as TranscriptEvent)
    const [first, second] = withFiles.items
    expect(first).toMatchObject({ kind: 'user', attachments: [file] })
    expect(second?.kind).toBe('user')
    expect(second).not.toHaveProperty('attachments')

    // ⚑ The paired positive: a plain turn is one `user` item and one turn, and two plain turns are
    // two — so the 1 above is the rule and not an accident of counting.
    const plain = createTranscript()
    applyEvent(plain, aTurnOpens('solo'))
    expect(plain.items.map((item) => item.kind)).toEqual(['user'])
    expect(plain.changes.turn).toBe(1)
    applyEvent(plain, aTurnOpens('and another'))
    expect(plain.changes.turn).toBe(2)
  })

  it('§6b · a row whose parts none read is drawn as the app’s own words — never as the person’s — and the raw line says how many', () => {
    const unread = createTranscript()
    applyEvent(unread, { type: 'user_turn', text: 'x\n\ny', parts: [] } as TranscriptEvent)
    // ⚑ Drawn, as the app's turn; and never as "You".
    expect(unread.items.map((item) => item.kind)).toEqual(['continuation'])
    expect(unread.items[0]).toMatchObject({ text: 'x\n\ny' })
    expect(unread.items.some((item) => item.kind === 'user')).toBe(false)
    expect(unread.changes.turn).toBe(1)

    // ⚑ The paired positive: the same words with NO `parts` key are the person's.
    const person = createTranscript()
    applyEvent(person, aTurnOpens('x\n\ny'))
    expect(person.items.map((item) => item.kind)).toEqual(['user'])
  })
})

describe('D-027 · what a ledger and the agents’ doors say of a turn of several', () => {
  let app: TheApp

  beforeEach(() => {
    app = new TheApp()
  })

  afterEach(async () => {
    await app.dispose()
  })

  it('§5 · a stored turn’s parts are replayed as bounded parts: only a part’s own keys survive, junk is dropped, the key stays, and at most 64 are read', async () => {
    const { sessionId: id } = await app.host.createSession(
      { provider: 'claude', approvalMode: 'ask', cwd: app.root },
      app.window,
    )
    // ⚠️ Closed first: a live session appends rows of its own, and a planted ordinal is the ledger's.
    await app.host.close(id, app.window)
    const plant = (payload: object): void => app.plant(id, 'user_turn', JSON.stringify(payload))
    const marker = (text: string): boolean => app.turns(id).some((turn) => turn.text === text)

    plant({
      type: 'user_turn',
      text: 'one\n\ntwo',
      parts: [
        { text: 'one', secret: 'drop me' },
        null,
        7,
        'x',
        { text: 5 },
        {},
        {
          text: 'two',
          attribution: 'app_authored',
          relayedFrom: 'sess_ada',
          relayedFromProfile: 'a/b',
          says: 'note',
        },
      ],
    })
    plant({ type: 'user_turn', text: 'x\n\ny', parts: ['x', 7] })
    plant({
      type: 'user_turn',
      text: 'many',
      parts: Array.from({ length: 70 }, (_, index) => ({ text: `p${String(index)}` })),
    })
    plant({ type: 'user_turn', text: 'solo' })
    plant({
      type: 'user_turn',
      text: 'ada',
      parts: [
        {
          text: 'ada',
          attribution: 'app_authored',
          relayedFrom: 'sess_ada',
          relayedFromProfile: 'ada',
          says: 'note',
        },
      ],
    })
    // ⚑ Presence first: all five planted rows were replayed, by their words.
    for (const text of ['one\n\ntwo', 'x\n\ny', 'many', 'solo', 'ada'])
      expect(marker(text)).toBe(true)
    const replayed = (text: string): UserTurnEvent => {
      const found = app.turns(id).find((turn) => turn.text === text)
      if (found === undefined) throw new Error(`no turn ${text}`)
      return found
    }

    // ⛔ Each part is BUILT from the part's own keys: a stray key is gone, junk entries are gone, and an
    // identity that is not a path segment is dropped as a row's own would be.
    expect(replayed('one\n\ntwo').parts).toEqual([
      { text: 'one' },
      { text: 'two', attribution: 'app_authored', relayedFrom: 'sess_ada', says: 'note' },
    ])
    expect(JSON.stringify(replayed('one\n\ntwo'))).not.toContain('secret')

    // ⛔ Nothing in `parts` reads: the key STAYS, empty, so the row is never the person's — and the one
    // reader of a turn's messages says none.
    const unread = replayed('x\n\ny')
    expect(unread).toHaveProperty('parts')
    expect(unread.parts).toEqual([])
    expect(theMessagesOf(unread)).toEqual([])

    // ⚑ At most 64 are read, the first 64.
    const many = replayed('many').parts ?? []
    expect(many).toHaveLength(64)
    expect(many[0]?.text).toBe('p0')
    expect(many.at(-1)?.text).toBe('p63')

    // ⚑ The paired positives: a turn of one replays untouched with no `parts` key, and a slug that IS a
    // path segment keeps its identity.
    expect(replayed('solo')).toEqual({ type: 'user_turn', text: 'solo' })
    expect(replayed('solo')).not.toHaveProperty('parts')
    expect(replayed('ada').parts).toEqual([
      {
        text: 'ada',
        attribution: 'app_authored',
        relayedFrom: 'sess_ada',
        relayedFromProfile: 'ada',
        says: 'note',
      },
    ])
  })

  /**
   * ⚑ A worker whose brief's turn is over, and a row planted as its last delivery: three messages that
   * came together — a person's, an agent's note, and this app's own notice.
   */
  const aWorkerThatWasHandedThree = async () => {
    const made = await app.aPmItsWorkerAndAPeer()
    const { pm, worker } = made
    await app.letTheTurnFinish(worker)
    await waitFor(() => app.rows(worker, 'turn').length === 1, 'the brief’s turn to end')
    await waitFor(
      () => app.rows(worker, 'status').at(-1)?.state === 'idle',
      'the worker to go idle',
    )
    // ⚠️ Stopped before the row is planted: a live conversation appends rows of its own, and a planted
    // ordinal is the ledger's.
    await app.host.close(worker, app.window)
    app.plant(
      worker,
      'user_turn',
      JSON.stringify({
        type: 'user_turn',
        text: 'A\n\nB\n\nC',
        parts: [
          { text: 'A' },
          {
            text: 'B',
            attribution: 'app_authored',
            relayedFrom: pm.id,
            relayedFromProfile: 'pm',
            says: 'note',
          },
          { text: 'C', attribution: 'app_authored', appNotice: 'a-piece-closed' },
        ],
      }),
    )
    return made
  }

  it('§7a · the last exchange reads the last message with the ones that came with it, oldest first — and a turn of one has no cameWith', async () => {
    const { pm, worker } = await aWorkerThatWasHandedThree()
    const together = {
      from: { is: 'this-app', carrying: null },
      words: { text: 'C', clipped: false },
      cameWith: [
        { from: { is: 'a-person' }, words: { text: 'A', clipped: false } },
        {
          from: { is: 'an-agent', conversation: pm.id, profile: 'pm' },
          words: { text: 'B', clipped: false },
        },
      ],
    }
    expect(app.store.lastExchange(worker).received).toEqual(together)
    // ⚑ The transcript's newest turn reads the same value, off the same row.
    const turns = app.store.transcript(worker, { back: 1, search: null }).turns
    const newest = turns.at(-1)
    expect(newest !== undefined && 'received' in newest ? newest.received : null).toEqual(together)

    // ⛔ A turn whose parts none read is `unreadable`, with its own words — never a person's.
    expect(whatATurnDelivered({ type: 'user_turn', text: 'x\n\ny', parts: [] })).toEqual({
      from: { is: 'unreadable' },
      words: { text: 'x\n\ny', clipped: false },
    })

    // ⚑ The paired positive: a plain turn planted after it is a person's, with no `cameWith` at all.
    app.plant(worker, 'user_turn', JSON.stringify({ type: 'user_turn', text: 'solo' }))
    const solo = app.store.lastExchange(worker).received
    expect(solo).toEqual({ from: { is: 'a-person' }, words: { text: 'solo', clipped: false } })
    expect(solo).not.toHaveProperty('cameWith')
  })

  it('§7b · read_transcript and list_tasks say the messages came together, each under its own sender; the stall preview says how many', async () => {
    const { pm, worker, label } = await aWorkerThatWasHandedThree()
    const name = app.host.whatToCallTheConversation(worker)
    const asked = { agent: worker, turns_back: 1 }
    const read = await callFull(pm.tools, 'read_transcript', asked)

    // ⚑ The words: the whole turn once, then each message under its own sender, oldest first.
    expect(read.text).toContain(
      `The last 3 messages ${name} received came together in one turn, oldest first:`,
    )
    const at = (needle: string | RegExp): number =>
      typeof needle === 'string' ? read.text.indexOf(needle) : read.text.search(needle)
    const person = at('From a person:\nA')
    const agent = at(/From [^\n]+:\nB\n/)
    const theApp = at('From this app:\nC')
    expect(person).toBeGreaterThan(-1)
    expect(agent).toBeGreaterThan(person)
    expect(theApp).toBeGreaterThan(agent)
    expect(read.text).toContain('Turn 1, 3 messages together, oldest first:')

    // ⚑ The structure: the last message, and the two that came with it.
    const together = {
      from: { kind: 'this-app' },
      text: 'C',
      came_with: [
        { from: { kind: 'a-person' }, text: 'A' },
        { from: { kind: 'an-agent', agent: pm.id }, text: 'B' },
      ],
    }
    const lastExchange = read.structured.last_exchange as { received: unknown }
    expect(lastExchange.received).toEqual(together)
    expect((read.structured.turns as { received: unknown }[])[0]?.received).toEqual(together)

    // ⚑ `list_tasks` reads the same exchange, off the piece, in the same shape.
    const task = await callOn(pm.tools, 'list_tasks', { piece: label })
    expect(task.label, JSON.stringify(task)).toBe(label)
    expect((task.last_exchange as { received: unknown }).received).toEqual(together)

    // ⚑ The stall preview says how many, and previews the last.
    const preview = exchangePreviewLines(
      'the worker',
      app.store.lastExchange(worker),
      (who) => who.conversation,
    )
    expect(preview[0]).toBe(
      'Its last turn answered 3 messages delivered together; the last was from this app, which wrote:',
    )
    expect(preview[1]).toBe('C')

    // ⚑ The paired positive: after a plain turn, the same readers say one message from a person.
    app.plant(worker, 'user_turn', JSON.stringify({ type: 'user_turn', text: 'solo' }))
    const plain = await callFull(pm.tools, 'read_transcript', asked)
    expect(plain.text).toContain(`The last message ${name} received came from a person:`)
    expect(plain.text).not.toContain('came together')
    const plainExchange = plain.structured.last_exchange as { received: Record<string, unknown> }
    expect(plainExchange.received).toEqual({ from: { kind: 'a-person' }, text: 'solo' })
    expect(plainExchange.received).not.toHaveProperty('came_with')
    expect(
      exchangePreviewLines(
        'the worker',
        app.store.lastExchange(worker),
        (who) => who.conversation,
      )[0],
    ).toBe('Its last turn answered a person, who wrote:')
  })
})
