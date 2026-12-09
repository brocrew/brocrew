import { createdSession } from './lib/created-session'
import type { AgentState, AgentStateFacts } from '../src/shared/agent-state-contracts'
import type { TranscriptEvent } from '../src/shared/conversation-events'
import type {
  ConversationWaiting,
  WhatEachConversationIsWaitingOn,
} from '../src/shared/task-contracts'
import { beforeAll, describe, expect, it } from 'vitest'
import { answerTheCatalogue } from './dom/answered-catalogue'
import { h } from 'vue'
import { ssrApp } from './helpers/ssr-app.render.fixture'
import { renderToString } from 'vue/server-renderer'
import AgentCard from '../src/renderer/src/components/AgentCard.vue'
import ConversationPane from '../src/renderer/src/components/ConversationPane.vue'
import SideRail from '../src/renderer/src/components/SideRail.vue'
import {
  facetsOfState,
  plateWord,
  standingOf,
  standingWord,
  STANDING_LABEL,
  type AgentFacets,
} from '../src/renderer/src/lib/agent-state'
import { theWaitIn } from '../src/renderer/src/lib/conversation-waits'
import { sessionPanel } from '../src/renderer/src/lib/session-panel'
import { createSessionRecord } from '../src/renderer/src/lib/session-record'
import { applyEvent } from '../src/renderer/src/lib/transcript'
import {
  agentStateOf,
  agentStateWords,
  NOTHING_IN_THE_BACKGROUND,
  NOTHING_SCHEDULED,
} from '../src/shared/agent-state'
import { type CreatedSession, type SessionLiveness } from '../src/shared/runtime-ipc'
import { ADA, ALI, AMARA, WAITING_ON_ADA } from './helpers/the-holders-a-giver-names'

// The window names providers as the catalogue supplies them.
beforeAll(answerTheCatalogue)

/**
 * # What a window draws for a giver that waits on the work it gave out
 *
 * The one state’s ladder and words, `facetsOfState` over it, the host’s verdict deciding which
 * wait a window draws (`theWaitIn`), and the rail row, the pane’s header and plate and the agent
 * card in server-rendered markup, each fed the host’s names. No host runs here: what the real host
 * says is in `a-giver-says-who-holds-the-work-it-gave-out.render.test.ts`.
 *
 * The expected names are literals (`helpers/the-holders-a-giver-names.ts`), and each absence sits
 * beside a presence read from the same reader, because SSR renders text and no layout and a
 * `not.toContain` also passes against a component that drew nothing.
 */

// ─── §1 · the one state's ladder and words ───────────────────────────────────────────────────────

/** Facts that say nothing: every arm is false, and the holders are the only thing a case sets. */
const NO_FACTS: Omit<AgentStateFacts, 'waitingOnTheWorkOf'> = {
  needsYou: false,
  active: false,
  waitingOnTheAnswerOf: null,
  // ⚑ F036 · owing nobody an answer.
  owesAnAnswerTo: [],
  background: NOTHING_IN_THE_BACKGROUND,
  scheduled: NOTHING_SCHEDULED,
}

const factsWith = (
  holders: readonly string[],
  over: Partial<AgentStateFacts> = {},
): AgentStateFacts => ({ ...NO_FACTS, waitingOnTheWorkOf: holders, ...over })

