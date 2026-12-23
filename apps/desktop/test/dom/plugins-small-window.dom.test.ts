import { afterEach, expect, it, vi } from 'vitest'
import { page } from 'vitest/browser'
import type { PluginCard, PluginSettingsReply } from '../../src/shared/plugin-settings'
import { mount, unmountAll } from './harness'
import { settingsWindow } from '../../look/fixtures/settings-window'
import { fictionalPlugins } from '../../look/fixtures/plugins'

afterEach(() => {
  unmountAll()
  Reflect.deleteProperty(window, 'api')
})

const card = (id: string, installed: boolean): PluginCard => ({
  id,
  name: id,
  installed,
  state: installed ? 'Running' : 'Available',
  ...(installed ? { installedVersion: '0.1.0' } : { preparationRequired: true as const }),
})
/** What the app asks before an install, as Chrome's plugin fills it. */
const review = {
  id: 'three',
  action: 'install',
  catalogueDigest: 'd'.repeat(64),
  consent: {
    reviewId: '00000000-0000-4000-8000-000000000001',
    displayedDetailsHash: 'b'.repeat(64),
  },
  details: {
    version: '0.1.0',
    digest: 'a'.repeat(64),
    manifestSha256: 'c'.repeat(64),
    authors: ['fern-makers'],
    permissions: {
      description: 'Reads fictional recipes.',
      resources: ['Fictional recipes', 'Fictional shopping lists'].map((label, at) => ({
        id: `resource-${String(at)}`,
        label,
        read: true,
        write: true,
      })),
    },
  },
  installed: null,
  changes: { authors: false, permissions: false },
}
it.each([
  { installed: true, press: 'plugin-uninstall', opens: 'plugin-uninstall-confirm' },
  { installed: false, press: 'plugin-review-install', opens: 'plugin-review-confirm' },
])(
  'brings $opens into a small window when $press is pressed in the lowest card',
  async ({ installed, press, opens }) => {
    await page.viewport(620, 480)
    const f = fictionalPlugins()
    f.set([card('one', true), card('two', true), card('three', installed)])
    const original = f.client.request
    f.client.request = async (input) =>
      input.kind === 'prepare'
        ? ({ ok: true, review } as unknown as PluginSettingsReply)
        : original(input)
    const m = mount(settingsWindow('plugins', 'classic', f.client), {}, { width: 620, height: 480 })
    await vi.waitFor(() => expect(m.all('plugin-card')).toHaveLength(3))
    const pressed = m.all(press).at(-1)!
    pressed.scrollIntoView({ block: 'end' })
    pressed.click()
    await vi.waitFor(() => {
      const button = m.q(opens)
      const box = button.getBoundingClientRect()
      expect(document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2)).toBe(button)
    })
  },
)
