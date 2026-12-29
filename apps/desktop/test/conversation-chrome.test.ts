import { describe, expect, it } from 'vitest'
import {
  attentionTraces,
  DEFAULT_TAB,
  drawerFit,
  drawerSize,
  DRAWER_TABS,
  DRAWER_W_MIN,
  isDrawerTab,
  TRANSCRIPT_MIN,
  type DrawerTab,
} from '../src/renderer/src/lib/drawer'
import { DRAWER_W_MAX } from './lib/drawer-widths'
import {
  usePersistentChoice,
  usePersistentToggle,
  type ToggleStorage,
} from '../src/renderer/src/composables/usePersistentToggle'

/**
 * The rules half of 080 — the drawer's arithmetic, its memory, and the attention model.
 *
 * The chrome itself is asserted next door in `conversation-chrome.render.test.ts`; this is
 * everything that can be decided without rendering anything, which is deliberately most of it.
 * Chrome is the part of a UI that gets verified by eye, and 067 has still not bought us a DOM
 * harness — so every rule that COULD be a function is one, and this file is why.
 */

describe('the tab set', () => {
  it('puts Work next to Agent and keeps Info last', () => {
    expect(DRAWER_TABS.map((tab) => tab.id)).toEqual(['open', 'changes', 'info'])
    expect(DEFAULT_TAB).toBe('open')
  })
  it('gives each tab a distinct icon', () => {
    const icons = DRAWER_TABS.map((tab) => tab.icon)
    expect(new Set(icons).size).toBe(icons.length)
  })
})

describe('a remembered tab is validated, never trusted', () => {
  const fake = (seed: Record<string, string> = {}): ToggleStorage & { seen: typeof seed } => ({
    seen: seed,
    getItem: (key) => seed[key] ?? null,
    setItem: (key, value) => {
      seed[key] = value
    },
  })

  it('accepts every live tab and rejects anything else', () => {
    for (const tab of DRAWER_TABS) expect(isDrawerTab(tab.id)).toBe(true)
    expect(isDrawerTab('changes')).toBe(true)
    expect(isDrawerTab('paths')).toBe(false)
    expect(isDrawerTab('')).toBe(false)
    expect(isDrawerTab(null)).toBe(false)
    expect(isDrawerTab(undefined)).toBe(false)
  })

  it('falls back when the retired Events tab was left open', () => {
    const store = fake({ 'brobot2.drawerTab': 'events' })
    expect(
      usePersistentChoice<DrawerTab>('brobot2.drawerTab', 'open', isDrawerTab, store).value,
    ).toBe(DEFAULT_TAB)
  })

  it('falls back to Open when the stored value is one a LATER build retired', () => {
    // ⚠️ The case the validation exists for. A preference outlives the build that wrote it: rename
    // a tab and every machine that had it selected opens the drawer on nothing, with the cause
    // sitting in a store nobody thinks to look in.
    const store = fake({ 'brobot2.drawerTab': 'paths' })
    expect(
      usePersistentChoice<DrawerTab>('brobot2.drawerTab', 'open', isDrawerTab, store).value,
    ).toBe('open')
  })

  it('a remembered Controls tab lands on Open, where its settings went', () => {
    // The retired tab a real machine holds: its model, plan and approval mode are on the Open tab's
    // agent card, so the fallback is also where a person finds them.
    expect(isDrawerTab('controls')).toBe(false)
    const store = fake({ 'brobot2.drawerTab': 'controls' })
    expect(
      usePersistentChoice<DrawerTab>('brobot2.drawerTab', DEFAULT_TAB, isDrawerTab, store).value,
    ).toBe('open')
    // The control: a tab that still exists is restored by the same call.
    const kept = fake({ 'brobot2.drawerTab': 'info' })
    expect(
      usePersistentChoice<DrawerTab>('brobot2.drawerTab', DEFAULT_TAB, isDrawerTab, kept).value,
    ).toBe('info')
  })

  it('survives having no storage at all — a preference must not break a render', () => {
    expect(
      usePersistentChoice<DrawerTab>('brobot2.drawerTab', 'info', isDrawerTab, null).value,
    ).toBe('info')
  })

  /**
   * The drawer defaults to visible, but either stored toggle choice overrides that default.
   * In particular, a stored `false` must survive launch.
   */
  it('the drawer starts OPEN on a machine that has never opened it (385 §2)', () => {
    expect(usePersistentToggle('brobot2.drawerOpen', true, fake()).value).toBe(true)
    // ⚑ …and a person who shut it keeps it shut. Without this, "flip the default" and "open the
    // drawer on every launch" are the same test.
    expect(
      usePersistentToggle('brobot2.drawerOpen', true, fake({ 'brobot2.drawerOpen': 'false' }))
        .value,
    ).toBe(false)
  })
})