describe('§1 · the one state names who holds the work, and ranks it below every other wait', () => {
  it('🔴 one holder, several in the order given with " +N", and none reads idle', () => {
    const one = agentStateOf(factsWith([ADA]), 0)
    expect(one).toEqual({ is: 'waiting-on-a-worker', on: [ADA] })
    expect(agentStateWords(one)).toBe(WAITING_ON_ADA)

    // ⚑ Two holders: both are carried, in the order the host gave them, and the words name the
    // first and count the other.
    const two = agentStateOf(factsWith([ADA, ALI]), 0)
    expect(two).toEqual({ is: 'waiting-on-a-worker', on: [ADA, ALI] })
    expect(agentStateWords(two)).toBe(`${WAITING_ON_ADA} +1`)

    const three = agentStateOf(factsWith([ADA, ALI, AMARA]), 0)
    expect(three).toEqual({ is: 'waiting-on-a-worker', on: [ADA, ALI, AMARA] })
    expect(agentStateWords(three)).toBe(`${WAITING_ON_ADA} +2`)

    // ⛔ THE CONTROL — the same facts with nobody holding work are idle, plainly: the arm is not
    // reached by elimination alone.
    expect(agentStateOf(factsWith([]), 0)).toEqual({ is: 'idle' })
    expect(agentStateWords(agentStateOf(factsWith([]), 0))).toBe('idle')
  })

  it('⚑ the arm is reached only when everything above it is false', () => {
    const holding = [ADA]
    // The positive, on the very facts the three cases below start from.
    expect(agentStateOf(factsWith(holding), 0).is).toBe('waiting-on-a-worker')

    // A held schedule outranks it: the wake-up is what will move this conversation next.
    const scheduled = factsWith(holding, {
      scheduled: {
        jobs: [{ id: 'j1', schedule: '*/5 * * * *', recurring: true }],
        dropped: 0,
      },
    })
    expect(agentStateOf(scheduled, 0).is).toBe('scheduled')
    // A person owing it an answer outranks it.
    expect(agentStateOf(factsWith(holding, { needsYou: true }), 0)).toEqual({ is: 'needs-you' })
    // …and so does a turn running.
    expect(agentStateOf(factsWith(holding, { active: true }), 0)).toEqual({ is: 'active' })
  })
})

// ─── §3 · a conversation this window is not fed ──────────────────────────────────────────────────

describe('§3 · a conversation this window is not fed is drawn as another agent’s wait, in the one state’s words', () => {
  const state: AgentState = { is: 'waiting-on-a-worker', on: [ADA] }

  it('🔴 facetsOfState, standingOf, standingWord and plateWord all say who holds the work', () => {
    const facets = facetsOfState(state)
    expect(facets).toEqual({ doing: 'idle', waiting: 'waiting-on-a-worker' })
    // Not idle and not the amber *waiting*: another agent owes the next move.
    expect(standingOf(facets)).toBe('elsewhere')
    expect(standingWord(facets, state)).toBe(WAITING_ON_ADA)
    expect(plateWord(facets, state)).toBe(WAITING_ON_ADA)

    // Without the state the word falls back to the family's own, which names nobody.
    expect(standingWord(facets)).toBe('waiting on a worker')
    expect(STANDING_LABEL.elsewhere).toBe('Waiting on another agent')

    // ⛔ THE CONTROL — the two states beside it, through the same four functions.
    const idle = facetsOfState({ is: 'idle' })
    expect(standingOf(idle)).toBe('idle')
    expect(standingWord(idle, { is: 'idle' })).toBe('idle')
    expect(standingOf(facetsOfState({ is: 'scheduled', dueAt: null }))).toBe('scheduled')
  })
})

// ─── §4 · the host's verdict decides the wait the window draws ───────────────────────────────────

describe('§4 · the host’s verdict decides the wait the window draws', () => {
  const row = (over: Partial<ConversationWaiting>): ConversationWaiting => ({
    conversation: 'sess_a',
    identity: 'default',
    waiting: null,
    work: null,
    ...over,
  })
  const reading = (...conversations: ConversationWaiting[]): WhatEachConversationIsWaitingOn => ({
    readAt: 1,
    conversations,
    rowsUnread: 0,
  })
  const verdict = {
    needsYou: false,
    waitingOnTheAnswerOf: null,
    waitingOnTheWorkOf: [ALI],
  } as const

  it('🔴 the names decide the worker wait, whatever the composition’s own wait says', () => {
    // (A) The host names a holder and the composition says nothing: a worker wait.
    const named = reading(row({ ...verdict, waiting: null }))
    expect(theWaitIn(named, 'sess_a')).toBe('waiting-on-a-worker')

    // (B) An open question the host does not count as owed makes the composition say *an answer*:
    // the verdict hides no work.
    const questioned = reading(row({ ...verdict, waiting: 'waiting-on-an-answer' }))
    expect(theWaitIn(questioned, 'sess_a')).toBe('waiting-on-a-worker')

    // (C) No holder named: no worker wait, although the composition says one. The verdict decides,
    // and it is not read off `waiting`.
    const nobody = reading(
      row({ ...verdict, waitingOnTheWorkOf: [], waiting: 'waiting-on-a-worker' }),
    )
    expect(theWaitIn(nobody, 'sess_a')).toBeUndefined()

    // (D) The two waits above it in the verdict's order win over the same names.
    const answerOwed = reading(row({ ...verdict, waitingOnTheAnswerOf: ADA }))
    expect(theWaitIn(answerOwed, 'sess_a')).toBe('waiting-on-an-answer')
    const personOwed = reading(row({ ...verdict, needsYou: true }))
    expect(theWaitIn(personOwed, 'sess_a')).toBe('waiting-on-a-person')
  })

  it('⚑ a hand-made row with no verdict is read as its own wait, and a verdict row with no names reads none', () => {
    // Absent is *not read*: the composition's wait stands where the host gave no verdict.
    const handMade = reading(row({ waiting: 'waiting-on-a-worker' }))
    expect(theWaitIn(handMade, 'sess_a')).toBe('waiting-on-a-worker')
    // The same function, a verdict that names nobody: no wait at all.
    const decided = reading(
      row({ needsYou: false, waitingOnTheAnswerOf: null, waitingOnTheWorkOf: [], waiting: null }),
    )
    expect(theWaitIn(decided, 'sess_a')).toBeUndefined()
  })
})

