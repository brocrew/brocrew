import { SUPPORTED_PROVIDERS } from '@brobot2/shared'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { page } from 'vitest/browser'
import { nextTick, type ComponentInternalInstance } from 'vue'
import ProgramStandingBadge from '../../src/renderer/src/components/ProgramStandingBadge.vue'
import SettingsScreen from '../../src/renderer/src/components/SettingsScreen.vue'
import {
  OPEN_AT_FIRST,
  PROVIDER_PARTS,
  partKey,
  type ProviderPart,
} from '../../src/renderer/src/lib/provider-parts'
import { providersBridge } from '../../look/fixtures/providers'
import { attributedUsageFixtures } from './provider-launch.fixture'
import { assertDrawn, drawnReady } from './drawn'
import { mount, unmountAll, visible, type Mounted } from './harness'

const ORIGINAL = { width: window.innerWidth, height: window.innerHeight }
const WIDTHS = [1180, 760] as const
const CY: Readonly<Record<ProviderPart, string>> = {
  version: 'provider-version',
  resources: 'provider-resources',
}
function forgetFolds(): void {
  for (const part of PROVIDER_PARTS) localStorage.removeItem(partKey(part))
  localStorage.removeItem('brobot2.providers.open.kept-rules')
}
beforeEach(forgetFolds)
afterEach(async () => {
  unmountAll()
  forgetFolds()
  Reflect.deleteProperty(window, 'api')
  await page.viewport(ORIGINAL.width, ORIGINAL.height)
})
async function screen(width: number, versions?: unknown, height = 900): Promise<Mounted> {
  await page.viewport(width, height)
  providersBridge()
  const checkAuth = window.api.runtime.checkProviderAuth
  window.api.runtime.checkProviderAuth = async (input) =>
    input.provider === 'opencode'
      ? { state: 'absent', reason: 'No fictional endpoint is configured.' }
      : checkAuth(input)
  const readUsage = window.api.runtime.providerUsage.bind(window.api.runtime)
  window.api.runtime.providerUsage = async () => attributedUsageFixtures(await readUsage())
  if (versions !== undefined)
    (window.api.runtime as { providerVersions: unknown }).providerVersions = async () => versions
  const m = mount(
    SettingsScreen,
    { capabilities: null, warnings: null, clock: Date.now() },
    { width, height },
  )
  await new Promise((done) => setTimeout(done, 80))
  await nextTick()
  await drawnReady()
  return m
}
function cardOf(m: Mounted, provider: string): HTMLElement {
  const found = m.host.querySelector<HTMLElement>(
    `[data-cy="provider-card"][data-provider="${provider}"]`,
  )
  expect(found).not.toBeNull()
  return found!
}
async function drawn(): Promise<void> {
  await new Promise((done) => setTimeout(done, 20))
  await nextTick()
  await drawnReady()
}
/** Shows the provider's card in place of the others. */
async function choose(m: Mounted, provider: string): Promise<void> {
  m.q(`provider-tile-${provider}`).click()
  await drawn()
}
/** The provider's Details sheet, opening it in place of another provider's. */
async function details(m: Mounted, provider: string): Promise<HTMLElement> {
  const own = cardOf(m, provider)
  const other = m.host.querySelector<HTMLElement>('[data-cy="provider-details-sheet"]')
  if (other !== null && own.contains(other)) return other
  other?.querySelector<HTMLButtonElement>('[data-cy="close-overlay"]')!.click()
  await choose(m, provider)
  own.querySelector<HTMLButtonElement>('[data-cy="provider-details"]')!.click()
  await drawn()
  return own.querySelector<HTMLElement>('[data-cy="provider-details-sheet"]')!
}
async function partOf(m: Mounted, provider: string, part: ProviderPart) {
  const section = (await details(m, provider)).querySelector<HTMLElement>(
    `[data-cy="${CY[part]}"]`,
  )!
  const press = section.querySelector<HTMLButtonElement>('h3 button.fold')!
  const body = document.getElementById(press.getAttribute('aria-controls') ?? '')
  return { section, press, body }
}
/** The fixture's provider versions, with Claude's program older than the tested one. */
async function claudeOlderThanTested() {
  providersBridge()
  const read = await window.api.runtime.providerVersions()
  return {
    ...read,
    claude: { ...read.claude, program: { ...read.claude.program!, standing: 'older-than-tested' } },
  }
}
const shown = (el: HTMLElement | null): boolean => {
  if (el === null || getComputedStyle(el).display === 'none') return false
  if (getComputedStyle(el).display !== 'contents') return el.getClientRects().length > 0
  return [...el.children].some((child) => child.getClientRects().length > 0)
}

