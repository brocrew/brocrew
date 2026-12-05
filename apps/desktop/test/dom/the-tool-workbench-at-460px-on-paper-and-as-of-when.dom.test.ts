import type { TranscriptEvent } from '../../src/shared/conversation-events'
import { afterEach, describe, expect, it } from 'vitest'
import { page } from 'vitest/browser'
import { nextTick } from 'vue'
import ConversationPane from '../../src/renderer/src/components/ConversationPane.vue'
import type { SessionRecord } from '../../src/renderer/src/lib/session-record'
import type { ToolRegistry } from '../../src/renderer/src/lib/transcript'
import { mount, paneProps, permission, record, unmountAll, visible, type Mounted } from './harness'
import {
  cleanUp,
  STATED_AT,
  CLAUDE,
  CODEX,
  UNTOLD,
  ours,
  open,
  type,
} from './session-tools.fixture'

/**
 * The tools workbench beyond its layout, search and census: at 460px it is a list or a detail, it is
 * on paper because it is hosted, it is reached from the conversation, and it says as of when. The
 * shared fixture is `session-tools.fixture.ts`.
 */

afterEach(cleanUp)

/* ──────────────────────────────────────────────── §7 · the narrow layout, and the way back ────── */

describe('§7 · at 460px it is a list OR a detail, with a Back (392 §5)', () => {
  it('⛔ one pane at a time, and Back returns to the list', async () => {
    const { m } = await open(CLAUDE, 460, 760)
    const list = m.q('tools-list')
    const detail = m.q('tool-detail')
    expect(visible(list), 'the list is what a narrow sheet opens on').toBe(true)
    expect(visible(detail), 'both panes are on screen at 460px').toBe(false)

    m.q(ours('spawn_agent')).click()
    await nextTick()
    expect(visible(m.q('tool-detail'))).toBe(true)
    // ⚠️ `display: none` leaves the node in the DOM, so the question is what a person can SEE —
    // `toHaveLength(0)` here would have been a test about the markup rather than about the layout.
    expect(visible(m.q('tools-list')), 'both panes are on screen at 460px').toBe(false)
    expect(m.q('tool-detail-name').innerText).toBe('mcp__brobot__spawn_agent')

    const back = m.q('tool-back')
    expect(visible(back), 'there is no way back out of the detail').toBe(true)
    back.click()
    await nextTick()
    expect(visible(m.q('tools-list'))).toBe(true)
    expect(visible(m.q('tool-detail'))).toBe(false)
  })

  /**
   * 🔴 **The trap review found: the way back disappearing exactly when it is needed.** Below the
   * breakpoint the catalogue is hidden while this pane shows; if the filter empties the list, the
   * selection goes with it and the detail falls to its own empty state — which, with the button
   * drawn inside the `v-else`, had no exit at all.
   */
  it('⛔ the way back survives the selection it was beside', async () => {
    const { m } = await open(CLAUDE, 460, 760)
    m.q(ours('spawn_agent')).click()
    await nextTick()
    expect(visible(m.q('tools-list'))).toBe(false)

    await type(m.q('tools-search'), 'zzzz-no-such-tool')
    expect(
      m.all('tool-detail-name'),
      'the selection survived a filter that matches nothing',
    ).toHaveLength(0)
    expect(visible(m.q('tool-detail-empty')), 'the detail pane is the one on screen').toBe(true)
    expect(visible(m.q('tools-list')), 'the catalogue is still hidden, so this is the trap').toBe(
      false,
    )

    const back = m.q('tool-back')
    expect(visible(back), 'there is no way out of the detail pane').toBe(true)
    back.click()
    await nextTick()
    expect(visible(m.q('tools-list'))).toBe(true)
  })

  it('⚑ and at 1200px both panes are on screen, so Back would be a control that does nothing', async () => {
    const { m } = await open(CLAUDE, 1200, 808)
    expect(visible(m.q('tools-list'))).toBe(true)
    expect(visible(m.q('tool-detail'))).toBe(true)
    m.q(ours('spawn_agent')).click()
    await nextTick()
    expect(visible(m.q('tools-list')), 'selecting a row hid the list at full width').toBe(true)
    expect(
      visible(m.q('tool-back')),
      'a Back button is on screen beside the list it goes back to',
    ).toBe(false)
  })
})

/* ────────────────────────────────────────────────────────── §8 · it is on paper because hosted ── */

/**
 * ⛔ **The scheme is INHERITED** (344/346). The sheet declares no `data-chat-theme`; `OverlayHost`
 * carries it, and this asserts that what actually paints is the light scope.
 */
