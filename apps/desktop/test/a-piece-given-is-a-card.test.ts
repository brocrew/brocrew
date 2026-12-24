import type { TranscriptEvent } from '../src/shared/conversation-events'
import { describe, expect, it } from 'vitest'
import { applyEvent } from '../src/renderer/src/lib/transcript'
import { joinsARun } from '../src/renderer/src/lib/tool-runs'
import {
  A_HANDLE_READ_ALOUD,
  AN_UNNAMED_RECIPIENT,
  GIVE_MARK,
  outgoingCard,
  type OutgoingCardReading,
  type OutgoingCardWords,
} from '../src/renderer/src/lib/outgoing-card'
import {
  CLAUDE,
  CODEX,
  inventoryOf,
  OWNER,
  result,
  edge,
  IDS,
  foldingWith,
  tool,
  cardFrom,
} from './lib/give-card-fixture'

const inventory = (naming = CLAUDE) => inventoryOf(['give_work'], naming)

const call = (id: string, args: Record<string, unknown>, name = 'mcp__brobot__give_work') =>
  ({ type: 'tool_call', id, name, summary: JSON.stringify(args) }) as TranscriptEvent

const WITH_THE_REST =
  'with whatever else is held for it, oldest first (a person’s command goes on its own)'

/** ⚑ The receipt as `give_work` writes it — its own template, with these values put in. */
const receipt = (label: string, name: string, profile: string, held = false) =>
  `${label} given to ${name} (${profile})${
    held
      ? `; it is held until ${name} is free, then goes out ${WITH_THE_REST}`
      : `; it went to ${name} straight away`
  }.`

/** ⚑ A piece this conversation gave to another agent, in another conversation. */
const ELSEWHERE = 'sess_7a1c2e3f-4b5d-4e6f-8a9b-0c1d2e3f4a5c'

/**
 * ⚑ The cast's reading of the work this conversation gave out — the two pieces §3 gives, to Ayo.
 * ⛔ **And, FIRST, one it gave somebody else**, so a card that pressed any edge but the one its
 * receipt names would open the wrong conversation.
 */
const GAVE_OUT = [
  edge('W1.1', 'work_W1.1', ELSEWHERE),
  edge('W1.2', 'work_W1.2'),
  edge('W1.2.3', 'work_W1.2.3'),
]

const ARGS = {
  definition_of_done: 'The requested result and its checks are recorded.',
  profile: 'dev',
  title: 'Make the rail say what the card says',
  brief: 'The rail and the card disagree about an agent. Find why and make them agree.',
}

/** The same pieces while their briefs still wait to go out. */
const STILL_WAITING = GAVE_OUT.map((one) => ({ ...one, state: 'waiting' as const }))

const fold = foldingWith(applyEvent)

const cardOf = (
  events: readonly TranscriptEvent[],
  callId = 'c1',
  held: ReadonlySet<string> | null = new Set(),
  gaveOut = GAVE_OUT,
): OutgoingCardReading => cardFrom(fold(events), callId, gaveOut, held)

describe('§2 · the call is recognised and leaves the tool run', () => {
  it('🔴 on Claude and on Codex, by the names the session was handed', () => {
    for (const [naming, name] of [
      [CLAUDE, 'mcp__brobot__give_work'],
      [CODEX, 'brobot__give_work'],
    ] as const) {
      const item = tool(fold([inventory(naming), call('c1', ARGS, name)]), 'c1')
      expect(item.outgoing).toEqual({ tool: 'give_work', given: null })
      expect(joinsARun(item)).toBe(false)
    }
  })

  it('⛔ THE CONTROL — a session never told its tools’ names draws the tool row', () => {
    const item = tool(fold([call('c1', ARGS), result('c1', receipt('W1.2', 'Ayo', 'dev'))]), 'c1')
    expect(item.outgoing).toBeUndefined()
    expect(joinsARun(item)).toBe(true)
  })
})

