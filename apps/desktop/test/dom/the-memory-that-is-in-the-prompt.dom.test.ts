import type { TranscriptEvent } from '../../src/shared/conversation-events'
import { nextTick } from 'vue'
import { afterEach, describe, expect, it } from 'vitest'
import ConversationPane from '../../src/renderer/src/components/ConversationPane.vue'
import TranscriptView from '../../src/renderer/src/components/TranscriptView.vue'
import { isVisibleIn } from '../../src/renderer/src/lib/transcript-mode'

import { mount, paneProps, record, unmountAll } from './harness'

/**
 * 332 · 🔴 **The memory that was in the prompt before the first message, drawn in a browser.**
 *
 * An answer to “what is my name?” can use the memory index already present in the system
 * prompt, without reading a file or making a tool call. The UI must disclose that prompt
 * memory is in play instead of implying that an empty recall list means no memory was used.
 *
 * ⚠️ **A DOM test rather than an SSR render** (193, and §3 of the dispatch by name): an SSR
 * assertion that a string is absent passes over a component that never mounted, and the sharpest
 * assertions here are absences — no count at zero, no button where nothing can act on it, and no
 * verb the agent is the subject of. ⛔ **Every negative is paired with a positive about the SAME
 * element.**
 */

afterEach(unmountAll)

const STORE =
  '/Users/x/Library/Application Support/brobot2/provider-homes/default/mem-2/claude/memory'
const INDEX = `${STORE}/MEMORY.md`

/**
 * ⛔ **Declared, never cast.** `as TranscriptEvent` on these literals would suppress the
 * excess-property check, and a mistyped field would then produce a fixture the component cannot
 * draw and a suite that agrees with itself about nothing (`a-spread-writes-past-a-declared-type`).
 */
const launch = (beside: number, index = INDEX): TranscriptEvent => ({
  type: 'memory_loaded',
  index,
  beside,
})

const HIS_LAUNCH: TranscriptEvent[] = [
  launch(3),
  { type: 'user_turn', text: 'what is my role?' },
  { type: 'assistant_message', text: 'Your role is the person running this workspace.' },
]

function pane(events: TranscriptEvent[], over: Record<string, unknown> = {}) {
  return mount(ConversationPane, paneProps({ record: record(events), ...over }), {
    width: 1100,
    height: 700,
  })
}

describe('332 §2 · the sentence, on the screen it was missing from', () => {
  it('🔴 says the conversation opened with this profile’s memory index (W7.128 heading)', () => {
    const view = pane(HIS_LAUNCH)

    expect(view.q('memory-loaded-heading').textContent?.trim()).toBe('Loaded memory index')
  })

  it('⛔ names both acts in the approved words: the provider loaded it, this app saw the store', () => {
    // 601 §4.1 and 332 §2.2, in W7.128's approved caption: the provider put the index in at launch,
    // and the store was seen by this app (that is how the path and the count are known).
    const view = pane(HIS_LAUNCH)
    expect(view.q('memory-loaded-provenance').textContent?.trim()).toBe(
      'Provider at launch · store seen by app',
    )
    expect(view.q('memory-loaded').textContent?.toLowerCase()).not.toContain('tool call')
  })

  it('⛔ 601 §5 · no clause implies this app checked the prompt', () => {
    const row = pane(HIS_LAUNCH).q('memory-loaded').textContent?.replace(/\s+/g, ' ') ?? ''

    // ⚑ Paired positive, so the sweep below runs over a row that has words in it.
    expect(row).toContain('Provider at launch')
    for (const checked of ['verified', 'checked', 'validated', 'confirmed', 'bounded']) {
      expect(row.toLowerCase()).not.toContain(checked)
    }
  })

  it('⛔ claims NO reading by the agent, anywhere on the row — 319 §3 is not reopened', () => {
    const row = pane(HIS_LAUNCH).q('memory-loaded').textContent ?? ''

    expect(row).toContain('MEMORY.md')
    for (const claim of ['recalled', 'looked up', 'the agent read this', 'cited', 'searched']) {
      expect(row.toLowerCase()).not.toContain(claim)
    }
  })

  it('⚑ names WHICH store — the whole path, selectable, under the filename', () => {
    const view = pane(HIS_LAUNCH)

    expect(view.q('memory-loaded-path').textContent?.trim()).toBe(INDEX)
    expect(getComputedStyle(view.q('memory-loaded-path')).userSelect).toBe('all')
    expect(view.q('memory-loaded-name').textContent?.trim()).toBe('MEMORY.md')
  })
})