describe('the Providers cards fit and each holds every part', () => {
  it.each(WIDTHS)('at %ipx cards share an edge without horizontal overflow', async (width) => {
    const m = await screen(width)
    const cards = m.all('provider-card')
    expect(cards.map((card) => card.dataset.provider)).toEqual([...SUPPORTED_PROVIDERS])
    const bounds: DOMRect[] = []
    for (const provider of SUPPORTED_PROVIDERS) {
      await choose(m, provider)
      bounds.push(cardOf(m, provider).getBoundingClientRect())
      expect(m.q('providers-screen').scrollWidth).toBeLessThanOrEqual(
        m.q('providers-screen').clientWidth,
      )
    }
    for (const boundsOfCard of bounds) {
      expect(boundsOfCard.left).toBeCloseTo(bounds[0]!.left, 1)
      expect(boundsOfCard.right).toBeCloseTo(bounds[0]!.right, 1)
      expect(boundsOfCard.right).toBeLessThanOrEqual(m.host.getBoundingClientRect().right)
    }
    for (const provider of ['claude', 'codex']) {
      for (const cy of ['provider-status', 'provider-models-fold'])
        expect(cardOf(m, provider).querySelector(`[data-cy="${cy}"]`)).not.toBeNull()
    }
    for (const provider of SUPPORTED_PROVIDERS) {
      expect(cardOf(m, provider).querySelector('[data-cy="provider-connections"]')).not.toBeNull()
      for (const part of PROVIDER_PARTS)
        expect((await details(m, provider)).querySelector(`[data-cy="${CY[part]}"]`)).not.toBeNull()
    }
  })
  it.each(['claude', 'codex'])('adding to %s does not stretch the other card', async (provider) => {
    const m = await screen(WIDTHS[0])
    const other = provider === 'claude' ? 'codex' : 'claude'
    // A card has a height only while its tile is the chosen one.
    await choose(m, other)
    const height = cardOf(m, other).getBoundingClientRect().height
    expect(height).toBeGreaterThan(0)
    await choose(m, provider)
    cardOf(m, provider).querySelector<HTMLButtonElement>('[data-cy="connection-add"]')!.click()
    await nextTick()
    m.q('connection-add-api-key').click()
    await drawn()
    assertDrawn(m.q('provider-key-input'), 'the key field', m.host)
    await choose(m, other)
    expect(cardOf(m, other).getBoundingClientRect().height).toBeCloseTo(height, 0)
    expect(m.all('connection-key-sheet')).toHaveLength(1)
  })
  it('the page’s own words end above cards even when the page must scroll', async () => {
    const m = await screen(WIDTHS[0], undefined, 220)
    const scroller = m.host.querySelector<HTMLElement>('.page')!
    expect(scroller.scrollHeight).toBeGreaterThan(scroller.clientHeight)
    const first = cardOf(m, 'claude').getBoundingClientRect().top
    for (const words of m.host.querySelectorAll<HTMLElement>('.page-head p'))
      expect(words.getBoundingClientRect().bottom).toBeLessThanOrEqual(first)
  })
})

