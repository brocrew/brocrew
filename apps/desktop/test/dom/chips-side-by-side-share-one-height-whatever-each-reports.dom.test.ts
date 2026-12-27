import type { LedgerWalk, LedgerWalkKind } from '../../src/shared/question-contracts'
import { afterEach, describe, expect, it } from 'vitest'
import { nextTick } from 'vue'
import WorkingTogether from '../../src/renderer/src/components/WorkingTogether.vue'
import { screenFacts } from '../../src/renderer/src/composables/useWhoCalledWhom'
import { DRAWER_W_MAX } from '../lib/drawer-widths'

import type { SpawnEdge, WhoCalledWhom, WorkEdge } from '../../src/shared/who-called-whom'
import { META, mount, unmountAll } from './harness'

afterEach(() => {
  unmountAll()
  // The channel is a window-level singleton: a row left behind would be the next test's premise.
  screenFacts().update({
    reading: null,
    goTo: null,
    railSays: null,
    forest: null,
  })
})

const NOW = Date.now()

const spawn = (conversation: string): SpawnEdge => ({
  conversation,
  identity: 'worker',
  provider: 'claude',
  running: 'unwatched',
})

const walk = <Row>(rows: readonly Row[], kind: LedgerWalkKind): LedgerWalk<Row> => ({
  rows,
  walk: kind,
  ledgers: rows.length,
  rowsUnread: 0,
})

/** Two children, drawn side by side. */
const READ: WhoCalledWhom = {
  conversation: META.sessionId,
  parent: null,
  children: walk<SpawnEdge>(
    [spawn('sess_ana'), spawn('sess_ayo')],
    'every-conversation-this-one-spawned',
  ),
  workGivenOut: walk<WorkEdge>([], 'every-conversation-this-one-gave-work-to'),
  workTakenIn: walk<WorkEdge>([], 'every-piece-of-work-this-one-was-given'),
  readAt: NOW,
}

async function band(): Promise<HTMLElement> {
  screenFacts().update({
    railSays: new Map([
      ['sess_ana', { facets: {}, word: 'working', model: 'demo-model', effort: 'high' }],
    ]),
  })
  const m = mount(
    WorkingTogether,
    {
      reading: { conversation: META.sessionId, read: READ, answered: true, atWork: null },
      conversation: META.sessionId,
      identities: null,
      canOpen: true,
    },
    { width: DRAWER_W_MAX, height: 900 },
  )
  await nextTick()
  const root = m.q('working-together')
  // The mount box is a flex row; the band takes its full width, as it does in the drawer.
  root.style.width = `${DRAWER_W_MAX}px`
  return root
}

const chipOf = (root: HTMLElement, conversation: string): HTMLElement => {
  // The whole card: its press, and the figures drawn under it.
  const chip = root
    .querySelector<HTMLElement>(
      `[data-cy="cast-children-strip"] .agent-chip[data-conversation="${conversation}"]`,
    )
    ?.closest<HTMLElement>('.chip-card')
  expect(chip, `no chip for ${conversation}`).toBeTruthy()
  return chip!
}

describe('Cards with different run details', () => {
  it('gives adjacent agents equal height with and without a reported model', async () => {
    const root = await band()
    const ana = chipOf(root, 'sess_ana')
    const ayo = chipOf(root, 'sess_ayo')
    const reported = ana.querySelector<HTMLElement>('[data-cy="cast-tile-telemetry-sess_ana"]')!
    const missing = ayo.querySelector<HTMLElement>('[data-cy="cast-tile-telemetry-sess_ayo"]')!
    expect(reported.textContent).toContain('demo-model')
    expect(missing.textContent).not.toContain('demo-model')
    const [a, b] = [ana.getBoundingClientRect(), ayo.getBoundingClientRect()]
    expect(a.top).toBe(b.top)
    expect(a.left).toBeLessThan(b.left)
    expect(a.height).toBe(b.height)
    for (const [chip, figures] of [
      [a, reported],
      [b, missing],
    ] as const) {
      const box = figures.getBoundingClientRect()
      expect(box.height).toBeGreaterThan(0)
      expect(box.bottom).toBeLessThanOrEqual(chip.bottom)
    }
  })
})
