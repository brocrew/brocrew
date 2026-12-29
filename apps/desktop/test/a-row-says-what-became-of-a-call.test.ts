import { MAYBE_CARRIED_OUT, NOT_CARRIED_OUT } from '@brobot2/shared/call-not-reached'
import type { TranscriptEvent } from '../src/shared/conversation-events'
import { describe, expect, it } from 'vitest'
import { sendReceipt, type SendFacts } from '../src/main/runtime/send-receipt'
import { applyEvent, type NoticeItem } from '../src/renderer/src/lib/transcript'
import {
  GIVE_MARK,
  outgoingStateWord,
  WORK_MARK,
  type OutgoingCardReading,
} from '../src/renderer/src/lib/outgoing-card'
import type { WorkEdge } from '../src/shared/who-called-whom'
import {
  cardFrom,
  CLAUDE,
  CODEX,
  edge,
  foldingWith,
  inventoryOf,
  OWNER,
  result,
  TITLE,
} from './lib/give-card-fixture'

/** The closed row of a give or a message says given or sent only when the call arrived. */

const TOOLS = ['give_work', 'message_agent', 'reply_to_parent', 'take_on_work']
const fold = foldingWith(applyEvent)
/** What the agent host answers, longer than a row keeps. */
const AWAY = `${NOT_CARRIED_OUT} It can be back in a minute or much later. ${'Go on without it. '.repeat(6)}`
const CUT_OFF = `${MAYBE_CARRIED_OUT} Once BroCrew is back, check before you repeat it. ${'Look first. '.repeat(6)}`
const cut = (text: string): string => (text.length > 200 ? `${text.slice(0, 200)}…` : text)

const call = (id: string, tool: string, naming = CLAUDE): TranscriptEvent =>
  ({
    type: 'tool_call',
    id,
    name: `${naming.prefix}brobot${naming.separator}${tool}`,
    summary: JSON.stringify(
      tool === 'message_agent'
        ? { agent: 'W1.2', text: 'Stop counting.' }
        : tool === 'reply_to_parent'
          ? { piece: 'W1.2', outcome: 'done', summary: 'Counted.' }
          : { profile: 'dev', title: TITLE, brief: 'Count the spoons.' },
    ),
  }) as TranscriptEvent

const refused = (tool: string, rail: string, text: string): TranscriptEvent =>
  ({
    type: 'tool_refused',
    tool,
    rail,
    permanence: 'permanent',
    retryable: false,
    remedy: null,
    told: { text, dropped: 0 },
  }) as TranscriptEvent

const given = (label = 'W1.2'): TranscriptEvent =>
  ({
    type: 'work_sent',
    as: 'given',
    piece: `work_${label}`,
    label,
    title: TITLE,
    brief: 'Count the spoons.',
    to: OWNER,
  }) as TranscriptEvent

const card = (events: readonly TranscriptEvent[], id = 'c1', naming = CLAUDE) =>
  cardFrom(fold([inventoryOf(TOOLS, naming), ...events]), id, null)

const row = (one: OutgoingCardReading) => [one.mark, outgoingStateWord(one)]
const lines = (events: readonly TranscriptEvent[]): NoticeItem[] =>
  fold([inventoryOf(TOOLS), ...events]).items.filter(
    (item): item is NoticeItem & (typeof item & { kind: 'notice' }) => item.kind === 'notice',
  )

const NO_TITLE = 'Not sent: a new conversation needs conversation_title, naming the job.'
const LINK_BROKE =
  'Not sent: the link to that server broke while this was being sent, so it may have arrived. Look at the conversation before you send it again.'

describe('a call that never reached BroCrew, or whose answer was lost', () => {
  it.each([
    ['Claude', CLAUDE],
    ['Codex', CODEX],
  ])('says so for each tool: %s', (_, naming) => {
    const said = (tool: string, answer: string) =>
      row(card([call('c1', tool, naming), result('c1', cut(answer))], 'c1', naming))
    expect(said('give_work', AWAY)).toEqual([WORK_MARK, 'not given'])
    expect(said('give_work', CUT_OFF)).toEqual([WORK_MARK, 'maybe given'])
    expect(said('message_agent', AWAY)[1]).toBe('not sent')
    expect(said('message_agent', CUT_OFF)[1]).toBe('maybe sent')
    expect(said('reply_to_parent', AWAY)[1]).toBe('not sent')
    expect(said('take_on_work', AWAY)[1]).toBe('not taken on')
  })

  it('keeps what the agent was told on the opened row', () => {
    expect(card([call('c1', 'give_work'), result('c1', cut(AWAY))]).receipt).toBe(cut(AWAY))
    expect(card([call('c1', 'give_work'), result('c1', cut(CUT_OFF))]).receipt).toBe(cut(CUT_OFF))
  })

  it('a give whose answer was lost says maybe: a recorded give of that title may be another', () => {
    const gave = card([call('c1', 'give_work'), given(), result('c1', cut(CUT_OFF))])
    expect(row(gave)).toEqual([WORK_MARK, 'maybe given'])
    expect(gave.receipt).toBe(cut(CUT_OFF))
    expect(gave.where).toBeNull()
  })

  it('a recorded message says it arrived, though its answer was lost', () => {
    const sent = card([
      call('c1', 'message_agent'),
      { type: 'message_sent', to: 'W1.2', toProfile: 'dev', delivery: 'sent' } as TranscriptEvent,
      result('c1', cut(CUT_OFF)),
    ])
    expect(outgoingStateWord(sent)).toBe('sent')
  })
})

