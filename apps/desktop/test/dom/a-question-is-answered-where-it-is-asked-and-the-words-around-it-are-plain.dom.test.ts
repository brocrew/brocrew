import {
  said,
  settle,
  flat,
  typeInto,
  press,
  ASK,
  inventory,
  call,
  result,
  askedRow,
  routed,
  change,
  note,
  changePart,
  fold,
  readingIn,
  card,
  optionIn,
  PROMPT,
  choices,
  stubQuestionStorage,
  cleanupQuestionCard,
} from './question-card-fixture'

import { registerQuestionScrollCases } from './question-scroll-cases'
import type { AgentState } from '../../src/shared/agent-state-contracts'
import type { TranscriptEvent } from '../../src/shared/conversation-events'
import { expandAgentCards } from './harness'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { nextTick, reactive } from 'vue'
import ConversationPane from '../../src/renderer/src/components/ConversationPane.vue'
import SideRail from '../../src/renderer/src/components/SideRail.vue'
import { homeAttention } from '../../src/renderer/src/lib/home-attention'
import { type QuestionCardReading } from '../../src/renderer/src/lib/question-card'
import { markAnswerRefused } from '../../src/renderer/src/lib/transcript'
import { usageSays } from '../../src/renderer/src/lib/usage-limit'
import type { ProviderCondition, ProviderLimitMeaning } from '../../src/shared/provider-limit'
import type {
  ResumableSessionInfo,
  UnresumableSessionInfo,
  UserInputResponse,
} from '../../src/shared/runtime-ipc'
import { drawnReady, inkRects, lineCount } from './drawn'
import { mount, paneProps, record, unmountAll, visible, type Mounted } from './harness'

/**
 * **UI-008 to UI-011, the words around a question and the places it is answered — the half of the
 * stretch the frontend's re-aimed tests do not pin.** The frontend writes no new tests (its rule
 * since 2026-10-01), so what UI-009 built (one card, `QuestionCard`, drawn on the asker's page and on
 * *Waiting on you*), what UI-009 said plainly (a usage limit, the page's intro), what UI-010 stopped
 * saying (a count on *Jump to latest*) and what the rail says when it cannot read its list stand
 * here, each measured where a person meets it.
 *
 *  1. **the rail**: its error line leads with what could not be read, and an open section's chevron
 *     points down where a folded one's does not (the cascade, not a class name);
 *  2. **the card on the asker's page**: a press on a question asked of a person answers it through
 *     the pane, one asked of an agent presses nothing, and the typed words outlive a remount;
 *  3. **the card's own rules**: the box and Enter, one press or several parts, several choices, a
 *     secret part, a part with no id, the in-flight word, and the fold at four lines;
 *  4. **the card on *Waiting on you***: the host's words when an answer is not taken, one press at a
 *     time, a press forgotten with its row, the choices alone where the window holds no words;
 *  5. **the ledger under the card**: a decision settles it, a refusal leaves it open, a closing note
 *     takes its presses away, and the call is found by its request id;
 *  6. **plain words**: a usage limit, and the page's intro for one item and for several;
 *  7. **the pill**: *Jump to latest* is offered to a reader who scrolled up a window that still
 *     holds the tail, a short page does not page back on its own scroll, and lines arriving below a
 *     reader who is no longer following bring the pill.
 *
 * Every negative below is paired with a reading of the same mount one fact over: a card with no box
 * beside the one that has it, a press that goes nowhere beside the one that answers, a pill that is
 * absent at the end beside the same pill after a scroll. A real engine, because a chevron's angle
 * and a clamp's four lines are what the cascade paints, and a scroll position is what a box holds.
 */

/** One animation frame, which is when a scroll event the engine queued is delivered. */
const frame = (): Promise<void> => new Promise((resolve) => requestAnimationFrame(() => resolve()))

const frames = async (count: number): Promise<void> => {
  for (let i = 0; i < count; i += 1) await frame()
  await nextTick()
}

/** A key pressed in a box; the event is returned so its `defaultPrevented` can be read. */
const keydown = (box: HTMLElement, init: KeyboardEventInit): KeyboardEvent => {
  const event = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init })
  box.dispatchEvent(event)
  return event
}

/** ⚑ This file's own `localStorage`, for the rail's fold (the dom project shares one origin). */
let storage: Storage

beforeEach(() => {
  storage = stubQuestionStorage()
})

afterEach(cleanupQuestionCard)

/* ------------------------------------------------------------------ 1 · the rail */

const NOW = Date.now()
const CWD = '/Users/alex/dev/brobot-2'
const MINUTE = 60_000

/** A conversation the host lists, run as `profileId`, last moved `minutesAgo`. */
const hostRow = (
  sessionId: string,
  profileId: string | null,
  minutesAgo: number,
  state: AgentState = { is: 'idle' },
): ResumableSessionInfo => ({
  sessionId,
  provider: 'claude',
  cwd: CWD,
  status: 'idle',
  state,
  named: null,
  approvalMode: 'ask',
  profileId,
  reasoningEffort: null,
  model: null,
  planMode: null,
  adoptedAt: null,
  hasTranscript: true,
  child: null,
  lastEnding: 'completed',
  updatedAt: NOW - minutesAgo * MINUTE,
  running: 'not-running',
  ref: { provider: 'claude', sessionId: `thread-${sessionId}`, cwd: CWD, rotation: 0 },
  resumeRefusal: null,
})