describe('§3 · the card’s words', () => {
  it('🔴 sent — to Ayo, W1.2, work, the title, the brief, and the press to Ayo’s conversation', () => {
    const card = cardOf([
      inventory(),
      call('c1', ARGS),
      result('c1', receipt('W1.2', 'Ayo', 'dev')),
    ])
    expect(card).toMatchObject({
      tool: 'give_work',
      recipient: 'Ayo',
      mark: GIVE_MARK,
      state: 'sent',
      piece: 'W1.2',
      title: ARGS.title,
      body: ARGS.brief,
      bodyIsCut: false,
      receipt: null,
    })
    expect(card.where).toMatchObject({ conversation: OWNER, held: false })
  })

  it('keeps sent and held worker receipts readable without a recorded give row', () => {
    for (const held of [false, true]) {
      const card = cardOf(
        [
          inventory(),
          call('c1', ARGS),
          result('c1', `${receipt('W1.2', 'Ayo', 'dev', held)} Worker: dev (2).`),
        ],
        'c1',
        held ? new Set([OWNER]) : new Set(),
        held ? STILL_WAITING : GAVE_OUT,
      )
      expect(card).toMatchObject({
        state: held ? 'held' : 'sent',
        piece: 'W1.2',
        receipt: null,
        where: { conversation: OWNER, held },
      })
    }
  })

  it('🔴 held — the receipt says it waits for Ayo to be free', () => {
    const card = cardOf(
      [inventory(), call('c1', ARGS), result('c1', receipt('W1.2.3', 'Ayo', 'dev', true))],
      'c1',
      new Set(),
      STILL_WAITING,
    )
    expect(card.state).toBe('held')
    expect(card.piece).toBe('W1.2.3')
    expect(card.where?.conversation).toBe(OWNER)
  })

  it('🔴 a brief the 200-character bound cut says it was cut', () => {
    const long = JSON.stringify({ ...ARGS, brief: 'x'.repeat(400) })
    const cut = `${long.slice(0, 200)}…`
    const state = fold([
      inventory(),
      {
        type: 'tool_call',
        id: 'c1',
        name: 'mcp__brobot__give_work',
        summary: cut,
      } as TranscriptEvent,
    ])
    const item = tool(state, 'c1')
    const card = outgoingCard(item, item.outgoing as OutgoingCardWords, IDS, new Set())
    expect(card.state).toBe('sending')
    expect(card.title).toBe(ARGS.title)
    expect(card.bodyIsCut).toBe(true)
    expect(card.body).toMatch(/^x+$/)
  })

  it('⛔ a refusal prints its receipt, and names no label and no conversation', () => {
    const card = cardOf([
      inventory(),
      call('c1', ARGS),
      result('c1', `refused (no-such-profile): no agent is called dev; ${OWNER} was not asked`),
    ])
    expect(card.state).toBe('not-done')
    expect(card.piece).toBeNull()
    expect(card.where).toBeNull()
    expect(card.receipt).toBe(
      `refused (no-such-profile): no agent is called dev; ${A_HANDLE_READ_ALOUD} was not asked`,
    )
  })

  it('⛔ a call that errored is failed, and one the run ended before its answer did not finish', () => {
    expect(cardOf([inventory(), call('c1', ARGS), result('c1', 'denied', false)]).state).toBe(
      'failed',
    )
    const ended = fold([inventory(), call('c1', ARGS)])
    const item = tool(ended, 'c1')
    expect(
      outgoingCard({ ...item, unfinished: true }, item.outgoing as OutgoingCardWords, IDS, null)
        .state,
    ).toBe('did-not-finish')
  })

  it('⛔ a receipt cut before it said how it went is printed, never read as sent', () => {
    const cut = `${receipt('W1.2', 'Ayo', 'dev').slice(0, 30)}…`
    const card = cardOf([inventory(), call('c1', ARGS), result('c1', cut)])
    expect(card.state).toBe('answered')
    expect(card.piece).toBeNull()
    expect(card.receipt).toBe(cut)
  })

  it('⛔ a label the product never spells is not read as one', () => {
    const card = cardOf([inventory(), call('c1', ARGS), result('c1', receipt('W01', 'Ayo', 'dev'))])
    expect(card.state).toBe('answered')
    expect(card.piece).toBeNull()
  })

  it('⛔ a call that names nobody is to another agent — never BroBot', () => {
    const card = cardOf([inventory(), call('c1', { title: 't', brief: 'b' })])
    expect(card.recipient).toBe(AN_UNNAMED_RECIPIENT)
  })
})