describe('a call BroCrew refused', () => {
  it.each([
    ['give_work', 'not given'],
    ['message_agent', 'not sent'],
  ])('%s says so on its row, and no second line names the rail', (tool, word) => {
    const events = [
      call('c1', tool),
      refused(tool, 'malformed-request', NO_TITLE),
      result('c1', NO_TITLE),
    ]
    expect(outgoingStateWord(card(events))).toBe(word)
    expect(card(events).receipt).toBe(NO_TITLE)
    expect(lines(events)).toEqual([])
  })

  it('takes the line away for each of several refused in the same words', () => {
    const three = ['c1', 'c2', 'c3']
    const events = [
      ...three.map((id) => call(id, 'give_work')),
      ...three.map(() => refused('give_work', 'conversation-title-needed', NO_TITLE)),
      ...three.map((id) => result(id, NO_TITLE)),
    ]
    expect(three.map((id) => outgoingStateWord(card(events, id)))).toEqual(
      three.map(() => 'not given'),
    )
    expect(lines(events)).toEqual([])
  })

  it('does not say "not sent" of a message that may have arrived', () => {
    const one = card([
      call('c1', 'message_agent'),
      refused('message_agent', 'that-server-may-have-it', LINK_BROKE),
      result('c1', LINK_BROKE),
    ])
    expect(outgoingStateWord(one)).toBe('maybe sent')
    expect(one.receipt).toBe(LINK_BROKE)
  })
})

describe('work that arrived, in the words BroCrew answers with', () => {
  const said = (state: SendFacts['state']): string =>
    sendReceipt(
      {
        recorded: { kind: 'task', id: 'work_W1.2', taskLabel: 'W1.2' },
        to: OWNER,
        state,
        profile: 'dev',
        targetKind: 'new',
        attachments: [],
      },
      {
        firstTaskOf: () => ({ label: 'W1.2' }),
        conversationTitle: () => null,
        defaultConversationTitle: () => 'Spoons',
        conversationBinding: () => null,
        agentIdentityNameById: () => null,
      },
      false,
    ).said
  const gave = (answer: string, now: Partial<WorkEdge> | null = { briefHandedOver: true }) =>
    cardFrom(
      fold([inventoryOf(TOOLS), call('c1', 'give_work'), given(), result('c1', cut(answer))]),
      'c1',
      now === null ? null : [{ ...edge('W1.2', 'work_W1.2'), ...now }],
    )

  it('says given, or that it waits, and keeps the whole brief it recorded', () => {
    const straight = gave(said({ kind: 'started' }))
    expect(row(straight)).toEqual([GIVE_MARK, 'given'])
    expect(straight).toMatchObject({ piece: 'W1.2', receipt: null, body: 'Count the spoons.' })
    expect(straight.where?.conversation).toBe(OWNER)
  })

  it('says held only while the work still waits, and given once it has gone out', () => {
    const held = said({ kind: 'queued', behind: 1 })
    expect(row(gave(held, { state: 'waiting' }))).toEqual([GIVE_MARK, 'held'])
    for (const state of ['working', 'stalled', 'answered', 'closed', 'withdrawn'] as const)
      expect(row(gave(held, { state, briefHandedOver: true }))).toEqual([GIVE_MARK, 'given'])
  })

  it.each(['closed', 'withdrawn'] as const)('says not given of held work %s first', (state) => {
    expect(row(gave(said({ kind: 'queued', behind: 1 }), { state }))).toEqual([
      WORK_MARK,
      'not given',
    ])
  })

  it('claims neither after a restart while held, nor before the work is read', () => {
    const held = said({ kind: 'queued', behind: 1 })
    for (const now of [{ state: 'stalled' as const }, null])
      expect(row(gave(held, now))).toEqual([GIVE_MARK, ''])
  })

  it('prints why, where the work is recorded but could not start', () => {
    const cause = { code: 'could-not-start', reason: 'It is not signed in.' } as const
    const stuck = gave(said({ kind: 'cannot-run', cause }))
    expect(stuck.mark).toBe(GIVE_MARK)
    expect(stuck.receipt).toContain('could not start')
  })

  it('still says gave work of an answer in words it does not know', () => {
    const unread = card([call('c1', 'give_work'), result('c1', 'W1.2 is on its way to Ayo.')])
    expect(unread.mark).toBe(GIVE_MARK)
    expect(unread.receipt).toBe('W1.2 is on its way to Ayo.')
  })

  it('reads the older words of rows from before 19 November 2026', () => {
    for (const older of [
      'W1.2 given to Ayo (dev); it went to Ayo straight away.',
      'Task W1.2 sent to dev at conversation W1.2 · Spoons.',
    ])
      expect(row(gave(older))).toEqual([GIVE_MARK, 'given'])
  })
})