// ─── §5 and §6 · the window's surfaces ───────────────────────────────────────────────────────────

const liveness: SessionLiveness = { state: 'live', since: 1_700_000_000_000 }

const META: CreatedSession = createdSession({
  sessionId: 'sess_brobot',
  cwd: '/work/brobot',
  ref: { provider: 'claude', sessionId: 'th_1', cwd: '/work/brobot', rotation: 0 },
  liveness,
})

/** An open conversation this window is fed, idle, whose events are the ones given. */
function openRecord(...events: TranscriptEvent[]) {
  const record = createSessionRecord('sess_brobot')
  record.meta = META
  record.phase = 'open'
  applyEvent(record.transcript, { type: 'status', state: 'idle' })
  for (const event of events) applyEvent(record.transcript, event)
  return record
}

/** The row the host builds for a running conversation: the verdict fields beside the composition's. */
const hostRow = (waitingOnTheWorkOf: readonly string[]): ConversationWaiting => ({
  conversation: 'sess_brobot',
  identity: 'default',
  waiting: waitingOnTheWorkOf.length > 0 ? 'waiting-on-a-worker' : null,
  work: null,
  needsYou: false,
  waitingOnTheAnswerOf: null,
  waitingOnTheWorkOf,
})

const aReading = (...rows: ConversationWaiting[]): WhatEachConversationIsWaitingOn => ({
  readAt: 1,
  conversations: rows,
  rowsUnread: 0,
})

const markup = (component: unknown, props: Record<string, unknown>): Promise<string> =>
  renderToString(ssrApp({ render: () => h(component as never, props) }))

/** What a person reads: this repo's templates carry their reasoning inline, as comments. */
const visible = (html: string): string => html.replace(/<!--[\s\S]*?-->/g, '')

describe('§5 · the rail row of a conversation this window is fed says who holds the work', () => {
  // 501 · a fed record's state is the host's, which names the holder (D-036's `on`).
  const rail = (
    waiting?: WhatEachConversationIsWaitingOn | null,
    agentState?: AgentState,
  ): Promise<string> =>
    markup(SideRail, {
      open: [Object.assign(openRecord(), agentState === undefined ? {} : { agentState })],
      activeId: 'sess_brobot',
      place: null,
      ...(waiting === undefined ? {} : { waiting }),
    })

  /** The words on the row: the small line under the name, which carries the standing it is drawn in. */
  const rowWord = (html: string): string => {
    const found = /<small\b[^>]*\bdata-standing="[a-z]+"[^>]*>([\s\S]*?)<\/small>/.exec(html)?.[1]
    expect(found, 'the row drew its word').not.toBeUndefined()
    return found?.replace(/<[^>]*>/g, '').trim() ?? ''
  }

  it('🔴 names the holder, draws it as another agent’s wait, and says idle when the verdict names nobody', async () => {
    const told = visible(
      await rail(aReading(hostRow([ADA])), { is: 'waiting-on-a-worker', on: [ADA] }),
    )
    const word = rowWord(told)
    expect(word).toContain(WAITING_ON_ADA)
    expect(told).toContain('data-standing="elsewhere"')
    // The family's own word, which names nobody, is not what the row said. ⚠️ The row's word only:
    // the plate beside it keeps the family's phrase in its accessible name, by design.
    expect(word).not.toContain('waiting on a worker')

    // ⛔ THE PAIR — the same record and the same component, the host naming nobody: a row that
    // really is drawn, saying idle, with none of the words above.
    const nobody = visible(await rail(aReading(hostRow([])), { is: 'idle' }))
    expect(rowWord(nobody)).toContain('Claude · idle')
    expect(nobody).toContain('data-standing="idle"')
    expect(nobody).not.toContain('waiting on')

    // …and with no reading at all, which is what the first frame draws.
    const unread = visible(await rail())
    expect(rowWord(unread)).toContain('Claude · idle')
    expect(unread).not.toContain('waiting on')
  })
})