describe('§8 · it is on paper because it is hosted, not because it says so', () => {
  it('carries no scope of its own, and the host carries exactly one', async () => {
    const { m, sheet } = await open(CLAUDE)
    expect(sheet.getAttribute('data-chat-theme'), 'the sheet declares no scope').toBeNull()
    expect(m.q('overlay-host').getAttribute('data-chat-theme')).toBe('light')
    expect(sheet.querySelectorAll('[data-chat-theme]')).toHaveLength(0)
  })
})

/* ────────────────────────────────────────────────────────────────────── §9 · reaching the sheet ── */

/**
 * 🔴 **The door — the half of `358` that answers *"I could not find them."***
 *
 * ⚠️ **Mounted through `ConversationPane`, not through `SessionHeader` alone.** The pane owns the
 * `OverlayHost` and the `toolsFor` guard; a test that emitted the event on the header would prove
 * the button emits and nothing about what opens.
 */
describe('§9 · reaching the workbench from the conversation (358)', () => {
  const withTools = (tools: ToolRegistry, events: TranscriptEvent[] = []): SessionRecord => {
    const r = record([{ type: 'status', state: 'idle' } as never, ...events])
    r.control.tools = tools
    return r
  }

  /** The pane with the Agent panel open on its card, where the tools button stands. */
  async function withTheCard(
    tools: ToolRegistry,
    events: TranscriptEvent[] = [],
  ): Promise<Mounted> {
    const m = mount(
      ConversationPane,
      paneProps({ record: withTools(tools, events), drawerOpen: true, drawerTab: 'open' }),
      { width: 1200, height: 808 },
    )
    await nextTick()
    return m
  }

  it('⛔ the button carries BroBot’s own count — not the published total — and opens the workbench', async () => {
    await page.viewport(1200, 808)
    const m = await withTheCard(CLAUDE)

    // The header offers it no longer: the Agent panel does, in words.
    expect(m.q('session-header').querySelector('[data-cy="open-session-tools"]')).toBeNull()
    const door = m.q('open-session-tools')
    expect(visible(door)).toBe(true)
    expect(door.tagName).toBe('BUTTON')
    expect(door.innerText.replace(/\s+/g, ' ').trim()).toBe('Tools 3')

    // ⛔ **The count is BroBot's own — three in this fixture.** `PUBLISHED_37` carries 37 names, of
    // which 32 are the provider's built-ins; a `37` here would count those as ours.
    expect(m.q('session-tools-count').innerText).toBe('3')
    const hover = m.q('open-session-tools').getAttribute('title') ?? ''
    expect(hover).toContain('3 of 3 BroCrew tools')
    // 🔴 **…and WHEN that was true** (444 relay 1). ⛔ The number in the chip stays bare — a
    // timestamp in a 20px badge is not readable — so the bar's hover is the only place on this
    // surface that can carry the moment, and a count with no moment is the whole defect.
    expect(hover, 'the bar says how many and not of when').toContain(
      String(new Date(STATED_AT).getFullYear()),
    )
    expect(hover).toContain('Last reported')
    expect(m.all('session-tools')).toHaveLength(0)

    m.q('open-session-tools').click()
    await nextTick()
    expect(m.all('session-tools')).toHaveLength(1)
    expect(visible(m.q('session-tools'))).toBe(true)
    expect(m.q('tools-title').innerText).toBe('Tools')
    expect(m.q('tools-read-only').innerText.toLowerCase()).toContain('read-only')

    // …and the overlay's own ✕ closes it, which is the chrome `OverlayHost` promises.
    m.q('close-overlay').click()
    await nextTick()
    expect(m.all('session-tools')).toHaveLength(0)
  })

  it('⛔ no button at all when nothing has been reported — absent, never `0`', async () => {
    await page.viewport(1200, 808)
    const m = await withTheCard(UNTOLD)
    // The card is drawn, with its other door.
    expect(visible(m.q('card-open-inputs'))).toBe(true)
    expect(m.all('open-session-tools')).toHaveLength(0)
    // ⚑ The pair: the very same mount DOES draw it when there is something to say.
    const other = await withTheCard(CODEX)
    expect(other.q('session-tools-count').innerText).toBe('3')
  })

  it('the count is quiet — it must not borrow the amber that means “you are blocked”', async () => {
    await page.viewport(1200, 808)
    // ⛔ **A card really waiting**: the attention badge is `v-if="props.waiting > 0"` and `waiting`
    // is DERIVED by the pane, so a fixture without one makes the comparison unreachable.
    const m = await withTheCard(CLAUDE, [
      permission('req_1'),
      { type: 'status', state: 'waiting_permission' } as TranscriptEvent,
    ])

    const badge = m.q('session-panel-badge')
    expect(
      visible(badge),
      'the attention badge must be on screen or this test compares nothing',
    ).toBe(true)
    const count = getComputedStyle(m.q('session-tools-count')).color
    expect(count, 'the tools count borrowed the attention badge’s ink').not.toBe(
      getComputedStyle(badge).color,
    )
    expect(count, 'the count is drawn in something').not.toBe('')
  })
})

