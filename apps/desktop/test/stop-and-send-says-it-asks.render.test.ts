import { describe, expect, it } from 'vitest'
import PromptComposer, {
  interruptKeyLabel,
  sendKeyLabel,
} from '../src/renderer/src/components/PromptComposer.vue'
import { stopJoinsThatAsk } from '../src/renderer/src/lib/stop-unanswered'
import {
  count,
  footMarkupOf,
  footOf,
  render,
  titlesOf,
} from './helpers/rendered-markup.render.fixture'

/**
 * *Stop and send* says what a press does: the turn is ASKED to stop, and the draft is sent once it
 * has ended, or comes back if it has not within the host's bounded wait. Every reading is taken off
 * the element (a `title`, the foot's text) with the markup's comments stripped, because the
 * template's own comments quote the old words. The press itself is
 * `test/dom/stop-and-send-says-it-asks.dom.test.ts`.
 */

/** ⚑ The platform the component asks (Node has a `navigator` since 21) — the labels it then draws. */
const PLATFORM = typeof navigator === 'undefined' ? '' : navigator.platform
const SEND_KEY = sendKeyLabel(PLATFORM)
const INTERRUPT_KEY = interruptKeyLabel(PLATFORM)

/** The sentences, verbatim. */
const TITLE = `Stop and send (${INTERRUPT_KEY})`
/** The foot while words wait in the box during a turn; the same line whether or not something already waits. */
const FOOT = 'Not sent yet · Queue sends it when Codex finishes. Esc stops the agent.'
const FOOT_WAITING = FOOT

/** ⚑ The neighbours this draw leaves alone — verbatim, as `main` draws them too. */
const PLAIN_STOP_TITLE = 'Stop — the turn is asked to stop (Esc)'
const QUEUE_TITLE = `Let Codex finish, then send this (${SEND_KEY})`
/** ⚑ **D-027** — with what waits, in one turn; it said *"…finish and take what is already waiting, then send this"*. */
const QUEUE_BEHIND = `Let Codex finish, then send this with what is already waiting — a command goes alone (${SEND_KEY})`

const DRAFT = 'no, look at the migration first'

const composer = (props: Record<string, unknown>): Promise<string> =>
  render(PromptComposer, { draft: '', who: 'Codex', ...props })

/** ⚑ `busy` with something to send — the state the pair of buttons is drawn in (`busyChoices`). */
const busyWithADraft = (props: Record<string, unknown> = {}): Promise<string> =>
  composer({ state: 'busy', draft: DRAFT, ...props })

/** ⚑ R83's sentence for a person's unanswered ask in a Codex conversation — `main`'s own function. */
const R83_WORDS = stopJoinsThatAsk({ by: 'a-person', waitedMs: 2_000 }, 'codex')

// ─────────────────────────────────────────────────────────────────────────────────────────────
// §1 · busy with a draft — the title and the foot
// ─────────────────────────────────────────────────────────────────────────────────────────────

