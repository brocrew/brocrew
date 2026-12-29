import { afterEach, expect, it, vi } from 'vitest'
import { nextTick } from 'vue'
import { fictionalPlugins } from '../../look/fixtures/plugins'
import { HARK, JOB_CARDS, LARK, speechChoices } from '../../look/fixtures/plugin-jobs'
import { settingsWindow } from '../../look/fixtures/settings-window'
import { applyTheme } from '../../src/renderer/src/lib/apply-theme'
import type { PluginCard } from '../../src/shared/plugin-settings'
import { mount, unmountAll } from './harness'

afterEach(() => {
  unmountAll()
  applyTheme(null)
  Reflect.deleteProperty(window, 'api')
})
const settled = async () => {
  for (let i = 0; i < 16; i++) await nextTick()
}
async function page(
  cards: readonly PluginCard[],
  hears: Parameters<typeof speechChoices>[0] = { chosen: null, plugins: [HARK, LARK] },
  speaks: Parameters<typeof speechChoices>[1] = { chosen: LARK, plugins: [LARK], decided: true },
) {
  const f = fictionalPlugins()
  f.set([...cards])
  const settings = settingsWindow('plugins', 'classic', f.client)
  // The window's fixture lays down the bridges it needs; these go on top.
  const choices = speechChoices(hears, speaks)
  const m = mount(settings, {}, { width: 1100, height: 720 })
  await vi.waitFor(() => expect(m.all('plugin-card')).toHaveLength(cards.length))
  await settled()
  const pills = () => [...document.querySelectorAll<HTMLElement>('[data-cy^="plugins-job-"]')]
  return {
    ...choices,
    pills: () => pills().map((one) => one.textContent!.trim()),
    press: async (word: string) => {
      pills()
        .find((one) => one.textContent!.trim() === word)!
        .click()
      await settled()
    },
    shown: () => m.all('plugin-card').map((one) => one.dataset.plugin),
    says: (cy: string) => document.querySelector(`[data-cy="${cy}"]`)?.textContent?.trim(),
  }
}

it('shows the plugins of one job, and who hears', async () => {
  const p = await page(JOB_CARDS)
  expect(p.pills()).toEqual(['All', 'Speech to text', 'Read aloud'])
  expect(p.says('plugins-who-hears')).toBeUndefined()
  await p.press('Speech to text')
  expect(p.shown()).toEqual([HARK.id, LARK.id])
  expect(p.says('plugins-who-hears')).toBe(
    'In use: This Mac. Change it in a conversation, at the microphone.',
  )
  expect(p.says('speaking')).toBeUndefined()
  p.hearing.turnsTo({ chosen: null, plugins: [] })
  await settled()
  expect(p.says('plugins-who-hears')).toBe('In use: This Mac.')
  await p.press('All')
  expect(p.shown()).toHaveLength(JOB_CARDS.length)
})

it('has a person choose there who reads aloud, one at a time', async () => {
  const p = await page(JOB_CARDS)
  await p.press('Read aloud')
  expect(p.shown()).toEqual([LARK.id, 'fictional-wren'])
  expect(p.says('speaking')).toContain(LARK.note)
  const marked = () =>
    [...document.querySelectorAll<HTMLInputElement>('[data-cy^="speaking-choose-"]')]
      .filter((one) => one.checked)
      .map((one) => one.dataset.cy)
  expect(marked()).toEqual([`speaking-choose-${LARK.id}`])
  document.querySelector<HTMLInputElement>('[data-cy="speaking-choose-own"]')!.click()
  await settled()
  expect(marked()).toEqual(['speaking-choose-own'])
})

it('has the choice of who reads aloud there only', async () => {
  const p = await page(JOB_CARDS)
  expect(p.says('speaking')).toBeUndefined()
  document.querySelector<HTMLElement>('[data-cy="settings-tab-general"]')!.click()
  await vi.waitFor(() => expect(p.says('attention-signals')).toBeDefined())
  await settled()
  expect(document.querySelector('[data-cy^="speaking"]')).toBeNull()
})

it.each([
  ['cards without words', JOB_CARDS.map((card) => ({ ...card, kinds: undefined }))],
  ['no cards at all', []],
])('lets a person leave a plugin that does not answer, with %s', async (_, cards) => {
  const away = { chosen: LARK, plugins: null }
  const p = await page(cards, away, { ...away, decided: true })
  expect(p.pills()).toEqual(['All', 'Speech to text', 'Read aloud'])
  await p.press('Read aloud')
  expect(p.shown()).toEqual(cards.length ? [LARK.id] : [])
  document.querySelector<HTMLInputElement>('[data-cy="speaking-choose-own"]')!.click()
  await settled()
  expect(p.says('speaking-alone')).toMatch(/^In use: This (Mac|PC)\.$/)
})

it('has no filter where no plugin does such a job', async () => {
  const none = { chosen: null, plugins: [] }
  const p = await page(JOB_CARDS.slice(0, 1), none, { ...none, decided: false })
  expect(p.pills()).toEqual([])
})

it('knows a plugin by the choice too, where the plugin service does not say the words yet', async () => {
  const p = await page(JOB_CARDS.map((card) => ({ ...card, kinds: undefined })))
  await p.press('Read aloud')
  expect(p.shown()).toEqual([LARK.id])
  p.speaking.turnsTo({ chosen: null, plugins: [], decided: true })
  await settled()
  expect(p.says('speaking-alone')).toMatch(/^In use: This (Mac|PC)\.$/)
  expect(p.shown()).toEqual([])
  expect(p.says('plugins-no-match')).toBeUndefined()
  await p.press('All')
  expect(p.pills()).toEqual(['All', 'Speech to text'])
})
