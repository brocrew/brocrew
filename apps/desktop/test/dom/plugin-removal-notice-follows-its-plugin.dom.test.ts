import { afterEach, expect, it, vi } from 'vitest'
import type {
  PluginCard,
  PluginSettingsReply,
  PluginSettingsRequest,
  PluginsClient,
} from '../../src/shared/plugin-settings'
import PluginsSection from '../../src/renderer/src/components/PluginsSection.vue'
import { mount, unmountAll } from './harness'
import { applyTheme } from '../../src/renderer/src/lib/apply-theme'

afterEach(() => {
  unmountAll()
  applyTheme(null)
  Reflect.deleteProperty(window, 'api')
})

/** One fictional plugin that is uninstalled and then installed again, through a fake client. */
function cedar() {
  let installed = true
  const card = (): PluginCard => ({
    id: 'fictional-cedar',
    name: 'Fictional Cedar',
    installed,
    state: installed ? 'Running' : 'Available',
    ...(installed ? { installedVersion: '1.0.0' } : {}),
  })
  const client: PluginsClient = {
    async request(input: PluginSettingsRequest): Promise<PluginSettingsReply> {
      if (input.kind === 'uninstall') {
        installed = false
        return {
          ok: true,
          cards: [card()],
          removal: { data: 'deleted', notice: 'Nothing is left on this computer.' },
        }
      }
      if (input.kind === 'install') installed = true
      return { ok: true, cards: [card()] }
    },
    onClosed: () => () => {},
    onReviewInvalidated: () => () => {},
  }
  return client
}

it('a removal notice goes once its plugin is installed again', async () => {
  const m = mount(PluginsSection, { client: cedar() })
  await vi.waitFor(() => expect(m.all('plugin-uninstall')).toHaveLength(1))
  m.q('plugin-uninstall').click()
  await vi.waitFor(() => expect(m.all('plugin-uninstall-confirm')).toHaveLength(1))
  m.q('plugin-uninstall-confirm').click()
  await vi.waitFor(() => expect(m.all('plugin-install')).toHaveLength(1))
  expect(m.q('plugins-removal-notice').textContent).toContain('local data was deleted')

  m.q('plugin-install').click()
  await vi.waitFor(() => expect(m.all('plugin-uninstall')).toHaveLength(1))

  expect(m.all('plugins-removal-notice')).toHaveLength(0)
})