describe('the same part-fold preferences apply to each provider', () => {
  it('the first visit keeps Version and Models folded and connection details visible', async () => {
    const m = await screen(WIDTHS[0])
    for (const provider of ['claude', 'codex']) {
      await choose(m, provider)
      const login = cardOf(m, provider).querySelector<HTMLElement>('[data-cy="provider-status"]')!
      expect(login.querySelector('h3 button.fold')).toBeNull()
      expect(login.closest('[data-cy="provider-connection"]')?.textContent).toContain(
        'Subscription',
      )
      expect(visible(login)).toBe(true)
      for (const part of PROVIDER_PARTS) {
        const { press, body } = await partOf(m, provider, part)
        expect(body).not.toBeNull()
        expect(body!.closest(`[data-cy="${CY[part]}"]`)).not.toBeNull()
        expect(press.getAttribute('aria-expanded')).toBe(String(OPEN_AT_FIRST[part]))
        expect(shown(body), `${provider} ${part}`).toBe(OPEN_AT_FIRST[part])
      }
      expect(
        shown((await details(m, provider)).querySelector('[data-cy="provider-version"] .bb-chip')),
      ).toBe(true)
    }
  })
  it('a folded part stays folded for the other provider and the next visit', async () => {
    const m = await screen(WIDTHS[0])
    ;(await partOf(m, 'claude', 'resources')).press.click()
    await nextTick()
    const codex = await partOf(m, 'codex', 'resources')
    expect(codex.press.getAttribute('aria-expanded')).toBe('false')
    expect(shown(codex.body)).toBe(false)
    ;(await partOf(m, 'codex', 'version')).press.click()
    await nextTick()
    expect(shown((await partOf(m, 'claude', 'version')).body)).toBe(true)
    unmountAll()
    const again = await screen(WIDTHS[0])
    expect((await partOf(again, 'claude', 'resources')).press.getAttribute('aria-expanded')).toBe(
      'false',
    )
    expect((await partOf(again, 'codex', 'version')).press.getAttribute('aria-expanded')).toBe(
      'true',
    )
  })
  it('a heading remains a keyboard-reachable button named by its word', async () => {
    const m = await screen(WIDTHS[0])
    const { press } = await partOf(m, 'codex', 'version')
    expect(press.tagName).toBe('BUTTON')
    expect(press.type).toBe('button')
    expect(press.tabIndex).toBe(0)
    expect(press.textContent?.trim()).toBe('Version')
    press.focus()
    expect(document.activeElement).toBe(press)
  })
  it('a folded part with a new warning still opens itself', async () => {
    const older = await claudeOlderThanTested()
    const m = await screen(WIDTHS[0], older)
    const warned = await partOf(m, 'claude', 'version')
    expect(warned.press.getAttribute('aria-expanded')).toBe('true')
    expect(shown(warned.body)).toBe(true)
    unmountAll()
    forgetFolds()
    const quiet = await screen(WIDTHS[0])
    expect((await partOf(quiet, 'claude', 'version')).press.getAttribute('aria-expanded')).toBe(
      'false',
    )
  })
  it('Kept rules folds under its heading and is remembered', async () => {
    const m = await screen(WIDTHS[0])
    await details(m, 'codex')
    const press = m.q('kept-rules-fold') as HTMLButtonElement
    const body = document.getElementById(press.getAttribute('aria-controls') ?? '')
    expect(press.textContent?.trim()).toBe('Kept rules')
    expect(press.getAttribute('aria-expanded')).toBe('true')
    expect(shown(body)).toBe(true)
    expect(m.q('kept-rules').textContent).toContain('None kept.')
    press.click()
    await nextTick()
    expect(press.getAttribute('aria-expanded')).toBe('false')
    expect(shown(body)).toBe(false)
    expect(shown(m.q('kept-rules-provider'))).toBe(false)
    unmountAll()
    const again = await screen(WIDTHS[0])
    await details(again, 'codex')
    expect(again.q('kept-rules-fold').getAttribute('aria-expanded')).toBe('false')
  })
})

describe('one badge draws a program standing', () => {
  it('the card band and the Version fold draw a tested and a warning program alike', async () => {
    const older = await claudeOlderThanTested()
    for (const [versions, warns] of [
      [undefined, false],
      [older, true],
    ] as const) {
      const m = await screen(WIDTHS[0], versions)
      const fold = (await details(m, 'claude')).querySelector<HTMLElement>(
        '[data-cy="provider-version"] .bb-chip',
      )
      const band = cardOf(m, 'claude').querySelector<HTMLElement>(
        '[data-cy="provider-band-facts"] .bb-chip',
      )
      for (const badge of [band, fold]) {
        expect(
          (badge as { __vueParentComponent?: ComponentInternalInstance } | null)
            ?.__vueParentComponent?.type,
        ).toBe(ProgramStandingBadge)
        expect(shown(badge)).toBe(true)
      }
      expect(fold!.textContent).toBe(band!.textContent)
      expect(fold!.className).toBe(band!.className)
      expect(band!.classList.contains('bb-chip--waiting')).toBe(warns)
      unmountAll()
    }
  })
})
