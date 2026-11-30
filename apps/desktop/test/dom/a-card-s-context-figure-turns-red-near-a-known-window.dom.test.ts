import type { LedgerWalk, LedgerWalkKind } from '../../src/shared/question-contracts'
import { afterEach, describe, expect, it } from 'vitest'
import { nextTick } from 'vue'
import WorkingTogether from '../../src/renderer/src/components/WorkingTogether.vue'
import { screenFacts } from '../../src/renderer/src/composables/useWhoCalledWhom'
import { agentPanel } from '../../src/renderer/src/lib/agent-panel'
import { DRAWER_W_MAX } from '../../src/renderer/src/lib/drawer'
import { createTranscript } from '../../src/renderer/src/lib/transcript-parts/lifecycle'
import type { ContextReading } from '@brobot2/runtime'
import type {
  LastReported,
  SpawnEdge,
  WhoCalledWhom,
  WorkEdge,
} from '../../src/shared/who-called-whom'
import { META, mount, unmountAll } from './harness'

/**
 * # A sub-agent card's context figure turns red near a known window
 *
 * The card's context figure uses the context meter's one rule: red at 90% full or more, wherever
 * the window size is known — reported by the provider or read from the model table. An unknown
 * model shows its tokens with no colour.
 */

afterEach(() => {
  unmountAll()
  screenFacts().update({ reading: null, goTo: null, railSays: null, forest: null })
})

const NOW = Date.now()

const walk = <Row>(rows: readonly Row[], kind: LedgerWalkKind): LedgerWalk<Row> => ({
  rows,
  walk: kind,
  ledgers: rows.length,
  rowsUnread: 0,
})

const READINGS: Record<string, ContextReading> = {
  sess_reported: { kind: 'proportional', used: 190_000, window: 200_000, windowSource: 'reported' },
  sess_table: {
    kind: 'proportional',
    used: 950_000,
    window: 1_000_000,
    windowSource: 'model-table',
  },
  sess_roomy: { kind: 'proportional', used: 100_000, window: 200_000, windowSource: 'reported' },
  sess_unknown: { kind: 'tokens', used: 190_000 },
}

const lastReported = (reading: ContextReading): LastReported => ({
  model: null,
  modelFrom: null,
  effort: null,
  effortFrom: null,
  context: { reading, at: NOW - 60_000 },
})

const READ: WhoCalledWhom = {
  conversation: META.sessionId,
  parent: null,
  children: walk<SpawnEdge>(
    Object.keys(READINGS).map((conversation) => ({
      conversation,
      identity: 'worker',
      provider: 'claude',
      running: 'unwatched',
    })),
    'every-conversation-this-one-spawned',
  ),
  workGivenOut: walk<WorkEdge>([], 'every-conversation-this-one-gave-work-to'),
  workTakenIn: walk<WorkEdge>([], 'every-piece-of-work-this-one-was-given'),
  readAt: NOW,
  lastReported: Object.fromEntries(
    Object.entries(READINGS).map(([conversation, reading]) => [
      conversation,
      lastReported(reading),
    ]),
  ),
}

async function band(): Promise<HTMLElement> {
  screenFacts().update({ railSays: null })
  const cast = { conversation: META.sessionId, read: READ, answered: true, atWork: null }
  const panel = agentPanel({
    conversation: META.sessionId,
    session: null,
    state: createTranscript(),
    who: 'worker',
    profile: null,
    facets: {},
    agentState: null,
    named: null,
    cast,
    identities: null,
    forest: null,
    railSays: null,
    processMemory: new Map(),
    memoryUnmeasured: null,
    files: null,
    fileFilter: '',
    fileTiles: 0,
    now: NOW,
  })
  const m = mount(
    WorkingTogether,
    {
      reading: cast,
      conversation: META.sessionId,
      identities: null,
      canOpen: true,
      telemetry: new Map(panel.subAgents.cards.map((card) => [card.conversation, card])),
    },
    { width: DRAWER_W_MAX, height: 900 },
  )
  await nextTick()
  return m.q('working-together')
}

const figureOf = (root: HTMLElement, conversation: string): HTMLElement => {
  const figure = root.querySelector<HTMLElement>(
    `[data-cy="cast-tile-telemetry-${conversation}"] .chip-metric.context`,
  )
  expect(figure, `no context figure for ${conversation}`).not.toBeNull()
  return figure!
}

/** The colour `--danger` resolves to on this screen. */
function danger(root: HTMLElement): string {
  const probe = document.createElement('span')
  probe.style.color = 'var(--danger)'
  root.append(probe)
  const colour = getComputedStyle(probe).color
  probe.remove()
  return colour
}

const colourOf = (figure: HTMLElement): string =>
  getComputedStyle(figure.querySelector<HTMLElement>('.chip-metric-value')!).color

describe("a sub-agent card's context figure", () => {
  it('🔴 is red at 90% or more of a window its provider reported', async () => {
    const root = await band()
    const figure = figureOf(root, 'sess_reported')
    expect(figure.textContent?.trim()).toBe('190k')
    expect(colourOf(figure)).toBe(danger(root))
  })

  it('🔴 is red at 90% or more of a window read from the model table', async () => {
    const root = await band()
    const figure = figureOf(root, 'sess_table')
    expect(figure.textContent?.trim()).toBe('950k')
    expect(colourOf(figure)).toBe(danger(root))
  })

  it('⚑ stays plain below 90% of a known window', async () => {
    const root = await band()
    expect(colourOf(figureOf(root, 'sess_roomy'))).not.toBe(danger(root))
  })

  it('⚑ shows tokens only, with no colour, when the window size is unknown', async () => {
    const root = await band()
    const unknown = figureOf(root, 'sess_unknown')
    const roomy = figureOf(root, 'sess_roomy')
    expect(unknown.textContent?.trim()).toBe('190k')
    expect(colourOf(unknown)).not.toBe(danger(root))
    expect(colourOf(unknown)).toBe(colourOf(roomy))
  })
})
