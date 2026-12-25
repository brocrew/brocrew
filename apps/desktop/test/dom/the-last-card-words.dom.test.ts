import type { TranscriptEvent } from '../../src/shared/conversation-events'
import { afterEach, describe, expect, it } from 'vitest'
import { page } from 'vitest/browser'
import { nextTick } from 'vue'
import AttentionQueue from '../../src/renderer/src/components/AttentionQueue.vue'
import PermissionCard from '../../src/renderer/src/components/PermissionCard.vue'
import {
  answerFor,
  attentionQueue,
  type AttentionRequest,
} from '../../src/renderer/src/lib/attention'
import { acceptEvent, createSessionRecord } from '../../src/renderer/src/lib/session-record'
import {
  applyEvent,
  createTranscript,
  type PermissionItem,
  type PermissionOutcome,
} from '../../src/renderer/src/lib/transcript'
import type { RuntimeEventMessage } from '../../src/shared/runtime-ipc'
import { assertDrawn, drawnReady } from './drawn'
import { mount, visible, windowCleanup, type Mounted } from './harness'

/**
 * # 🔴 743 · The last card words, DRAWN — `739` F-1 (ruled), F-7 and F-8 where a person reads them
 *
 * ⚑ **The ruling** (`739` F-1): *"a surface that offers the choices offers
 * ALL of them. Where Always allow is a one-click answer (Home, the person's queue), Allow for this
 * conversation is too. Neither is card-only while the other is not."* ⚑ **F-7**: a settled card's
 * `persistence` row shows what WAS granted.
 *
 * | § | surface | 🔴 subject | ⚑ control, one fact over |
 * |---|---|---|---|
 * | 1 | Home's row, at the pane's width (972 px) | the wholesale grant stands apart, below every other answer, its reach drawn whole under its word | a card with no wholesale grant: five buttons |
 * | 2 | the settled card, its body open | answered *Approve*, `persistence` reads `once`, drawn | the same card pending reads `always` |
 * | 3 | the pending card | the wholesale grant wears its sign, and not the expected answer's fill | *Approve*, which has that fill |
 *
 * ⚑ **The card is `claude-runtime.test.ts`' `make build` offer** (740 · R99) — the render twin's
 * (`the-last-card-words.render.test.ts`), which carries the queue's half and the payloads.
 * ⚠️ **Nothing new is imported**: every expected sentence is a literal, so on `main` (aacc42fe) the
 * subjects fail on what `main` draws and the controls run.
 */

afterEach(windowCleanup())

const AT = 1_700_000_000_000
const RAIL_W = 208
const PANE_W = 972
const PANE_H = 900
const CARD_W = 760

const MAKE_BUILD = { kind: 'tool', tool: 'Bash', content: 'make build *' } as const
const MAKE_BUILD_OFFER: PermissionOutcome[] = [
  'allow',
  'allow_for_session',
  'allow_all_for_session',
  'allow_always',
  'deny',
  'cancel',
]
const NO_WIDE = MAKE_BUILD_OFFER.filter((one) => one !== 'allow_all_for_session')

type PermissionRequest = Extract<TranscriptEvent, { type: 'permission_request' }>

function makeBuild(availableDecisions: PermissionOutcome[] = MAKE_BUILD_OFFER): PermissionRequest {
  const wide = availableDecisions.includes('allow_all_for_session')
  return {
    type: 'permission_request',
    id: 'req_1',
    kind: 'command',
    action: 'Bash',
    detail: 'make build',
    scope: {
      cwd: '/Users/person/work/brobot',
      paths: [],
      networkHosts: [],
      persistence: 'always',
      grants: {
        allow_for_session: [MAKE_BUILD],
        ...(wide ? { allow_all_for_session: [{ kind: 'tool', tool: 'Bash' }] } : {}),
        allow_always: [MAKE_BUILD],
        alwaysFile: '/Users/person/work/brobot/.claude/settings.local.json',
      },
      amendments: [],
      availableDecisions,
      underDisclosed: true,
    },
  }
}

/** ⚑ Home's row for the card, off the real projection over a record the fold built. */
function homeRow(event: PermissionRequest): AttentionRequest {
  const record = createSessionRecord('sess_make')
  record.meta = {
    sessionId: 'sess_make',
    provider: 'claude',
    cwd: '/Users/person/work/brobot',
    profileId: 'default',
  } as never
  record.phase = 'open'
  acceptEvent(record, { sessionId: 'sess_make', ordinal: 0, at: AT, event } as RuntimeEventMessage)
  const rows = attentionQueue([record], () => 'waiting: permission')
  expect(rows, 'the projection produced no row').toHaveLength(1)
  return rows[0]!
}

