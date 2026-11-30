import { afterEach, describe, expect, it } from 'vitest'
import { nextTick } from 'vue'
import ProvidersScreen from '../../src/renderer/src/components/ProvidersScreen.vue'
import ProviderMark from '../../src/renderer/src/components/ProviderMark.vue'
import { CODEX_MARK } from '../../../../packages/shared/src/providers/codex-mark'
import type { ProviderCapabilityMap } from '../../src/shared/runtime-ipc'
import { applyTheme } from '../../src/renderer/src/lib/apply-theme'
import { resolveTheme, type Theme } from '../../src/shared/themes/theme'
import { validateTheme } from '../../src/shared/themes/validate'
import definedFile from '../../resources/themes/defined/theme.json'
import synthwaveFile from '../../resources/themes/synthwave/theme.json'
import { providersBridge } from '../../look/fixtures/providers'
import { mount, unmountAll } from './harness'
import { allProviderCapabilities } from '../../../../packages/runtime/src/capabilities'

afterEach(() => {
  applyTheme(null)
  delete (window as unknown as { api?: unknown }).api
  unmountAll()
})

const PAPER: Theme = {
  format: 1,
  id: 'paper-provider-marks',
  name: 'Paper provider marks',
  content: { scheme: 'light', paper: '#ffffff' },
}

function synthwave(): Theme {
  const base = validateTheme(definedFile, { assets: new Map(), builtIns: new Map(), builtIn: true })
  if (!base.ok) throw new Error(JSON.stringify(base.problems))
  const found = validateTheme(synthwaveFile, {
    assets: new Map(),
    builtIns: new Map([['defined', base.theme]]),
    builtIn: true,
  })
  if (!found.ok) throw new Error(JSON.stringify(found.problems))
  return resolveTheme(found.theme, base.theme)
}

/** The mark and name a person sees for Codex: the header of its drawer on the Providers screen. */
async function drawerHead(capabilities: ProviderCapabilityMap | null): Promise<HTMLElement> {
  providersBridge()
  const view = mount(
    ProvidersScreen,
    { capabilities, warnings: { walls: [], unread: false }, clock: 0 },
    { width: 1180, height: 900 },
  )
  const settle = async () => {
    for (let i = 0; i < 5; i++) {
      await nextTick()
      await new Promise((done) => setTimeout(done, 0))
    }
  }
  await settle()
  view.host
    .querySelector<HTMLButtonElement>('[data-cy="provider-row"][data-provider="codex"]')!
    .click()
  await settle()
  return view.q('provider-drawer').querySelector<HTMLElement>('.drawer-head')!
}

function visibleBlossom(host: HTMLElement, variant: 'black' | 'white', size: number): void {
  const mark = host.querySelector<HTMLElement>('[data-provider-mark="codex"]')
  expect(mark, 'the real drawer drew no Codex mark').not.toBeNull()
  expect(getComputedStyle(mark!).width).toBe(`${size}px`)
  expect(getComputedStyle(mark!).height).toBe(`${size}px`)
  expect(mark!.getBoundingClientRect().width).toBeGreaterThan(0)
  const black = mark!.querySelector<HTMLImageElement>('.provider-mark__on-light')!
  const white = mark!.querySelector<HTMLImageElement>('.provider-mark__on-dark')!
  expect(black.getAttribute('src')).toBe(CODEX_MARK.onLight)
  expect(white.getAttribute('src')).toBe(CODEX_MARK.onDark)
  expect(getComputedStyle(black).display).toBe(variant === 'black' ? 'block' : 'none')
  expect(getComputedStyle(white).display).toBe(variant === 'white' ? 'block' : 'none')
}