const BRO_NEW = hostRow('sess_bro_new', 'recipe-worker', 1)
const BRO_TYPED = hostRow('sess_bro_typed', 'BroBot', 3, { is: 'needs-you' })
const REVIEWER = hostRow('sess_rev', 'reviewer', 2, { is: 'needs-you' })

type RailApi = {
  runtime: {
    listResumable: () => Promise<ResumableSessionInfo[]>
    listUnresumable: () => Promise<UnresumableSessionInfo[]>
  }
}

/** The rail over what the host answers to *list resumable*, at the width it ships at. */
async function rail(read: () => Promise<ResumableSessionInfo[]>): Promise<Mounted> {
  ;(window as unknown as { api?: RailApi }).api = {
    runtime: { listResumable: read, listUnresumable: () => Promise.resolve([]) },
  }
  const m = mount(
    SideRail,
    { open: [], activeId: null, place: null },
    { width: 251.68, height: 900 },
  )
  await settle()
  return m
}

/** A section header's chevron, turned to degrees by the engine's own computed transform. */
const angleOf = (chevron: Element): number => {
  const value = getComputedStyle(chevron).transform
  const matrix = new DOMMatrix(value === 'none' ? undefined : value)
  return Math.round((Math.atan2(matrix.b, matrix.a) * 180) / Math.PI)
}

const chevronOf = (m: Mounted, section: 'needs-you' | 'recent'): Element =>
  m.q(`rail-toggle-${section}`).querySelector('.chev')!

describe('the rail says what it could not read, and which sections are open', () => {
  it('🔴 a list that could not be read says what it could not read', async () => {
    const failed = await rail(() => Promise.reject(new Error('the database is locked')))
    await vi.waitFor(() => expect(failed.all('conversations-error')).toHaveLength(1), {
      timeout: 3_000,
    })
    const line = failed.q('conversations-error')

    // ⛔ Exactly — three neighbours pin the cause alone, and this is the lead a person reads.
    expect(said(line)).toBe('Could not read the conversations: the database is locked')
    expect(visible(line)).toBe(true)
    expect(failed.q('rail-conversations').contains(line)).toBe(true)
    unmountAll()

    // One fact over: the host answers, rows are drawn and no error line is.
    const read = await rail(() => Promise.resolve([BRO_NEW, REVIEWER]))
    expect(read.all('open-session-sess_bro_new')).toHaveLength(1)
    expect(read.all('open-session-sess_rev')).toHaveLength(1)
    expect(read.all('conversations-error')).toHaveLength(0)
  })

  it('⚑ an open section’s chevron points down and a folded one’s does not', async () => {
    const rows = (): Promise<ResumableSessionInfo[]> =>
      Promise.resolve([BRO_NEW, BRO_TYPED, REVIEWER])

    // (a) A fresh viewer: both sections open. A fresh mount, so no transition is in flight.
    const open = await rail(rows)
    expect(open.q('rail-toggle-needs-you').getAttribute('aria-expanded')).toBe('true')
    expect(angleOf(chevronOf(open, 'needs-you'))).toBe(90)
    expect(angleOf(chevronOf(open, 'recent'))).toBe(90)
    unmountAll()

    // (b) The same rows, Needs you remembered folded.
    storage.setItem('brobot2.railNeedsYouOpen', 'false')
    const folded = await rail(rows)
    expect(folded.q('rail-toggle-needs-you').getAttribute('aria-expanded')).toBe('false')
    expect(folded.all('rail-rows-needs-you')).toHaveLength(0)
    expect(angleOf(chevronOf(folded, 'needs-you'))).toBe(0)
    // ⚑ The Recent chevron is open in both mounts and reads 90 in both, so the 0 above is
    // the Needs you fold and not a rail whose chevrons never turn.
    expect(folded.q('rail-toggle-recent').getAttribute('aria-expanded')).toBe('true')
    expect(angleOf(chevronOf(folded, 'recent'))).toBe(90)
  })
})

/* ------------------------------------------------------------------ 2 · the card on the page */

const PASS = 'mcp__brobot__pass_question_up'

/** ⚑ A row that names no piece — a question about none, or one passed up. */
const NO_PIECE = { piece: undefined, label: undefined }

/** One part of a question as the host's row carries it — the question's own words unless told. */
const partOf = (id: string, over: Record<string, unknown> = {}): Record<string, unknown> => ({
  id,
  prompt: PROMPT,
  options: [],
  ...over,
})