/* ══════════════════════════════════ §10 · the count says WHEN it was true (444 relay 1) ══════ */

/**
 * 🔴 **A count that does not say when it was true** (444 relay 1).
 *
 * ⛔ **The observation.** A conversation started before `441` showed **15** tools and a new one
 * showed **16**; then the old one showed `create_project` too, once it was reopened. ⚑ Nothing was
 * broken — `agentToolsFor` runs at launch and at reopen and nowhere else, so a live conversation
 * keeps the set it was built with, and the fold's assignment lets the newest row win. 🔴 **The
 * defect was that no surface said of WHICH instant its number was true.**
 *
 * ⚠️ **Painted, because it is a chip a person has to be able to read.** A register the SSR string
 * contains and the window does not draw is a register nobody has (`brobot2-ssr-tests-pass-vacuously`).
 */
describe('§10 · the inventory says as-of-when (444 relay 1)', () => {
  it('🔴 the moment and its register are on screen, with no click', async () => {
    const { m } = await open(CLAUDE)
    const line = m.q('tools-as-of')
    expect(visible(line), 'the as-of line is not on screen').toBe(true)

    const chip = m.q('tools-register')
    expect(visible(chip)).toBe(true)
    // ⛔ **A chip with no words is a layer with no register**, whatever the projection says.
    expect((chip.textContent ?? '').trim()).toBe('observed')
    const box = chip.getBoundingClientRect()
    expect(box.width).toBeGreaterThan(30)
    expect(box.height).toBeGreaterThan(8)

    // …and the sentence beside it names the act that refreshes it, and never a window reload.
    const said = m.q('tools-as-of-moment').textContent ?? ''
    expect(said).toContain('Reopen the conversation to refresh.')
    expect(said).not.toMatch(/reload/i)
    // ⛔ Derived from the instant the fixture states, never typed here.
    expect(said).toContain(String(new Date(STATED_AT).getFullYear()))
  })

  /**
   * ⛔ **Nothing stated ⇒ nothing drawn.** This is what survives of this file's own rule 4 —
   * *"no invented time"* — after `444` filled the hole: an absent moment is silence, never
   * *"Time not reported"* and never a zero.
   */
  it('⛔ a conversation nobody has told us about draws no moment at all', async () => {
    const { m } = await open(UNTOLD)
    expect(m.host.querySelector('[data-cy="tools-as-of"]')).toBeNull()
    expect(m.host.querySelector('[data-cy="tools-register"]')).toBeNull()
    // ⚑ **The pair, in the same test**: the list's empty state IS drawn, so the sheet rendered
    // and the absence above is the moment's rather than the whole block's.
    expect(visible(m.q('catalog-empty'))).toBe(true)
    expect(m.q('catalog-empty').textContent).toContain('Tool list not reported')
  })

  /**
   * ⛔ **And a moment the formatter refuses draws nothing on screen either** (444, found
   * reviewing this diff). ⚠️ A guard on `null` alone let a NaN through as the fragment
   * `Stated .` — non-null, so `v-if="asOf !== null"` fired and the sheet drew it. This is the
   * mount that would have caught it.
   */
  it('⛔ a moment the formatter refuses draws no line at all', async () => {
    const { m } = await open({ ...CLAUDE, at: Number.NaN })
    expect(m.host.querySelector('[data-cy="tools-as-of"]')).toBeNull()
    // ⚑ The pair: the same fixture with a real moment DOES draw one, so the absence is the NaN's.
    unmountAll()
    const good = await open(CLAUDE)
    expect(visible(good.m.q('tools-as-of'))).toBe(true)
  })

  /**
   * ⚑ **THE PAIRED SAMPLE the relay asked for**: a conversation that has never been reopened shows
   * the moment of its launch, and one that has shows the newer row's. ⛔ Both drawn, in one test,
   * and the two moments must DIFFER — an equality against one re-read of a moving field measures
   * nothing.
   */
  it('🔴 a reopened conversation draws the newer moment, and a never-reopened one does not', async () => {
    const LATER = STATED_AT + 600_000
    const launched = await open(CLAUDE)
    const first = launched.m.q('tools-as-of-moment').textContent ?? ''
    unmountAll()

    const reopened = await open({ ...CLAUDE, at: LATER })
    const second = reopened.m.q('tools-as-of-moment').textContent ?? ''

    expect(first.length, 'the launch reading drew no moment').toBeGreaterThan(0)
    expect(second, 'the moment did not move when the row did').not.toBe(first)
    // ⛔ …and the SENTENCE is the same one on both — the moment moves, the explanation does not.
    for (const said of [first, second]) {
      expect(said).toContain('Reopen the conversation to refresh.')
    }
  })
})