describe('provider marks beside the provider name', () => {
  it('draws the descriptor mark in the drawer while capabilities are pending', async () => {
    const head = await drawerHead(null)
    expect(head.querySelector('h2')?.textContent).toBe('Codex')
    expect(
      head.querySelector('[data-provider-mark="codex"]')?.querySelectorAll('img'),
    ).toHaveLength(2)
  })

  it('keeps an answered capability mark ahead of the descriptor', async () => {
    const declared = allProviderCapabilities()
    const head = await drawerHead({
      ...declared,
      codex: { ...declared.codex, mark: { state: 'available', kind: 'letter' } },
    })
    const mark = head.querySelector('[data-provider-mark="codex"]')!
    expect(mark.textContent).toBe('C')
    expect(mark.querySelectorAll('img')).toHaveLength(0)
  })

  it('does not infer artwork from an unknown provider id without supplied visual facts', () => {
    const view = mount(ProviderMark, { provider: 'fictional-native-id', name: 'Fable' })
    const mark = view.host.querySelector('[data-provider-mark="fictional-native-id"]')!
    expect(mark.textContent?.trim()).toBe('')
    expect(mark.querySelectorAll('img')).toHaveLength(0)
  })

  it('falls back to the descriptor mark when an older capability map has no mark', async () => {
    const complete = allProviderCapabilities()
    const head = await drawerHead({
      ...complete,
      codex: { ...complete.codex, mark: undefined },
    } as unknown as ProviderCapabilityMap)
    expect(head.querySelector('h2')?.textContent).toBe('Codex')
    expect(
      head.querySelector('[data-provider-mark="codex"]')?.querySelectorAll('img'),
    ).toHaveLength(2)
  })

  it('draws supplied artwork for an opaque fictional provider id', () => {
    const view = mount(ProviderMark, {
      provider: 'fictional-native-id',
      name: 'Fable',
      mark: CODEX_MARK,
    })
    const mark = view.host.querySelector('[data-provider-mark="fictional-native-id"]')!
    expect(mark.querySelectorAll('img')).toHaveLength(2)
    expect(mark.querySelector('.provider-mark__on-light')?.getAttribute('src')).toBe(
      CODEX_MARK.onLight,
    )
    expect(mark.querySelector('.provider-mark__on-dark')?.getAttribute('src')).toBe(
      CODEX_MARK.onDark,
    )
    expect(mark.textContent?.trim()).toBe('')
  })

  it('shows an app-owned orange C for Claude at both card and setup sizes', () => {
    for (const size of ['card', 'setup'] as const) {
      const view = mount(ProviderMark, {
        provider: 'claude',
        mark: { state: 'available', kind: 'letter' },
        size,
      })
      const mark = view.host.querySelector<HTMLElement>('[data-provider-mark="claude"]')!
      expect(mark.textContent).toBe('C')
      expect(mark.querySelectorAll('svg, img')).toHaveLength(0)
      const accentSample = document.createElement('span')
      accentSample.style.backgroundColor = 'var(--accent)'
      mark.append(accentSample)
      expect(
        getComputedStyle(mark.querySelector<HTMLElement>('.provider-mark__letter')!)
          .backgroundColor,
      ).toBe(getComputedStyle(accentSample).backgroundColor)
      accentSample.remove()
      expect(getComputedStyle(mark).width).toBe(size === 'card' ? '28px' : '22px')
      view.unmount()
    }
  })

  it('uses the official black Blossom on paper and the white Blossom on dark chrome', () => {
    const view = mount(ProviderMark, { provider: 'codex', mark: CODEX_MARK })
    const mark = view.host.querySelector<HTMLElement>('[data-provider-mark="codex"]')!
    const black = mark.querySelector<HTMLImageElement>('.provider-mark__on-light')!
    const white = mark.querySelector<HTMLImageElement>('.provider-mark__on-dark')!
    expect(black.getAttribute('src')).toBe(CODEX_MARK.onLight)
    expect(white.getAttribute('src')).toBe(CODEX_MARK.onDark)
    expect(getComputedStyle(mark).width).toBe('28px')

    expect(getComputedStyle(black).display).toBe('none')
    expect(getComputedStyle(white).display).toBe('block')
    view.host.dataset.chatTheme = 'light'
    expect(getComputedStyle(black).display).toBe('block')
    expect(getComputedStyle(white).display).toBe('none')
  })

  it('uses the surface scheme in the real provider drawer, even when their scope is called light', async () => {
    const host = await drawerHead(allProviderCapabilities())
    applyTheme(PAPER)
    expect(document.documentElement.dataset.contentScheme).toBe('light')
    visibleBlossom(host, 'black', 22)

    applyTheme(synthwave())
    expect(document.documentElement.dataset.contentScheme).toBe('dark')
    visibleBlossom(host, 'white', 22)

    applyTheme(null)
    expect(document.documentElement.dataset.contentScheme).toBeUndefined()
    visibleBlossom(host, 'black', 22)
  })
})