/** ⚑ The question this conversation asked of a person, with these parts — and its call's receipt. */
const ofAPerson = (questions: unknown[], over: Record<string, unknown> = {}): TranscriptEvent[] => [
  inventory(),
  call('c1', ASK, { piece: 'W1.64', who_answers: 'a-person' }),
  askedRow('req_a', { questions, ...over }),
  routed('req_a', 'a-person'),
  result('c1'),
]

/** The question on the asker's own page — `the-question-card-on-the-askers-page`'s fixture. */
const pageEvents = (
  over: { routing?: TranscriptEvent | null; questions?: unknown[]; row?: boolean } = {},
): TranscriptEvent[] => [
  inventory(),
  { type: 'user_turn', text: 'ask the person one question directly' } as TranscriptEvent,
  {
    type: 'work_given',
    piece: 'work_64',
    label: 'W1.2',
    parent: 'work_root',
    givenBy: 'sess_brobot',
    title: 'ask the person one question directly',
    brief: 'ask the person one question directly',
  } as TranscriptEvent,
  call('c1', ASK, { piece: 'work_64', who_answers: 'a-person' }),
  ...(over.row === false
    ? []
    : [
        askedRow('req_a', {
          piece: 'work_64',
          label: 'W1.2',
          ...(over.questions === undefined ? {} : { questions: over.questions }),
        }),
        over.routing === undefined ? routed('req_a', 'a-person') : over.routing,
        result('c1'),
      ]
  ).filter((event): event is TranscriptEvent => event !== null),
]

type Responded = [string, UserInputResponse][]

/**
 * The conversation's page, as the window mounts it.
 *
 * ⚠️ **The record is wrapped in `reactive()` as `session-store` does** — `requestDraft`'s own
 * comment: a non-reactive record never redraws a typed draft.
 */
async function page(
  events: TranscriptEvent[],
  responded: Responded = [],
  over: { record?: ReturnType<typeof record> } = {},
): Promise<Mounted> {
  const held = over.record ?? reactive(record(events))
  const m = mount(
    ConversationPane,
    paneProps({
      record: held,
      onRespond: (id: string, response: UserInputResponse) => responded.push([id, response]),
    }),
    { width: 1200, height: 808 },
  )
  await settle()
  return expandAgentCards(m)
}

describe('a question is answered on the page of the conversation that asked it', () => {
  it('sends the selected option and separately written note through the conversation pane', async () => {
    const responded: Responded = []
    const m = await page(pageEvents({ questions: [changePart] }), responded)
    await press(optionIn(m.q('outgoing'), change))
    expect(responded).toEqual([])
    await typeInto(m.q('question-box') as HTMLTextAreaElement, note)
    await press(m.q('question-send'))

    expect(responded.map(([id, response]) => [id, flat(response)])).toEqual([
      ['req_a', { answer: [change, note] }],
    ])
  })

  it('🔴 an option pressed on a question asked of a person answers it through the pane, and one on a question for an agent presses nothing', async () => {
    const responded: Responded = []
    const m = await page(pageEvents(), responded)

    const card = m.q('outgoing')
    const coffee = card.querySelector<HTMLElement>(
      '[data-cy="question-option"][data-option="Coffee"]',
    )
    expect(coffee, 'the card draws no Coffee').not.toBeNull()
    expect(coffee!.tagName).toBe('BUTTON')
    // ⚑ The card says the question, and says no id.
    expect(said(card)).toContain('tea or coffee?')
    coffee!.click()
    await nextTick()

    expect(responded).toHaveLength(1)
    expect(responded[0]![0]).toBe('req_a')
    expect(responded[0]![1].kind).toBe('answer')
    expect(flat(responded[0]![1])).toEqual({ q1: ['Coffee'] })
    expect(said(card)).not.toContain('req_a')
    unmountAll()

    // One fact over: the same question routed to an agent. Its options are chips, and a press on
    // one goes nowhere.
    const toAgent: Responded = []
    const agents = await page(
      pageEvents({ routing: routed('req_a', 'an-agent', 'sess_ana') }),
      toAgent,
    )
    const chips = [
      ...agents.q('outgoing').querySelectorAll<HTMLElement>('[data-cy="question-option"]'),
    ]
    expect(chips.map((chip) => chip.textContent?.trim())).toEqual(['Tea', 'Coffee'])
    for (const chip of chips) expect(chip.tagName).toBe('LI')
    chips[1]!.click()
    await nextTick()
    expect(toAgent).toHaveLength(0)
    unmountAll()

    // …and before its row lands (the call is still running) the card has nothing to press at all.
    const early = await page(pageEvents({ row: false }), [])
    expect(early.q('question-card').getAttribute('data-state')).toBe('asking')
    expect(early.all('question-option')).toHaveLength(0)
  })

  it('⚑ words typed into a question’s box outlive a remount of the pane and its record', async () => {
    const free = pageEvents({ questions: [partOf('q1')] })
    const held = reactive(record(free))
    const first = await page(free, [], { record: held })
    const box = first.q('question-box') as HTMLTextAreaElement
    expect(box.value).toBe('')
    await typeInto(box, 'add_orders')
    expect(box.value).toBe('add_orders')
    first.unmount()

    // ⚑ A new pane over the same record: the words are not the card's.
    const again = await page(free, [], { record: held })
    expect((again.q('question-box') as HTMLTextAreaElement).value).toBe('add_orders')
    again.unmount()

    // …nor the record's, which is dropped when the person leaves: they stay with the question.
    const fresh = await page(free, [])
    expect((fresh.q('question-box') as HTMLTextAreaElement).value).toBe('add_orders')
  })
})

