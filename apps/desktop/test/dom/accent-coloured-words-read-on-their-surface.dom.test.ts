import { listingOf } from '../lib/listing-of'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { nextTick } from 'vue'
import AgentInputPopup from '../../src/renderer/src/components/AgentInputPopup.vue'
import SideRail from '../../src/renderer/src/components/SideRail.vue'
import { userEvent } from 'vitest/browser'
import { settle, windowStage } from '../../look/fixtures/window'
import { applyTheme } from '../../src/renderer/src/lib/apply-theme'
import { contrastRatio, mixSrgb, type Rgba } from '../../src/shared/themes/colour'
import { resolveTheme } from '../../src/shared/themes/theme'
import { validateTheme } from '../../src/shared/themes/validate'
import { definedTheme as BASE } from './defined-theme.fixture'
import ConversationPane from '../../src/renderer/src/components/ConversationPane.vue'
import DocumentBody from '../../src/renderer/src/components/DocumentBody.vue'
import { mount, mountPickablePane, record, unmountAll } from './harness'
import { givenAnswer } from './what-this-agent-was-given.fixture'
import { painted } from './what-is-painted-under'

afterEach(() => {
  applyTheme(null)
  unmountAll()
  delete (window as { api?: unknown }).api
})

function lightAccent(): void {
  const read = validateTheme(
    {
      format: 1,
      id: 'light-accent',
      name: 'Light accent',
      extends: 'defined',
      content: { accent: '#4c6ef5' },
      // A page as white as the cards: the workflow's washes over it leave the links readable.
      shared: { page: 0 },
      // Its solid controls, white on the accent, take a darker fill of their own.
      tokens: { content: { 'accent-solid-bg': '#3b5bdb' } },
    },
    { assets: new Map(), builtIns: new Map([['defined', BASE]]) },
  )
  if (!read.ok) throw new Error(JSON.stringify(read.problems))
  applyTheme(resolveTheme(read.theme, BASE))
}