describe('§6 · the pane’s header and plate say who holds the work, and the card draws no schedule bar under that word', () => {
  const pane = (over: Record<string, unknown> = {}): Promise<string> =>
    markup(ConversationPane, {
      record: openRecord(),
      mode: 'chat' as const,

      drawerOpen: true,
      drawerTab: 'open' as const,
      models: null,
      draft: '',
      waiting: 'waiting-on-a-worker',
      ...over,
    })

  it('🔴 the header and the plate name the holder the screen handed it', async () => {
    // 501 · the host's state names the holder; the pane names nobody itself.
    const told = visible(
      await pane({
        record: Object.assign(openRecord(), {
          agentState: { is: 'waiting-on-a-worker', on: [ADA] } as AgentState,
        }),
      }),
    )
    expect(told).toContain(WAITING_ON_ADA)
    expect(told).toContain(STANDING_LABEL.elsewhere)
    expect(told).toContain('data-standing="elsewhere"')

    // ⛔ THE PAIR — the same wait with no holder handed in: the pane says the family's word, which
    // names nobody, over the same header.
    const unnamed = visible(await pane())
    expect(unnamed).toContain('waiting on a worker')
    expect(unnamed).toContain('data-standing="elsewhere"')
    expect(unnamed).not.toContain('Ada')
    expect(unnamed).not.toContain(WAITING_ON_ADA)
  })

  describe('the agent card', () => {
    const JOB: TranscriptEvent = {
      type: 'scheduled_work',
      jobs: [{ id: 'j1', schedule: '*/5 * * * *', recurring: true, prompt: 'check the build' }],
      source: 'hook/Stop',
    }
    const cardOf = (facets: AgentFacets, agentState?: AgentState): Promise<string> => {
      const record = createSessionRecord('sess_card')
      applyEvent(record.control, JOB)
      return markup(AgentCard, {
        facets,
        canOpen: false,
        panel: sessionPanel(record.control),
        state: record.control,

        ...(agentState === undefined ? {} : { agentState }),
      })
    }
    const subtitleOf = (html: string): string | null =>
      /<span [^>]*data-cy="session-bot-word"[^>]*>([\s\S]*?)<\/span>/.exec(html)?.[1]?.trim() ??
      null

    it('🔴 under *waiting on <name>* the card’s plate names the holder and no schedule bar is drawn', async () => {
      const waiting = visible(
        await cardOf(
          { doing: 'idle', waiting: 'waiting-on-a-worker' },
          { is: 'waiting-on-a-worker', on: [ADA] },
        ),
      )
      // The card drew, and said who holds the work, before anything is said about the bar.
      expect(subtitleOf(waiting)).toBe(WAITING_ON_ADA)
      expect(waiting).not.toContain('data-cy="schedule-open-j1"')

      // ⛔ THE PAIR — the same record, the same job, under the schedule's own word and with no state
      // handed in: the bar and its row are drawn, so the absence above is not an empty registry.
      for (const agentState of [{ is: 'scheduled', dueAt: null } as const, undefined]) {
        const shown = visible(await cardOf({ doing: 'idle', scheduled: true }, agentState))
        expect(shown).toContain('data-cy="schedule-open-j1"')
        expect(shown).toContain('data-cy="schedule-open-j1"')
      }
    })
  })
})