describe('§1 · `busy` with a draft: *Stop and send* says the turn is ASKED to stop, and this goes once it has ended', () => {
  it('🔴 the interrupt-and-send button is titled in R43’s words — the ask, the send once it has ended, and the limit, all in the clause', async () => {
    const html = await busyWithADraft()
    // The pair is drawn, and the plain Stop stays beside it.
    expect(count(html, 'interrupt-send-prompt')).toBe(1)
    expect(count(html, 'queue-prompt')).toBe(1)
    expect(count(html, 'interrupt-session')).toBe(1)
    expect(titlesOf(html, 'interrupt-send-prompt')).toEqual([TITLE])
  })

  it('the foot explains Queue and shows the key for Stop', async () => {
    const html = await busyWithADraft()
    expect(footOf(html)).toBe(FOOT)
    expect(footMarkupOf(html)).toContain('<strong>Esc</strong> stops the agent.')
    expect(titlesOf(html, 'interrupt-send-prompt')).toEqual([TITLE])
    expect(titlesOf(html, 'queue-prompt')).toEqual([QUEUE_TITLE])
  })

  it('🔴 a double with every optional prop omitted — `who`, `interruptible`, `hasQueued`, `stopUnanswered` at their defaults — draws the same words, *The agent* only in the queue half', async () => {
    const html = await render(PromptComposer, { state: 'busy', draft: DRAFT })
    // ⚑ The title names no one, so a default `who` cannot make it read *Stop The agent …*.
    expect(titlesOf(html, 'interrupt-send-prompt')).toEqual([TITLE])
    expect(footOf(html)).toBe(FOOT.replace('when Codex finishes', 'when The agent finishes'))
  })

  it('🔴 with R83’s standing ask the words are the same — Stop and send asks ANEW (`723` F-5), it does not join', async () => {
    const html = await busyWithADraft({ stopUnanswered: R83_WORDS })
    expect(count(html, 'interrupt-session')).toBe(1)
    expect(titlesOf(html, 'interrupt-send-prompt')).toEqual([TITLE])
    expect(footOf(html)).toBe(FOOT)
    // ⚑ …beside the positive above: R83's *has not answered* is the plain Stop's, not this press's.
    expect(footOf(html)).not.toContain('has not answered')
    expect(titlesOf(html, 'interrupt-send-prompt')[0]).not.toContain('has not answered')
  })
})

// ─────────────────────────────────────────────────────────────────────────────────────────────
// §2 · a message already waiting — one foot since D-010, whoever wrote it
// ─────────────────────────────────────────────────────────────────────────────────────────────

describe('§2 · with a message already waiting, the foot and Stop and send are the same', () => {
  /**
   * ⚑ **D-010** — until then the foot said *"Cancel it … before queueing another"* (the person's
   * own) or *"Wait for it to go …"* (one they did not write, 688 R22), because the host refused a
   * second held message. It holds any number now, so there is one foot, and it queues behind.
   * ⚑ **D-027** — and what is held goes out together, in one turn, oldest first, a command alone:
   * the foot and the Queue title say *"with what is already waiting — a command goes alone"*.
   */
  it('🔴 whoever wrote what waits: the same not-sent-yet foot, and Stop and send titled in R43’s words', async () => {
    const html = await busyWithADraft({ hasQueued: true })
    expect(footOf(html)).toBe(FOOT_WAITING)
    expect(footOf(html)).not.toContain('Cancel it')
    // The title does not depend on the queue — the same Stop and send.
    expect(titlesOf(html, 'interrupt-send-prompt')).toEqual([TITLE])
  })

  it('⚑ THE CONTROL — the queue button offers to go behind what waits, and is not disabled', async () => {
    const waiting = await busyWithADraft({ hasQueued: true })
    expect(titlesOf(waiting, 'queue-prompt')).toEqual([QUEUE_BEHIND])
    // ⚑ …beside the title with nothing waiting, one fact over.
    expect(titlesOf(await busyWithADraft(), 'queue-prompt')).toEqual([QUEUE_TITLE])
  })
})

// ─────────────────────────────────────────────────────────────────────────────────────────────
// §4 · the neighbours this draw leaves alone
// ─────────────────────────────────────────────────────────────────────────────────────────────

describe('§4 · the words and the press beside Stop and send are untouched (scope)', () => {
  it('⚑ THE CONTROL — `busy` with NO draft: the plain Stop, titled as `737` left it, and no Stop and send', async () => {
    const html = await composer({ state: 'busy' })
    expect(count(html, 'interrupt-send-prompt')).toBe(0)
    expect(titlesOf(html, 'interrupt-session')).toEqual([PLAIN_STOP_TITLE])
    expect(footOf(html)).toBe(
      'Codex is working — type to queue a message. Esc is Stop: the turn is asked to stop.',
    )
  })
})
