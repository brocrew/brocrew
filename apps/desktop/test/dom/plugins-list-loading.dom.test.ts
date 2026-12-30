import { afterEach, expect, it, vi } from 'vitest'
import { nextTick } from 'vue'
import type { PluginSettingsReply } from '../../src/shared/plugin-settings'
import { mount, unmountAll } from './harness'
import { settingsWindow } from '../../look/fixtures/settings-window'
import { fictionalPlugins } from '../../look/fixtures/plugins'

afterEach(() => {
  unmountAll()
  Reflect.deleteProperty(window, 'api')
})

/** What a message says, without the words on its button. */
const sentence = (message: Element) => message.firstChild?.textContent?.trim()

it.each([
  {
    reply: { ok: false, listState: 'not-published' },
    message: "Couldn't load plugins.",
    again: true,
  },
  {
    reply: { ok: true, cards: [], listState: 'empty' },
    message: 'No plugins are available for this version yet.',
    again: false,
  },
  {
    reply: { ok: false, listState: 'fetch-error' },
    message: "Couldn't load plugins. Check your connection.",
    again: true,
  },
  {
    reply: { ok: false, listState: 'fetch-error', reason: 'supervisor-unavailable' },
    message: "Couldn't start the plugin service.",
    again: true,
  },
  {
    reply: { ok: false, listState: 'fetch-error', reason: 'path-too-long' },
    message: "The plugin folder's path is too long on this computer.",
    again: false,
  },
])('shows the list status: $message', async ({ reply, message, again }) => {
  const f = fictionalPlugins()
  const original = f.client.request
  f.client.request = async (input) =>
    input.kind === 'list' ? (reply as PluginSettingsReply) : original(input)
  const m = mount(settingsWindow('plugins', 'classic', f.client), {}, { width: 1180, height: 900 })
  await vi.waitFor(() => expect(sentence(m.q('plugins-list-status'))).toBe(message))
  expect(m.all('plugins-list-retry')).toHaveLength(again ? 1 : 0)
  expect(m.all('plugin-card')).toHaveLength(0)
  expect(m.all('plugins-error')).toHaveLength(0)
  expect(m.host.textContent).not.toContain('Plugin unavailable. Try again.')
})
it('says what a plugin does under its name, and nothing for one without a description', async () => {
  const f = fictionalPlugins()
  const m = mount(settingsWindow('plugins', 'classic', f.client), {}, { width: 1180, height: 900 })
  await vi.waitFor(() => expect(m.all('plugin-card')).toHaveLength(2))
  const [chrome, maps] = m.all('plugin-card')
  expect(chrome!.querySelector('.plugin-name + [data-cy="plugin-description"]')?.textContent).toBe(
    'Lets agents use Google Chrome with its own separate profiles: read pages, use sites and save downloads.',
  )
  expect(maps!.querySelector('[data-cy="plugin-description"]')).toBeNull()
})
it('Try again beside a list that failed asks for it again and shows the plugins', async () => {
  const f = fictionalPlugins()
  const original = f.client.request
  let offline = true
  let lists = 0
  f.client.request = async (input) => {
    if (input.kind !== 'list') return original(input)
    lists++
    return offline ? { ok: false, listState: 'fetch-error' } : original(input)
  }
  const m = mount(settingsWindow('plugins', 'classic', f.client), {}, { width: 1180, height: 900 })
  await vi.waitFor(() => expect(m.all('plugins-list-retry')).toHaveLength(1))
  m.q('plugins-list-retry').click()
  await vi.waitFor(() => expect(lists).toBe(2))
  await vi.waitFor(() => expect(m.all('plugins-list-retry')).toHaveLength(1))
  offline = false
  m.q('plugins-list-retry').click()
  await vi.waitFor(() => expect(m.all('plugin-card')).toHaveLength(2))
  expect(m.all('plugins-list-status')).toHaveLength(0)
})
it('Try again beside updates that could not be checked keeps the plugins in place', async () => {
  const f = fictionalPlugins()
  const original = f.client.request
  let offline = true
  let release = () => {}
  const held = new Promise<void>((resolve) => {
    release = resolve
  })
  f.client.request = async (input) => {
    if (input.kind === 'list' && !offline) await held
    const answer = await original(input)
    return input.kind === 'list' && answer.ok ? { ...answer, refreshFailed: offline } : answer
  }
  const m = mount(settingsWindow('plugins', 'classic', f.client), {}, { width: 1180, height: 900 })
  await vi.waitFor(() => expect(m.all('plugins-refresh-retry')).toHaveLength(1))
  offline = false
  m.q('plugins-refresh-retry').click()
  await nextTick()
  expect(m.all('plugin-card')).toHaveLength(2)
  expect((m.q('plugins-refresh-retry') as HTMLButtonElement).disabled).toBe(true)
  release()
  await vi.waitFor(() => expect(m.all('plugins-refresh-notice')).toHaveLength(0))
  expect(m.all('plugin-card')).toHaveLength(2)
})
it('shows the list fetch error when the bridge rejects', async () => {
  const f = fictionalPlugins()
  const original = f.client.request
  f.client.request = async (input) => {
    if (input.kind === 'list') throw new Error('fictional private transport detail')
    return original(input)
  }
  const m = mount(settingsWindow('plugins', 'classic', f.client), {}, { width: 1180, height: 900 })
  await vi.waitFor(() =>
    expect(sentence(m.q('plugins-list-status'))).toBe(
      "Couldn't load plugins. Check your connection.",
    ),
  )
  expect(m.all('plugins-error')).toHaveLength(0)
  expect(m.host.textContent).not.toContain('fictional private transport detail')
})

it('keeps Running and Configure beside a quiet failed-refresh notice', async () => {
  const f = fictionalPlugins()
  const request = f.client.request
  f.client.request = async (input) => {
    const answer = await request(input)
    return input.kind === 'list' && answer.ok ? { ...answer, refreshFailed: true } : answer
  }
  const m = mount(settingsWindow('plugins', 'classic', f.client), {}, { width: 1180, height: 900 })
  await vi.waitFor(() => expect(m.all('plugin-card')).toHaveLength(2))
  expect(m.q('plugin-state').textContent).toBe('Running')
  expect(sentence(m.q('plugins-refresh-notice'))).toBe(
    "Couldn't check for updates. Check your connection.",
  )
  expect(m.all('plugins-list-status')).toHaveLength(0)
  expect(m.all('plugins-error')).toHaveLength(0)
  expect((m.q('plugin-configure') as HTMLButtonElement).disabled).toBe(false)
  m.q('plugin-configure').click()
  await vi.waitFor(() => expect(m.all('plugin-stage')).toHaveLength(1))
  expect(f.calls.some((call) => call.kind === 'configure')).toBe(true)
})