/* ------------------------------------------------------------------ 3 · the card's own rules */

const readingOf = (
  events: readonly TranscriptEvent[],
  canAnswer = true,
  callId = 'c1',
): QuestionCardReading => readingIn(fold(events), callId, canAnswer)

const sendOf = (m: Mounted): HTMLButtonElement => m.q('question-send') as HTMLButtonElement

describe('a question asked with no options, one press, several parts and several choices', () => {
  it('🔴 a question asked with no options is answered in its box, Enter sends, Shift+Enter does not, and a blank is never sent', async () => {
    const m = card(readingOf(ofAPerson([partOf('q1')])))
    const box = m.q('question-box') as HTMLTextAreaElement
    expect(box.tagName).toBe('TEXTAREA')
    expect(box.placeholder).toBe('Your answer')
    // ⚑ Send is drawn and dark from the very first read — an empty box is no answer.
    expect(sendOf(m).disabled).toBe(true)
    expect(m.all('question-hint')).toHaveLength(0)

    await typeInto(box, 'add_orders')
    expect(sendOf(m).disabled).toBe(false)

    const enter = keydown(box, { key: 'Enter' })
    expect(m.answers.map(flat)).toEqual([{ q1: ['add_orders'] }])
    expect(enter.defaultPrevented).toBe(true)

    await press(sendOf(m))
    expect(m.answers.map(flat)).toEqual([{ q1: ['add_orders'] }, { q1: ['add_orders'] }])

    // ⚑ Shift+Enter is a new line: nothing is sent and the key is left to the box.
    const newline = keydown(box, { key: 'Enter', shiftKey: true })
    expect(m.answers).toHaveLength(2)
    expect(newline.defaultPrevented).toBe(false)

    // ⛔ A blank is never sent: Send goes dark and Enter emits nothing.
    await typeInto(box, '   ')
    expect(sendOf(m).disabled).toBe(true)
    keydown(box, { key: 'Enter' })
    expect(m.answers).toHaveLength(2)
  })

  it('allows an option alone or words alone when the question offers both', async () => {
    const m = card(
      readingOf(ofAPerson([partOf('q1', { options: choices('Yes', 'No'), allowOther: true })])),
    )
    const box = m.q('question-box') as HTMLTextAreaElement
    expect(box.placeholder).toBe('Your answer')
    expect(sendOf(m).disabled).toBe(true)

    await press(optionIn(m.host, 'Yes'))
    expect(m.answers).toEqual([])
    expect(optionIn(m.host, 'Yes').getAttribute('aria-pressed')).toBe('true')
    await press(sendOf(m))
    expect(m.answers.map(flat)).toEqual([{ q1: ['Yes'] }])

    await press(optionIn(m.host, 'Yes'))
    expect(sendOf(m).disabled).toBe(true)
    await typeInto(box, 'Maybe')
    keydown(box, { key: 'Enter' })
    expect(m.answers.map(flat)).toEqual([{ q1: ['Yes'] }, { q1: ['Maybe'] }])
    unmountAll()
    // The next card reuses this one's request id for a different question.
    usePersonsQueue().forget()

    // One fact over: no `allowOther`, so the card has options and no box, and a press still answers.
    const plain = card(readingOf(ofAPerson([partOf('q1', { options: choices('Yes', 'No') })])))
    expect(plain.all('question-box')).toHaveLength(0)
    expect(plain.all('question-send')).toHaveLength(0)
    expect(optionIn(plain.host, 'No').tagName).toBe('BUTTON')
    await press(optionIn(plain.host, 'No'))
    expect(plain.answers.map(flat)).toEqual([{ q1: ['No'] }])
  })

  it('🔴 a question of several parts is sent once every part is answered, and a pick and a typed answer replace one another', async () => {
    const m = card(
      readingOf(
        ofAPerson(
          [
            partOf('q1', {
              prompt: 'Which database?',
              options: choices('Postgres', 'SQLite'),
              allowOther: true,
            }),
            partOf('q2', { prompt: 'Which region?', options: choices('eu', 'us') }),
          ],
          { prompt: 'Two things before I start.' },
        ),
      ),
    )
    const q1 = m.q('question-part-q1')
    const q2 = m.q('question-part-q2')
    const box = q1.querySelector<HTMLTextAreaElement>('[data-cy="question-box"]')
    expect(box, 'a part that takes an answer off the list draws no box').not.toBeNull()
    expect(box!.placeholder).toBe('Or answer in your own words')
    // ⚑ …and its neighbour, which does not, draws none.
    expect(q2.querySelector('[data-cy="question-box"]')).toBeNull()

    // Nothing is answered: Send is drawn and dark, and the hint says why.
    expect(sendOf(m).disabled).toBe(true)
    expect(said(m.q('question-hint'))).toBe('Answer each part to send.')

    const postgres = optionIn(q1, 'Postgres')
    const sqlite = optionIn(q1, 'SQLite')
    await press(postgres)
    expect(postgres.closest('.option')!.classList.contains('selected')).toBe(true)
    expect(sqlite.closest('.option')!.classList.contains('selected')).toBe(false)
    // ⚑ Lit in paint, beside the unlit one; and a staged single pick says it is held.
    expect(getComputedStyle(postgres.closest('.option')!).backgroundColor).not.toBe(
      getComputedStyle(sqlite.closest('.option')!).backgroundColor,
    )
    expect(postgres.getAttribute('aria-pressed')).toBe('true')
    expect(sqlite.getAttribute('aria-pressed')).toBe('false')
    expect(sendOf(m).disabled).toBe(true)
    expect(m.all('question-hint')).toHaveLength(1)
    // A press asks nothing yet: nothing was sent.
    expect(m.answers).toHaveLength(0)

    await press(sqlite)
    expect(postgres.closest('.option')!.classList.contains('selected')).toBe(false)
    expect(sqlite.closest('.option')!.classList.contains('selected')).toBe(true)

    await press(optionIn(q2, 'eu'))
    expect(sendOf(m).disabled).toBe(false)
    expect(m.all('question-hint')).toHaveLength(0)
    await press(sendOf(m))
    expect(m.answers.map(flat)).toEqual([{ q1: ['SQLite'], q2: ['eu'] }])

    // Typed words replace the pick…
    await typeInto(box!, 'MySQL')
    expect(sqlite.closest('.option')!.classList.contains('selected')).toBe(false)
    await press(sendOf(m))
    expect(flat(m.answers.at(-1))).toEqual({ q1: ['MySQL'], q2: ['eu'] })

    // …and a pick replaces the typed words, emptying the box.
    await press(postgres)
    expect(box!.value).toBe('')
    await press(sendOf(m))
    expect(flat(m.answers.at(-1))).toEqual({ q1: ['Postgres'], q2: ['eu'] })

    // ⚑ Words equal to an option's label stay the box's: no option is lit and the answer is sent once.
    await typeInto(box!, 'SQLite')
    expect(box!.value).toBe('SQLite')
    expect(sqlite.closest('.option')!.classList.contains('selected')).toBe(false)
    expect(postgres.closest('.option')!.classList.contains('selected')).toBe(false)
    await press(sendOf(m))
    expect(flat(m.answers.at(-1))).toEqual({ q1: ['SQLite'], q2: ['eu'] })
    expect(m.answers).toHaveLength(4)
  })

  it('⚑ a part that takes several choices keeps them in the part’s order and sends typed words beside them once', async () => {
    const m = card(
      readingOf(
        ofAPerson([
          partOf('q1', {
            multiSelect: true,
            allowOther: true,
            options: choices('Red', 'Green', 'Blue'),
          }),
        ]),
      ),
    )
    const part = m.q('question-part-q1')
    expect(said(part)).toContain('pick as many as you like')
    expect(sendOf(m).disabled).toBe(true)
    expect(said(m.q('question-hint'))).toBe('Pick at least one to send.')

    const red = optionIn(part, 'Red')
    const blue = optionIn(part, 'Blue')
    await press(blue)
    await press(red)
    expect(red.getAttribute('aria-pressed')).toBe('true')
    expect(blue.getAttribute('aria-pressed')).toBe('true')
    expect(sendOf(m).disabled).toBe(false)
    expect(m.all('question-hint')).toHaveLength(0)
    await press(sendOf(m))
    // ⚑ The part's order, not the order of the presses.
    expect(flat(m.answers.at(-1))).toEqual({ q1: ['Red', 'Blue'] })

    await press(blue)
    expect(blue.getAttribute('aria-pressed')).toBe('false')
    await press(sendOf(m))
    expect(flat(m.answers.at(-1))).toEqual({ q1: ['Red'] })

    // Typed words join the picks…
    const box = part.querySelector<HTMLTextAreaElement>('[data-cy="question-box"]')!
    await typeInto(box, 'Teal')
    await press(sendOf(m))
    expect(flat(m.answers.at(-1))).toEqual({ q1: ['Red', 'Teal'] })
    // …and words that are already a pick are sent once.
    await typeInto(box, 'Red')
    await press(sendOf(m))
    expect(flat(m.answers.at(-1))).toEqual({ q1: ['Red'] })
    expect(m.answers).toHaveLength(4)

    // Nothing picked and nothing typed: Send is dark again and the hint is back.
    await press(red)
    await typeInto(box, '')
    expect(sendOf(m).disabled).toBe(true)
    expect(said(m.q('question-hint'))).toBe('Pick at least one to send.')
    unmountAll()

    // One fact over: the same options on a part that takes one answer answer at once, with no
    // Send and no `aria-pressed` to say a choice was held.
    const single = card(
      readingOf(ofAPerson([partOf('q1', { options: choices('Red', 'Green', 'Blue') })])),
    )
    expect(single.all('question-send')).toHaveLength(0)
    expect(optionIn(single.host, 'Red').getAttribute('aria-pressed')).toBeNull()
    await press(optionIn(single.host, 'Red'))
    expect(single.answers.map(flat)).toEqual([{ q1: ['Red'] }])
  })

  it('⛔ a secret part’s box masks what is typed, and a part with no id offers nothing to press', async () => {
    const secret = card(readingOf(ofAPerson([partOf('q1', { secret: true })])))
    const masked = secret.q('question-box') as HTMLInputElement
    expect(masked.tagName).toBe('INPUT')
    expect(masked.type).toBe('password')
    await typeInto(masked, 'hunter2')
    keydown(masked, { key: 'Enter' })
    expect(secret.answers.map(flat)).toEqual([{ q1: ['hunter2'] }])
    unmountAll()

    // One fact over: the same part, not secret, is a TEXTAREA that shows its words.
    const plain = card(readingOf(ofAPerson([partOf('q1')])))
    expect(plain.q('question-box').tagName).toBe('TEXTAREA')
    unmountAll()

    // A part the host's row gave no id: nothing could file an answer under it, so it is read, not
    // pressed — chips, no box and no Send.
    const noId = readingOf(ofAPerson([{ prompt: PROMPT, options: choices('Yes', 'No') }]))
    expect(noId.answerable).toBe(false)
    const chips = card(noId)
    expect(optionIn(chips.host, 'Yes').tagName).toBe('LI')
    expect(optionIn(chips.host, 'No').tagName).toBe('LI')
    expect(chips.all('question-box')).toHaveLength(0)
    expect(chips.all('question-send')).toHaveLength(0)
    unmountAll()

    // …and the same row with an id draws presses.
    const withId = readingOf(ofAPerson([partOf('q1', { options: choices('Yes', 'No') })]))
    expect(withId.answerable).toBe(true)
    const presses = card(withId)
    expect(optionIn(presses.host, 'Yes').tagName).toBe('BUTTON')
  })

  it('⚑ a question this window has answered says answer sent and goes dark, and reads open again when nothing was sent', async () => {
    const events = ofAPerson(
      [
        partOf('q1', { prompt: 'Which database?', options: choices('Postgres', 'SQLite') }),
        partOf('q2', { prompt: 'Which region?', options: choices('eu', 'us') }),
      ],
      { prompt: 'Two things before I start.' },
    )
    const state = fold(events)
    // The host's words for an answer it did not take, so a card that ignored the in-flight mark
    // would draw them.
    markAnswerRefused(state, 'req_a', 'that answer was not usable')
    const reading = readingIn(state)
    expect(reading.refused).toBe('that answer was not usable')

    const sent = card(reading, {
      draft: reactive({ answers: new Map(), sent: true, answered: true, open: false }),
    })
    expect(sent.q('question-card').getAttribute('data-state')).toBe('sending')
    expect(said(sent.q('question-state'))).toBe('answer sent')
    const dark = sent.all('question-option') as HTMLButtonElement[]
    expect(dark).toHaveLength(4)
    for (const option of dark) expect(option.disabled).toBe(true)
    expect(sendOf(sent).disabled).toBe(true)
    expect(sent.all('question-hint')).toHaveLength(0)
    expect(sent.all('question-refused')).toHaveLength(0)
    unmountAll()

    // One fact over: nothing was sent — the card is open, its presses are live and it says why Send
    // is dark and what the host said.
    const open = card(reading, {
      draft: reactive({ answers: new Map(), sent: false, answered: false, open: false }),
    })
    expect(open.q('question-card').getAttribute('data-state')).toBe('open')
    expect(open.all('question-state')).toHaveLength(0)
    for (const option of open.all('question-option') as HTMLButtonElement[]) {
      expect(option.disabled).toBe(false)
    }
    expect(said(open.q('question-hint'))).toBe('Answer each part to send.')
    expect(said(open.q('question-refused'))).toBe('that answer was not usable')
  })
})