describe('the squeeze: the transcript always wins (079 §4)', () => {
  /**
   * The docked drawer responds within 360–560 px; preview widths of 463 and 532 px lie inside
   * those bounds.
   */
  it('docks from the floor’s room up, and the boundary is exact', () => {
    expect(drawerFit(TRANSCRIPT_MIN + DRAWER_W_MIN)).toBe('docked')
    expect(drawerFit(TRANSCRIPT_MIN + DRAWER_W_MIN - 1)).toBe('overlay')
    expect(drawerFit(2400)).toBe('docked')
  })

  it('limits a requested width to the space left when docked or floating', () => {
    // Whoever drags it that wide keeps 360 of the conversation beside it.
    expect(drawerSize(1068, 560).width).toBe(560)
    expect(drawerSize(1068, 900).width).toBe(708)
    expect(drawerSize(1334, 1000).width).toBe(974)
    // While its computer is away the header needs more, so the conversation keeps that.
    expect(drawerSize(1068, 900, true)).toMatchObject({ width: 632, belowHeader: false })
    expect(drawerSize(796, 480).width).toBe(480)
    expect(drawerSize(796, 560)).toMatchObject({ width: 560, belowHeader: true })
    for (const away of [true, false]) {
      for (let available = 360; available < TRANSCRIPT_MIN + DRAWER_W_MIN; available++) {
        const size = drawerSize(available, 560, away)
        expect(size.width).toBe(Math.min(available, 560))
        expect(size.belowHeader).toBe(available - size.width < (away ? 436 : 300))
      }
    }
    expect(drawerSize(796, 300).width).toBe(360)
    expect(drawerSize(660.32, 480, true)).toMatchObject({ belowHeader: true, width: 480, max: 560 })
    expect(drawerSize(796, 360, true).belowHeader).toBe(false)
    expect(drawerSize(796, 480, true).belowHeader).toBe(true)
    expect(drawerSize(796, 480, false).belowHeader).toBe(false)
    expect(drawerSize(320, 560).width).toBe(320)
  })

  it('takes the whole room on request, below the header, and gives the chosen width back', () => {
    for (const available of [796, 1334])
      expect(drawerSize(available, 480, false, true)).toMatchObject({
        fit: 'overlay',
        belowHeader: true,
        width: available,
      })
    expect(drawerSize(1334, 480)).toMatchObject({ fit: 'docked', width: 480 })
  })

  it('starts at the normal, wide and floating widths before the first resize', () => {
    expect(drawerSize(1068.33).width).toBe(440)
    expect(drawerSize(920.6).width).toBe(360)
    expect(drawerSize(1333.81).width).toBe(530)
    expect(drawerSize(796)).toMatchObject({ width: 394, belowHeader: false })
    expect(drawerSize(796, undefined, true)).toMatchObject({ width: 360, belowHeader: false })
    expect(drawerSize(2400).width).toBe(DRAWER_W_MAX)
  })

  it('shares extra space without shrinking either docked column as the pane grows', () => {
    const floor = TRANSCRIPT_MIN + DRAWER_W_MIN
    let previous = drawerSize(floor).width
    expect(previous).toBe(DRAWER_W_MIN)
    for (let width = floor + 1; width <= 1600; width++) {
      const next = drawerSize(width).width
      expect([0, 1]).toContain(next - previous)
      previous = next
    }
  })

  it('the reading column NEVER computes below its floor while the drawer is docked', () => {
    // The property, rather than examples of it: for every width where the drawer is still a column,
    // what is left for the transcript is at least the floor. This is the whole promise.
    for (let width = TRANSCRIPT_MIN + DRAWER_W_MIN; width < 2200; width += 7) {
      expect(drawerFit(width)).toBe('docked')
      expect(
        width - drawerSize(width).width,
        `transcript crushed at ${width}px`,
      ).toBeGreaterThanOrEqual(TRANSCRIPT_MIN)
    }
  })
})

describe('a waiting card, inside the open panel', () => {
  it('dots the Agent tab, and names it on every other one', () => {
    for (const waiting of [1, 2, 9])
      for (const { id: tab } of DRAWER_TABS)
        expect(attentionTraces({ waiting, tab }), `${waiting} ${tab}`).toEqual({
          tabDot: true,
          crossTab: tab !== 'open',
        })
  })

  it('leaves no mark once it is answered', () => {
    for (const { id: tab } of DRAWER_TABS)
      expect(attentionTraces({ waiting: 0, tab })).toEqual({ tabDot: false, crossTab: false })
  })
})
