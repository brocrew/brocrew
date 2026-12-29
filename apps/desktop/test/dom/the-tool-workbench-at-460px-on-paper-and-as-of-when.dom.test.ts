import type { TranscriptEvent } from '../../src/shared/conversation-events'
import { afterEach, describe, expect, it } from 'vitest'
import { page } from 'vitest/browser'
import { nextTick } from 'vue'
import ConversationPane from '../../src/renderer/src/components/ConversationPane.vue'
import type { SessionRecord } from '../../src/renderer/src/lib/session-record'
import type { ToolRegistry } from '../../src/renderer/src/lib/transcript'
import { META, mount, paneProps, record, unmountAll, visible, type Mounted } from './harness'
import { givenAnswer } from './what-this-agent-was-given.fixture'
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

afterEach(async () => {
  await cleanUp()
  delete (window as { api?: unknown }).api
})

/* ──────────────────────────────────────────────── §7 · the narrow layout, and the way back ────── */

/** The popup's Tools tab, whichever place in the row the provider's order gives it. */
const toolsTab = (host: HTMLElement): HTMLElement | undefined =>
  [...host.querySelectorAll<HTMLElement>('[role="tab"]')].find((tab) =>
    /^\d Tools$/.test(tab.textContent?.trim() ?? ''),
  )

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
 * 🔴 **The door — the half of `358` that answers *"I could not find them."*** One button on the
 * Agent panel, "Instructions, memory and tools", and the tools sheet in its Tools tab.
 *
 * ⚠️ **Mounted through `ConversationPane`**, which owns the popup and passes it the conversation's
 * control, so the test reaches the sheet the way a person does.
 */
describe('§9 · reaching the workbench from the conversation (358)', () => {
  const withTools = (tools: ToolRegistry, events: TranscriptEvent[] = []): SessionRecord => {
    const r = record([{ type: 'status', state: 'idle' } as never, ...events])
    r.control.tools = tools
    return r
  }

  const answered = async () => ({ ...givenAnswer(), sessionId: META.sessionId })

  /** The pane with the Agent panel open on its card, whose one button opens the popup. */
  async function withTheCard(
    tools: ToolRegistry,
    whatThisAgentWasGiven: () => Promise<unknown> = answered,
  ): Promise<Mounted> {
    ;(window as { api?: unknown }).api = { runtime: { whatThisAgentWasGiven } }
    const m = mount(
      ConversationPane,
      paneProps({ record: withTools(tools), drawerOpen: true, drawerTab: 'open' }),
      { width: 1200, height: 808 },
    )
    await nextTick()
    return m
  }

  it('⛔ one button opens the popup, and its Tools tab draws the tools sheet', async () => {
    await page.viewport(1200, 808)
    const m = await withTheCard(CLAUDE)

    // One button on the card, and no other way in: no Tools button and no count beside it.
    const door = m.q('card-open-inputs')
    expect(visible(door)).toBe(true)
    expect(door.innerText.replace(/\s+/g, ' ').trim()).toBe('Instructions, memory and tools')
    expect(m.all('open-session-tools')).toHaveLength(0)
    expect(m.all('session-tools-count')).toHaveLength(0)
    expect(m.all('session-tools')).toHaveLength(0)

    door.click()
    await expect.poll(() => toolsTab(m.host)).toBeDefined()
    toolsTab(m.host)!.click()
    await expect.poll(() => m.all('session-tools').length).toBe(1)
    expect(visible(m.q('session-tools'))).toBe(true)
    expect(m.q('tools-title').innerText).toBe('Tools')
    expect(m.q('tools-read-only').innerText.toLowerCase()).toContain('read-only')
    // The popup owns the closing: the sheet in its tab draws no ✕ of its own.
    expect(m.q('session-tools').querySelector('[data-cy="close-overlay"]')).toBeNull()
  })

  it('⛔ the tools stay reachable while what it was given is read, and when it cannot be', async () => {
    await page.viewport(1200, 808)
    const reads: [string, () => Promise<unknown>][] = [
      ['pending', () => new Promise(() => {})],
      ['failed', async () => Promise.reject(new Error('Fictional read failure.'))],
    ]
    for (const [state, read] of reads) {
      const m = await withTheCard(CLAUDE, read)
      m.q('card-open-inputs').click()
      await expect.poll(() => m.all('session-tools').length, { message: state }).toBe(1)
      expect(visible(m.q('session-tools')), state).toBe(true)
      expect(toolsTab(m.host), state).toBeUndefined()
      if (state === 'failed')
        await expect.poll(() => m.q('input-popup-why').textContent).toContain('Try Read again.')
      unmountAll()
    }
  })

  it('⛔ no count anywhere on the card, whatever the conversation reported', async () => {
    await page.viewport(1200, 808)
    for (const tools of [CLAUDE, CODEX, UNTOLD]) {
      const m = await withTheCard(tools)
      expect(visible(m.q('card-open-inputs'))).toBe(true)
      expect(m.all('session-tools-count')).toHaveLength(0)
      unmountAll()
    }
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