/* ------------------------------------------------------------------ the fold at four lines */

const LONG = Array.from(
  { length: 12 },
  (_, index) =>
    `Sentence ${index + 1} asks which fiscal quarter the imported orders should be filed under.`,
).join(' ')

describe('on the page a long question folds at four lines', () => {
  it('🔴 on the page a long question folds at four lines with more, and a short one, or the conversation’s card, folds nothing', async () => {
    const long = readingOf(ofAPerson([partOf('q1', { prompt: LONG })], { prompt: LONG }))
    const m = card(long, { fold: true })
    await drawnReady()
    await settle()

    const wordsBox = m.q('question-words')
    const words = wordsBox.querySelector<HTMLElement>('.md-chat')!
    expect(words).not.toBeNull()
    expect(wordsBox.getAttribute('data-folded')).toBe('true')
    expect(words.scrollHeight).toBeGreaterThan(words.clientHeight)
    // ⚑ The clamp is four lines: the box is four line-steps tall, the step read off the ink itself.
    const paragraph = words.querySelector('p')!
    expect(paragraph).not.toBeNull()
    expect(paragraph.firstChild?.nodeType).toBe(Node.TEXT_NODE)
    const tops = [
      ...new Set(inkRects(paragraph.firstChild as Text).map((rect) => Math.round(rect.top))),
    ].sort((a, b) => a - b)
    expect(tops.length, 'the words are laid out in fewer than two lines').toBeGreaterThan(1)
    const step = tops[1]! - tops[0]!
    expect(Math.round(words.clientHeight / step)).toBe(4)

    const more = m.q('question-more')
    expect(visible(more)).toBe(true)
    expect(said(more)).toBe('Read full question')
    expect(more.getAttribute('aria-expanded')).toBe('false')

    await press(more)
    await settle()
    expect(wordsBox.getAttribute('data-folded')).toBe('false')
    expect(said(more)).toBe('Show less')
    expect(more.getAttribute('aria-expanded')).toBe('true')
    expect(words.scrollHeight).toBeLessThanOrEqual(words.clientHeight)
    expect(lineCount(words)).toBeGreaterThan(4)

    await press(more)
    await settle()
    expect(wordsBox.getAttribute('data-folded')).toBe('true')
    expect(said(more)).toBe('Read full question')
    unmountAll()

    // One fact over: the same question in the conversation's frame, which does not fold, is never
    // clamped and draws no *more*.
    const framed = card(long)
    await drawnReady()
    await settle()
    const whole = framed.q('question-words')
    expect(whole.getAttribute('data-folded')).toBe('false')
    expect(lineCount(whole)).toBeGreaterThan(4)
    expect(whole.scrollHeight).toBeLessThanOrEqual(whole.clientHeight)
    expect(framed.all('question-more')).toHaveLength(0)
    unmountAll()

    // A short question folds nothing and offers no *more*…
    const short = card(readingOf(ofAPerson([partOf('q1')])), { fold: true })
    await drawnReady()
    await settle()
    expect(short.q('question-words').getAttribute('data-folded')).toBe('true')
    expect(short.all('question-more')).toHaveLength(0)
    unmountAll()

    // …unless a conversation that passed it up added something beside it: then *more* is drawn,
    // and what was added is shown only when it is pressed.
    const passed = readingOf(
      [
        inventory(),
        call('p1', PASS, { question: 'req_x', who_answers: 'a-person', context: 'Tried both.' }),
        askedRow('req_b', {
          ...NO_PIECE,
          passedUpFrom: 'req_x',
          context: 'Tried both.',
          questions: [partOf('q1', { options: choices('Tea', 'Coffee') })],
        }),
        routed('req_b', 'a-person'),
        result('p1'),
      ],
      true,
      'p1',
    )
    const added = card(passed, { fold: true })
    await drawnReady()
    await settle()
    const brief = added.q('question-words')
    expect(brief.scrollHeight).toBeLessThanOrEqual(brief.clientHeight + 1)
    expect(said(added.q('question-more'))).toBe('Read full question')
    expect(added.all('question-context')).toHaveLength(0)
    await press(added.q('question-more'))
    expect(said(added.q('question-context'))).toBe('Added: Tried both.')
  })
})

