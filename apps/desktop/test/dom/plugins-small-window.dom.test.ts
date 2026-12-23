import { afterEach, expect, it, vi } from 'vitest'
import { page } from 'vitest/browser'
import { mount, unmountAll } from './harness'
import { settingsWindow } from '../../look/fixtures/settings-window'
import { fictionalPlugins } from '../../look/fixtures/plugins'

afterEach(() => {
  unmountAll()
  Reflect.deleteProperty(window, 'api')
})

it('brings what a press opened in the lowest card into a small window', async () => {
  await page.viewport(620, 480)
  const f = fictionalPlugins()
  const card = (id: string, installed: boolean) => ({
    id,
    name: id,
    installed,
    state: installed ? ('Running' as const) : ('Available' as const),
    ...(installed ? { installedVersion: '0.1.0' } : { preparationRequired: true as const }),
  })
  f.set([card('one', true), card('two', true), card('three', true)])
  const m = mount(settingsWindow('plugins', 'classic', f.client), {}, { width: 620, height: 480 })
  await vi.waitFor(() => expect(m.all('plugin-card')).toHaveLength(3))
  const uninstall = m.all('plugin-uninstall').at(-1)!
  uninstall.scrollIntoView({ block: 'end' })
  uninstall.click()
  await vi.waitFor(() => {
    const confirm = m.q('plugin-uninstall-confirm')
    const box = confirm.getBoundingClientRect()
    expect(document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2)).toBe(confirm)
  })
})
