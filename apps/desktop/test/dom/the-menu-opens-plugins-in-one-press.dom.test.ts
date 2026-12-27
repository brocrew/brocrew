import {
  installRuntimeScreenFixture,
  disposeRuntimeScreenFixture,
  sessions,
} from './runtime-screen-fixture'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { userEvent } from 'vitest/browser'
import type { PluginsClient, PluginSettingsReply } from '../../src/shared/plugin-settings'
import { mount } from './harness'

const { default: RuntimeScreen } =
  await import('../../src/renderer/src/components/RuntimeScreen.vue')

beforeEach(() => {
  installRuntimeScreenFixture()
  window.api = {
    ...window.api,
    plugins: {
      request: vi.fn<PluginsClient['request']>(async (input) =>
        input.kind === 'availability'
          ? { ok: true, available: true }
          : { ok: true, cards: [], listState: 'empty' },
      ),
      onClosed: () => () => {},
    },
  }
})
afterEach(disposeRuntimeScreenFixture)

async function screen() {
  await sessions.attachOpen()
  const m = mount(RuntimeScreen, {}, { width: 1200, height: 800 })
  await expect.poll(() => m.all('rail-plugins').length).toBe(1)
  /** The places of the menu that are marked as open. */
  const marked = () =>
    [...m.host.querySelectorAll('[data-cy="side-rail"] .rail-item.active')].map((one) =>
      one.getAttribute('data-cy'),
    )
  /** The open Settings tab. */
  const tab = () =>
    m.host.querySelector('.settings-tabs [aria-selected="true"]')?.textContent?.trim() ?? null
  return { m, marked, tab }
}

it('Plugins stands between Team and Settings, and the keyboard opens the Settings tab with it', async () => {
  const { m, marked, tab } = await screen()
  const plugins = m.q('rail-plugins')
  expect(plugins.textContent?.trim()).toBe('Plugins')
  expect(plugins.previousElementSibling).toBe(m.q('rail-team'))
  expect(plugins.nextElementSibling).toBe(m.q('rail-settings'))

  m.q('rail-team').focus()
  await userEvent.keyboard('{Tab}')
  expect(document.activeElement).toBe(plugins)
  await userEvent.keyboard('{Enter}')
  await expect.poll(tab).toBe('Plugins')
  expect(m.all('plugins-section')).toHaveLength(1)
  expect(marked()).toEqual(['rail-plugins'])
  // The keyboard goes along, to the tab that says where one is.
  await expect.poll(() => document.activeElement).toBe(m.q('settings-tab-plugins'))
})

it('only one of the two is marked, whichever way the tab was reached, and Settings leaves Plugins', async () => {
  const { m, marked, tab } = await screen()
  m.q('rail-settings').click()
  await expect.poll(tab).toBe('Providers')
  expect(marked()).toEqual(['rail-settings'])

  await expect.poll(() => m.all('settings-tab-plugins').length).toBe(1)
  m.q('settings-tab-plugins').click()
  await expect.poll(tab).toBe('Plugins')
  expect(marked()).toEqual(['rail-plugins'])

  m.q('rail-settings').click()
  await expect.poll(tab).toBe('Providers')
  expect(marked()).toEqual(['rail-settings'])

  // Any other tab is still the one Settings opens on again.
  m.q('settings-tab-general').click()
  await expect.poll(tab).toBe('General')
  m.q('rail-team').click()
  await expect.poll(marked).toEqual(['rail-team'])
  m.q('rail-settings').click()
  await expect.poll(tab).toBe('General')
})

it('Back from another page returns to the Plugins tab with Plugins marked', async () => {
  const { m, marked, tab } = await screen()
  m.q('rail-plugins').click()
  await expect.poll(tab).toBe('Plugins')
  m.q('rail-team').click()
  await expect.poll(marked).toEqual(['rail-team'])
  m.q('nav-back').click()
  await expect.poll(tab).toBe('Plugins')
  expect(marked()).toEqual(['rail-plugins'])
})

it('stays on Plugins, and never draws Providers, while the app has not answered yet', async () => {
  let answer!: (reply: PluginSettingsReply) => void
  const answered = new Promise<PluginSettingsReply>((resolve) => (answer = resolve))
  window.api.plugins!.request = vi.fn<PluginsClient['request']>(async (input) =>
    input.kind === 'availability' ? answered : { ok: true, cards: [], listState: 'empty' },
  )
  const { m, marked, tab } = await screen()

  m.q('rail-plugins').click()
  await expect.poll(tab).toBe('Plugins')
  expect(marked()).toEqual(['rail-plugins'])
  expect(m.host.querySelector('#settings-panel-providers')).toBeNull()

  answer({ ok: true, available: true })
  await expect.poll(() => m.all('plugins-section').length).toBe(1)
  expect(tab()).toBe('Plugins')
})

it('marks Settings, on Providers, where there are no plugins', async () => {
  window.api.plugins!.request = vi.fn<PluginsClient['request']>(async () => ({
    ok: true,
    available: false,
  }))
  const { m, marked, tab } = await screen()

  m.q('rail-plugins').click()
  await expect.poll(tab).toBe('Providers')
  await expect.poll(marked).toEqual(['rail-settings'])
  expect(m.all('settings-tab-plugins')).toHaveLength(0)

  // Pressed again with Settings already open, the answer is known and nothing moves.
  m.q('rail-plugins').click()
  await expect.poll(marked).toEqual(['rail-settings'])
  expect(tab()).toBe('Providers')
})