/* ------------------------------------------------------------------ 6 · plain words */

/** A day a person reads — local-time constructors, so a same-day arm is timezone-proof. */
const at = (day: number, hour: number): number => new Date(2026, 9, day, hour, 0).getTime()

const CLAUDE_WEEK = {
  said: 'claude is approaching its rate limit (seven_day); resets 2026-10-07T11:00:00.000Z',
  meaning: { word: 'weekly', used: null, untimed: false },
}
const CLAUDE_FIVE_HOURS = {
  said: 'claude is rate-limited (five_hour); resets 2026-10-01T14:00:00.000Z',
  meaning: { word: '5-hour', used: null, untimed: false },
}
const CLAUDE_OPUS = {
  said: 'claude is approaching its rate limit (seven_day_opus); resets 2026-10-07T11:00:00.000Z',
  meaning: { word: 'weekly Opus', used: null, untimed: false },
}

const limit = (
  rows: readonly { said: string; meaning: ProviderLimitMeaning }[],
  over: Partial<Pick<ProviderCondition, 'provider' | 'standing' | 'resetsAt'>> = {},
): ProviderCondition => ({
  key: over.provider ?? 'claude',
  provider: 'claude',
  standing: 'about-to-stop',
  says: '',
  said: rows.map((one) => one.said),
  meaning: rows.map((one) => one.meaning),
  resetsAt: at(7, 11),
  ...over,
})