describe('accent-coloured words read on their surface', () => {
  it('a light accent: a card’s action draws the accent’s text form, at 4.5:1 or more', async () => {
    const read = validateTheme(
      {
        format: 1,
        id: 'light-accent',
        name: 'Light accent',
        extends: 'defined',
        content: { accent: '#4c6ef5' },
        // A page as white as the cards: the workflow's washes over it leave the links readable.
        shared: { page: 0 },
        // Its solid controls, white on the accent, take a darker fill of their own.
        tokens: { content: { 'accent-solid-bg': '#3b5bdb' } },
      },
      { assets: new Map(), builtIns: new Map([['defined', BASE]]) },
    )
    if (!read.ok) throw new Error(JSON.stringify(read.problems))
    applyTheme(resolveTheme(read.theme, BASE))
    const m = mount(
      windowStage({ titleBar: true, pane: { drawerTab: 'changes' } }),
      {},
      { width: 1180, height: 800 },
    )
    await settle()
    const link = m.host.querySelector('.card-section .text-action')
    expect(link, 'the card offers its action').not.toBeNull()
    const card = painted(getComputedStyle(link!.closest('.card-section')!).backgroundColor)
    const ink = painted(getComputedStyle(link!).color)
    const raw = painted('#4c6ef5')
    expect(contrastRatio(raw, card)).toBeLessThan(4.5)
    expect(ink).not.toEqual(raw)
    expect(contrastRatio(ink, card)).toBeGreaterThanOrEqual(4.5)
  })

  it('the same accent: a join line, on the strong tint, reads at 4.5:1 or more', async () => {
    lightAccent()
    ;(window as { api?: unknown }).api = {
      runtime: { whatThisAgentWasGiven: vi.fn(async () => givenAnswer()) },
    }
    const m = mount(
      AgentInputPopup as never,
      {
        sessionId: 'sess_1',
        provider: 'claude',
        who: 'Ada',
        profile: 'designer',
        state: record([]).transcript,
        startLoaded: true,
      },
      { width: 1000, height: 800 },
    )
    // The popup opens in the overlay's light scope, as the app shows it.
    m.host.setAttribute('data-chat-theme', 'light')
    const settle = async (): Promise<void> => {
      for (let i = 0; i < 4; i += 1) await nextTick()
      await new Promise((done) => setTimeout(done, 0))
    }
    await settle()
    // A join line sits between the parts of a tab; look through the tabs for one.
    let join = m.host.querySelector('.join:not(.inner)')
    for (let tab = 0; join === null && tab < 6; tab += 1) {
      const press = m.host.querySelector<HTMLElement>(`[data-cy="input-tab-${tab}"]`)
      if (!press) continue
      press.click()
      await settle()
      join = m.host.querySelector('.join:not(.inner)')
    }
    expect(join, 'what the agent receives draws a join line').not.toBeNull()
    const fill = painted(getComputedStyle(join!).backgroundColor)
    const ink = painted(getComputedStyle(join!).color)
    expect(contrastRatio(ink, fill)).toBeGreaterThanOrEqual(4.5)
  })

  it('the new-conversation button under the pointer: its words read on the tint the check measures', async () => {
    const own = {
      format: 1,
      id: 'light-frame',
      name: 'Light frame',
      extends: 'defined',
      frame: { ink: '#1b2238', paper: '#ffffff', accent: '#7048e8' },
      content: { accent: '#4338ca' },
      shared: { tint: 22 },
    }
    const read = validateTheme(own, {
      assets: new Map(),
      builtIns: new Map([['defined', BASE]]),
    })
    expect(read.ok).toBe(true)
    applyTheme(resolveTheme(own as never, BASE))
    ;(window as { api?: unknown }).api = {
      runtime: {
        listConversations: listingOf(async () => []),
      },
    }
    const m = mount(
      SideRail,
      { open: [], activeId: null, place: null },
      { width: 251.68, height: 600 },
    )
    await nextTick()
    const button = m.host.querySelector<HTMLElement>('.new-conversation-button')
    expect(button, 'the menu offers a new conversation').not.toBeNull()
    const rest = contrastRatio(
      painted(getComputedStyle(button!).color),
      painted(getComputedStyle(button!).backgroundColor),
    )
    await userEvent.hover(button!)
    const hovered = contrastRatio(
      painted(getComputedStyle(button!).color),
      painted(getComputedStyle(button!).backgroundColor),
    )
    expect(rest).toBeGreaterThanOrEqual(4.5)
    expect(hovered).toBeLessThan(4.5)
  })

  it('a light accent with no tint: the right-hand panel’s accent words on the accent’s mixes', async () => {
    const own = {
      format: 1,
      id: 'no-tint',
      name: 'No tint',
      extends: 'defined',
      content: { accent: '#7582df' },
      shared: { page: 0, tint: 0 },
    }
    const read = validateTheme(own, {
      assets: new Map(),
      builtIns: new Map([['defined', BASE]]),
    })
    expect(read.ok).toBe(true)
    applyTheme(resolveTheme(own as never, BASE))
    const window_ = mount(windowStage({ titleBar: true }), {}, { width: 1180, height: 800 })
    await settle()
    const press = window_.host.querySelector<HTMLButtonElement>('[data-cy="card-run-compact"]')
    expect(press?.disabled, 'compacting is offered').toBe(false)
    press!.click()
    await settle()
    const door = window_.host.querySelector<HTMLElement>('.door-compact')
    expect(door, 'the compact door is open').not.toBeNull()
    expectOnMix('the compact door', door!, door!, 10)
    files.unmount()
    window_.unmount()
    // The effort is a button where the model can be changed; under the pointer it sits on the 8% mix.
    const pane = mountPickablePane(ConversationPane)
    await settleLong()
    const effort = pane.host.querySelector<HTMLElement>('[data-cy="card-run-effort"]')
    expect(effort?.tagName, 'the effort can be changed').toBe('BUTTON')
    await userEvent.hover(effort!)
    expectOnMix(
      'the effort, under the pointer',
      effort!,
      effort!.querySelector('.run-figure-value')!,
      8,
    )
  })

  it('a document’s link, at its own share of the accent, on the document’s paper', async () => {
    const own = {
      format: 1,
      id: 'grey-on-black',
      name: 'Grey on black',
      extends: 'defined',
      content: { ink: '#ffffff', paper: '#000000', accent: '#5c5c5c' },
      shared: { page: 0, tint: 0 },
      status: { waiting: '#ffffff', success: '#ffffff', danger: '#ffffff', auto: '#ffffff' },
    }
    const read = validateTheme(own, {
      assets: new Map(),
      builtIns: new Map([['defined', BASE]]),
    })
    expect(read.ok).toBe(true)
    applyTheme(resolveTheme(own as never, BASE))
    const m = mount(
      DocumentBody,
      { source: 'Read [the guide](https://example.com) first.' },
      { width: 600, height: 400 },
    )
    m.host.setAttribute('data-chat-theme', 'light')
    await nextTick()
    const link = m.host.querySelector<HTMLElement>('.md-doc a')
    expect(link, 'the document draws its link').not.toBeNull()
    const ink = painted(getComputedStyle(link!).color)
    const paper = painted(getComputedStyle(link!.closest('.doc-paper')!).backgroundColor)
    expect(contrastRatio(ink, paper)).toBeLessThan(4.5)
  })
})

function expectOnMix(what: string, box: HTMLElement, words: HTMLElement, share: number): void {
  const ink = painted(getComputedStyle(words).color)
  const fill = painted(getComputedStyle(box).backgroundColor)
  const accent = painted(resolved(box, 'var(--accent)'))
  const panel = painted(resolved(box, 'var(--panel)'))
  expect(fill, `${what}: the ${share}% mix`).toSatisfy((c: Rgba) =>
    near(c, mixSrgb(accent, share, panel)),
  )
  expect(contrastRatio(ink, fill), what).toBeLessThan(4.5)
}

async function settleLong(): Promise<void> {
  for (let i = 0; i < 5; i += 1) {
    await new Promise((resolve) => setTimeout(resolve, 10))
    await nextTick()
  }
}

function resolved(at: HTMLElement, css: string): string {
  const probe = document.createElement('i')
  probe.style.color = css
  at.append(probe)
  const out = getComputedStyle(probe).color
  probe.remove()
  return out
}

function near(a: Rgba, b: Rgba): boolean {
  return Math.abs(a.r - b.r) <= 1 && Math.abs(a.g - b.g) <= 1 && Math.abs(a.b - b.b) <= 1
}
