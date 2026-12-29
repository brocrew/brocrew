import { afterEach, expect, it, vi } from 'vitest'
import { nextTick } from 'vue'
import { mount, unmountAll } from './harness'
import { settingsWindow } from '../../look/fixtures/settings-window'
import { fictionalPlugins } from '../../look/fixtures/plugins'
import { applyTheme } from '../../src/renderer/src/lib/apply-theme'
afterEach(() => {
  unmountAll()
  applyTheme(null)
  Reflect.deleteProperty(window, 'api')
})
it('shows installed and available versions from fictional plugin cards', async () => {
  const f = fictionalPlugins()
  f.set([
    {
      id: 'fictional-orchid',
      name: 'Fictional Orchid',
      installed: true,
      state: 'Running',
      installedVersion: '1.2.0',
      updateVersion: '1.3.0',
    },
    {
      id: 'fictional-fern',
      name: 'Fictional Fern',
      installed: true,
      state: 'Running',
      installedVersion: '2.4.1',
    },
    { id: 'fictional-moss', name: 'Fictional Moss', installed: false, state: 'Available' },
    { id: 'fictional-lichen', name: 'Fictional Lichen', installed: true, state: 'Unavailable' },
  ])
  const m = mount(settingsWindow('plugins', 'classic', f.client), {}, { width: 1100, height: 720 })
  await vi.waitFor(() => expect(m.all('plugin-card')).toHaveLength(4))
  expect(m.all('plugin-version').map((line) => line.textContent?.trim())).toEqual([
    '· 1.2.0',
    '· 2.4.1',
  ])
  expect(f.calls.filter((call) => call.kind === 'list')).toHaveLength(1)
})

it('says what a plugin is for beside its name, installed or not, and finds it by those words', async () => {
  const f = fictionalPlugins()
  f.set([
    {
      id: 'fictional-orchid',
      name: 'Fictional Orchid',
      installed: true,
      state: 'Running',
      kinds: ['Speech to text', 'Read aloud'],
    },
    {
      id: 'fictional-fern',
      name: 'Fictional Fern',
      installed: false,
      state: 'Available',
      kinds: ['Speech to text'],
    },
    { id: 'fictional-moss', name: 'Fictional Moss', installed: true, state: 'Running' },
  ])
  const m = mount(settingsWindow('plugins', 'classic', f.client), {}, { width: 1100, height: 720 })
  await vi.waitFor(() => expect(m.all('plugin-card')).toHaveLength(3))
  expect(m.all('plugin-kinds').map((words) => words.textContent?.trim())).toEqual([
    'Speech to text · Read aloud',
    'Speech to text',
  ])
  const search = m.q('plugins-search') as HTMLInputElement
  const found = async (words: string) => {
    search.value = words
    search.dispatchEvent(new Event('input', { bubbles: true }))
    await nextTick()
    return m.all('plugin-card').map((card) => card.dataset.plugin)
  }
  expect(await found('speech TO')).toEqual(['fictional-orchid', 'fictional-fern'])
  expect(await found('read aloud')).toEqual(['fictional-orchid'])
  expect(await found('moss')).toEqual(['fictional-moss'])
})