const codex = (window: string, word: string) => ({
  said: `codex is approaching its rate limit — 99% of ${window} used; resets 2026-10-07T11:00:00.000Z`,
  meaning: { word, used: 99, untimed: false },
})

describe('a usage limit is said in a person’s words', () => {
  const NOW_AT = at(1, 9)

  it('🔴 a usage limit is said in a person’s words — how near, which limits, when it resets', () => {
    // ⚑ The reset is said relative to now: six days and two hours ahead is six days.
    const reset = '6 days'
    // How near: the provider's own standing, said two ways for the same line.
    expect(usageSays(limit([CLAUDE_WEEK]), NOW_AT)).toBe(
      `Claude is near its weekly limit; it resets in ${reset}.`,
    )
    expect(usageSays(limit([CLAUDE_FIVE_HOURS], { standing: 'stopped' }), NOW_AT)).toBe(
      `Claude has reached its 5-hour limit; it resets in ${reset}.`,
    )
    expect(usageSays(limit([CLAUDE_WEEK], { standing: 'stopped' }), NOW_AT)).toBe(
      `Claude has reached its weekly limit; it resets in ${reset}.`,
    )

    // Which limits: each named once, in the order the provider said them.
    expect(usageSays(limit([CLAUDE_FIVE_HOURS, CLAUDE_WEEK]), NOW_AT)).toBe(
      `Claude is near its 5-hour and weekly limits; it resets in ${reset}.`,
    )
    expect(usageSays(limit([CLAUDE_FIVE_HOURS, CLAUDE_WEEK, CLAUDE_OPUS]), NOW_AT)).toBe(
      `Claude is near its 5-hour, weekly and weekly Opus limits; it resets in ${reset}.`,
    )
    expect(usageSays(limit([CLAUDE_WEEK, CLAUDE_WEEK]), NOW_AT)).toBe(
      `Claude is near its weekly limit; it resets in ${reset}.`,
    )

    // Codex says a duration, and the window is put in a person's words — with how much of it is
    // used, which its line says (F096).
    const named = (window: string, word: string): string =>
      usageSays(limit([codex(window, word)], { provider: 'codex' }), NOW_AT)
    expect(named('a 7-day window', 'weekly')).toBe(
      `Codex is near its weekly limit (99% used); it resets in ${reset}.`,
    )
    expect(named('a 1-day window', 'daily')).toBe(
      `Codex is near its daily limit (99% used); it resets in ${reset}.`,
    )
    expect(named('a 3-day window', '3-day')).toBe(
      `Codex is near its 3-day limit (99% used); it resets in ${reset}.`,
    )
    expect(named('a 5-hour window', '5-hour')).toBe(
      `Codex is near its 5-hour limit (99% used); it resets in ${reset}.`,
    )

    // How much is used (F096): the most any line says of a limit, beside that limit only.
    const claudeWeekAt = (used: number) => ({
      said: `claude is approaching its rate limit (seven_day) — ${String(used)}% used; resets 2026-10-07T11:00:00.000Z`,
      meaning: { word: 'weekly', used, untimed: false },
    })
    expect(usageSays(limit([claudeWeekAt(92), claudeWeekAt(96)]), NOW_AT)).toBe(
      `Claude is near its weekly limit (96% used); it resets in ${reset}.`,
    )
    expect(usageSays(limit([CLAUDE_FIVE_HOURS, claudeWeekAt(96)]), NOW_AT)).toBe(
      `Claude is near its 5-hour and weekly (96% used) limits; it resets in ${reset}.`,
    )

    // A line that names no window names no limit.
    expect(
      usageSays(
        limit([
          {
            said: 'claude is approaching its rate limit',
            meaning: { word: null, used: null, untimed: true },
          },
        ]),
        NOW_AT,
      ),
    ).toBe(`Claude is near a usage limit; it resets in ${reset}.`)

    // When it resets: a provider that did not say…
    expect(usageSays(limit([CLAUDE_WEEK], { resetsAt: null }), NOW_AT)).toBe(
      'Claude is near its weekly limit; it hasn’t said when it resets.',
    )
    // …hours under a day, days from a day up; the exact moment is on the sentence's title.
    expect(usageSays(limit([CLAUDE_WEEK], { resetsAt: at(1, 16) }), NOW_AT)).toBe(
      'Claude is near its weekly limit; it resets in 7 h.',
    )
    expect(usageSays(limit([CLAUDE_WEEK], { resetsAt: at(8, 16) }), NOW_AT)).toBe(
      'Claude is near its weekly limit; it resets in 7 days.',
    )
  })

  it('⚑ the intro says is for one item and are for several', () => {
    const intro = (onlyYou: number): string => homeAttention({ requests: [], onlyYou }).intro
    expect(intro(1)).toBe('1 item below is waiting on you.')
    expect(intro(2)).toBe('2 items below are waiting on you.')
    expect(intro(3)).toBe('3 items below are waiting on you.')
    // One fact over: nothing waiting is the quiet intro, not a plural.
    expect(intro(0)).toBe('Nothing here is blocked on an answer from you.')
  })
})

/* ------------------------------------------------------------------ 7 · Jump to latest */

registerQuestionScrollCases(frames)