/** ⚑ The card, pending or answered, through the window's fold. */
function cardItem(event: PermissionRequest, outcome?: PermissionOutcome): PermissionItem {
  const state = createTranscript()
  applyEvent(state, event, AT)
  if (outcome !== undefined) {
    applyEvent(
      state,
      { type: 'user_decision', requestId: event.id, outcome, by: { who: 'a-person' } },
      AT,
    )
  }
  const item = state.items.find((one) => one.kind === 'permission')
  if (item?.kind !== 'permission') throw new Error('the fold made no permission card')
  return item
}

async function home(row: AttentionRequest): Promise<Mounted> {
  await page.viewport(PANE_W + RAIL_W, PANE_H)
  const m = mount(AttentionQueue, { requests: [row], now: AT + 60_000 }, { width: PANE_W })
  await nextTick()
  await drawnReady()
  // In a list the wider answers wait behind one press.
  m.q('permission-more-answers').click()
  await nextTick()
  return m
}

/** ⚑ The card on its own, at the transcript's measure, its body open. */
async function aCard(item: PermissionItem): Promise<Mounted> {
  await page.viewport(PANE_W + RAIL_W, PANE_H)
  const m = mount(
    PermissionCard,
    {
      item,
      provider: 'claude',
      draft: { answers: new Map(), sent: false, answered: false, open: true },
    },
    { width: CARD_W },
  )
  await nextTick()
  await drawnReady()
  return m
}

const text = (el: Element): string => (el.textContent ?? '').replace(/\s+/g, ' ').trim()

describe('Home uses the conversation permission card', () => {
  const actions = (m: Mounted): HTMLElement[] => [
    ...m.host.querySelectorAll<HTMLElement>('[data-permission-decision]'),
  ]

  it('draws the wholesale grant apart, below everything else, saying its reach', async () => {
    const row = homeRow(makeBuild())
    const m = await home(row)
    expect(actions(m).map((one) => text(one.querySelector('strong')!))).toEqual([
      'Approve',
      'Allow for this conversation',
      'Always allow',
      'Deny',
      'Stop the agent',
      '⚠ Allow all for this conversation',
    ])
    const effect = m.q('permission-does-allow_all_for_session')
    expect(text(effect)).toBe(
      'In this conversation: nearly any command. After a longer pause it asks again.',
    )
    expect(visible(effect)).toBe(true)
    assertDrawn(effect, 'the reach of the conversation’s wholesale grant on Home', m.host)
    const below = (one: string, other: string): number =>
      m.q(one).getBoundingClientRect().top - m.q(other).getBoundingClientRect().bottom
    const between = below('permission-cancel', 'permission-allow_always')
    expect(between).toBeGreaterThanOrEqual(0)
    expect(below('permission-allow_all_for_session', 'permission-cancel')).toBeGreaterThan(
      between + 8,
    )
    expect(answerFor(row.decisions[5]!)).toEqual({
      permission: { outcome: 'allow_all_for_session' },
    })
  })

  it('omits the wholesale grant when the request does not offer it', async () => {
    const m = await home(homeRow(makeBuild(NO_WIDE)))
    expect(actions(m).map((one) => text(one.querySelector('strong')!))).toEqual([
      'Approve',
      'Allow for this conversation',
      'Always allow',
      'Deny',
      'Stop the agent',
    ])
  })
})

describe('§2 · `739` F-7 — the settled card’s `persistence` is what the answer granted', () => {
  it('🔴 answered *Approve*, the open card reads `once` under *Approved* — drawn', async () => {
    const m = await aCard(cardItem(makeBuild(), 'allow'))
    expect(text(m.q('permission-verdict'))).toBe('Approved')
    const row = m.q('permission-persistence')
    // ⛔ What `main` draws: `always`, the offer's widest grant, which nobody pressed.
    expect(text(row)).toBe('once')
    expect(visible(row)).toBe(true)
    assertDrawn(row, 'the settled card’s persistence', m.host)
  })

  it('🔴 answered *Deny*, it reads `nothing granted`', async () => {
    const m = await aCard(cardItem(makeBuild(), 'deny'))
    expect(text(m.q('permission-persistence'))).toBe('nothing granted')
  })

  it('⚑ THE CONTROL — the same card pending reads the offer’s `always`', async () => {
    const m = await aCard(cardItem(makeBuild()))
    expect(text(m.q('permission-persistence'))).toBe('always')
  })
})

describe('§3 · the pending card', () => {
  it('sets the wholesale grant apart by its sign and its words, never as the expected answer', async () => {
    const m = await aCard(cardItem(makeBuild()))
    const wide = m.q('permission-allow_all_for_session')
    expect(text(wide.querySelector('strong')!)).toBe('⚠ Allow all for this conversation')
    const fill = (el: Element): string => getComputedStyle(el).backgroundColor
    expect(fill(wide)).not.toBe(fill(m.q('permission-allow')))
    expect(wide.classList.contains('approve')).toBe(false)
  })
})
