import { afterEach, describe, expect, it } from 'vitest'
import DocumentBody from '../../src/renderer/src/components/DocumentBody.vue'
import { applyTheme } from '../../src/renderer/src/lib/apply-theme'
import { contrastRatio } from '../../src/shared/themes/colour'
import { resolveTheme, type Theme } from '../../src/shared/themes/theme'
import brocrew from '../../resources/themes/brocrew/theme.json'
import crewNight from '../../resources/themes/crew-night/theme.json'
import synthwave from '../../resources/themes/synthwave/theme.json'
import { shippedDefined } from '../themes/fixtures'
import { EVERY_TEXT } from './a-page-that-uses-every-text'
import { mount, unmountAll } from './harness'
import { see, shownUnder } from './what-is-painted-under'

const DEFINED = shippedDefined()
const THEMES: readonly (readonly [string, Theme | null])[] = [
  ['Classic', null],
  ['Defined', DEFINED],
  ...[brocrew, crewNight, synthwave].map(
    (file) => [file.name, resolveTheme(file as unknown as Theme, DEFINED)] as const,
  ),
]

afterEach(() => {
  unmountAll()
  applyTheme(null)
})

/** Every element with words of its own, and how they read on what is under them. */
function readings(host: Element): { text: string; reads: number }[] {
  return [...host.querySelectorAll('.md-doc *, .view-raw')]
    .filter((one) =>
      [...one.childNodes].some(
        (child) => child.nodeType === Node.TEXT_NODE && child.textContent!.trim() !== '',
      ),
    )
    .map((one) => ({
      text: `${one.localName}: ${one.textContent!.trim().slice(0, 30)}`,
      reads: contrastRatio({ ...see(getComputedStyle(one).color), a: 1 }, shownUnder(one)),
    }))
}

describe.each(THEMES)('a page in %s', (_name, theme) => {
  it.each([
    ['as Markdown', false],
    ['in Raw', true],
  ])('can be read %s', (_view, raw) => {
    applyTheme(theme)
    const { host } = mount(DocumentBody, { source: EVERY_TEXT, raw }, { width: 700 })
    const all = readings(host)
    expect(all.length).toBeGreaterThan(raw ? 0 : 20)
    expect(all.filter(({ reads }) => reads < 4.5)).toEqual([])
  })
})