describe('332 §2.4 · what it says about the memories beside the index', () => {
  it('🔴 counts them, as seen at launch', () => {
    const said = pane([launch(3)])
      .q('memory-loaded-beside')
      .textContent?.replace(/\s+/g, ' ')

    // ⚑ 601 §4.3: the count is attributed to the launch it was taken at, not read as now.
    expect(said?.trim()).toBe('3 other notes at launch')
  })

  it('⚠️ one memory is singular', () => {
    expect(
      pane([launch(1)])
        .q('memory-loaded-beside')
        .textContent?.trim(),
    ).toBe('1 other note at launch')
  })

  it('⛔ an index with NOTHING beside it draws no count clause — and still draws the row', () => {
    const view = pane([launch(0)])

    expect(view.all('memory-loaded'), 'the row itself vanished').toHaveLength(1)
    expect(view.q('memory-loaded-heading').textContent?.trim()).toBe('Loaded memory index')
    // 601 §6.4: who loaded it is true of every store, so the zero state still says it.
    expect(view.q('memory-loaded-provenance').textContent).toContain('Provider at launch')
    expect(view.all('memory-loaded-beside')).toHaveLength(0)
  })
})

describe('332 §2.3 · the door is the one that already exists', () => {
  it('carries a way to the store, and pressing it asks for the drawer', async () => {
    const view = pane([launch(3)])
    expect(view.q('memory-loaded-open-store').textContent?.trim()).toBe('Memory store')

    const raised: string[] = []
    const listening = mount(
      ConversationPane,
      paneProps({ record: record([launch(3)]), onShowInstructions: () => raised.push('shown') }),
      { width: 1100, height: 700 },
    )
    listening.q('memory-loaded-open-store').click()
    await nextTick()
    expect(raised, 'the link raised nothing — the drawer would never open').toEqual(['shown'])
  })

  it('⛔ is absent on a surface with nowhere to send the request (106)', () => {
    // `ReadingPane` draws the same transcript for an IMPORTED conversation and has no drawer.
    const view = mount(
      TranscriptView,
      {
        items: record([launch(3)]).transcript.items,

        hasOlder: false,
        turnAligned: true,
      },
      { width: 900, height: 500 },
    )

    expect(view.all('memory-loaded'), 'the row itself vanished').toHaveLength(1)
    // ⛔ **556: counting the row is not reading it.** The row's own heading is what tells a person
    // this conversation opened with the index in its prompt; the press is absent BESIDE it, which
    // is `106`, and a row rendered empty would satisfy the count alone.
    expect(view.q('memory-loaded-heading').textContent).toContain('Loaded memory index')
    expect(view.all('memory-loaded-open-store')).toHaveLength(0)
  })
})

describe('332 · where the row is, and where it is not', () => {
  it('🔴 is the FIRST thing in the conversation, above the message it explains', () => {
    const view = pane(HIS_LAUNCH)
    const drawn = [
      ...view.host.querySelectorAll('[data-cy="memory-loaded"], [data-cy="user-message"]'),
    ]

    expect(drawn.length, 'neither row drew — this would pass over nothing').toBe(2)
    expect(drawn[0]?.getAttribute('data-cy')).toBe('memory-loaded')
  })

  it('⛔ is shown in BOTH modes — a row only debug reveals is a row he would not have found', () => {
    const items = record([launch(3)]).transcript.items

    expect(items).toHaveLength(1)
    expect(items.filter((item) => isVisibleIn(item))).toHaveLength(1)
  })

  it('⚑ …and it really is drawn in the reading view, not only kept by the filter', () => {
    const view = pane(HIS_LAUNCH, {})

    expect(view.all('memory-loaded')).toHaveLength(1)
    expect(view.q('reading-surface')).toBeTruthy()
  })

  it('⛔ a replayed row whose path did not survive the bound draws NOTHING', () => {
    // The fold's guard, seen from the screen: `boundStoredEvent` empties a path it cannot carry, and
    // a row claiming memory is in the prompt while naming no file is `106`. ⚑ The control is the
    // same mount with a path — one row — so this is a guard rather than a component that never drew.
    expect(pane([launch(3, '')]).all('memory-loaded')).toHaveLength(0)
    // ⛔ **556: the control is read, not counted** — and it is a SECOND mount, which is the weaker
    // pairing this file's own rule warns about. A row that drew its heading is what proves the
    // guard above removed something a person would otherwise have been reading.
    expect(pane([launch(3)]).q('memory-loaded-heading').textContent).toContain(
      'Loaded memory index',
    )
  })
})
