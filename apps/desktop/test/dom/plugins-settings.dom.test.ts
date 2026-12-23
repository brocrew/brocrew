import { afterEach, expect, it, vi, onTestFinished } from 'vitest'
import type { PluginSettingsReply, PluginSettingsRequest } from '../../src/shared/plugin-settings'
import { nextTick } from 'vue'
import { visibleProviderDescriptors } from '@brobot2/shared'
import { page } from 'vitest/browser'
import { mount, unmountAll } from './harness'
import { settingsWindow } from '../../look/fixtures/settings-window'
import { fictionalPlugins } from '../../look/fixtures/plugins'
import { READABILITY_THEMES } from '../../look/fixtures/readability-themes'
import { paintedReadings } from './what-is-painted-under'
import { applyTheme } from '../../src/renderer/src/lib/apply-theme'
/** What a message says, without the words on its button. */
const sentence = (message: Element) => message.firstChild?.textContent?.trim()

afterEach(() => {
  unmountAll()
  applyTheme(null)
  Reflect.deleteProperty(window, 'api')
})
it('uses explicitly fake install/uninstall seams, searches, configures its measured screen and closes on leaving', async () => {
  const f = fictionalPlugins(false),
    m = mount(settingsWindow('plugins', 'classic', f.client), {}, { width: 1180, height: 900 })
  await vi.waitFor(() => expect(m.all('plugin-card')).toHaveLength(2))
  m.q('plugin-install').click()
  await vi.waitFor(() => expect(m.all('plugin-configuration')).toHaveLength(1))
  expect(f.calls.some((c) => c.kind === 'install' && c.id === 'chrome')).toBe(true)
  m.q('plugin-close').click()
  await vi.waitFor(() => expect(m.q('plugin-state').textContent).toBe('Installed'))
  f.calls.length = 0
  const search = m.q('plugins-search') as HTMLInputElement
  search.value = 'chrome'
  search.dispatchEvent(new Event('input', { bubbles: true }))
  await nextTick()
  expect(m.all('plugin-card')).toHaveLength(1)
  m.q('plugin-configure').click()
  await vi.waitFor(() =>
    expect(f.calls.some((c) => c.kind === 'configure' && c.id === 'chrome')).toBe(true),
  )
  const request = f.calls.find((c) => c.kind === 'configure')
  expect(request).toMatchObject({
    kind: 'configure',
    id: 'chrome',
    bounds: { width: expect.any(Number) },
  })
  m.q('plugin-close').click()
  await nextTick()
  m.q('plugin-uninstall').click()
  await nextTick()
  expect(m.q('plugin-confirmation').textContent).toContain('Its data will be kept.')
  expect(m.q('plugin-confirmation').textContent?.toLowerCase()).not.toContain('phone')
  expect(m.q('plugin-confirmation').textContent?.toLowerCase()).not.toContain('linked device')
  expect(f.calls.filter((c) => c.kind === 'uninstall')).toHaveLength(0)
  m.q('plugin-uninstall-confirm').click()
  await vi.waitFor(() => expect(m.q('plugin-state').textContent).toBe('Available'))
  m.q('settings-tab-general').click()
  await nextTick()
  expect(f.calls.at(-1)?.kind).toBe('close')
})
it('says an install is starting while it waits, and not as an error', async () => {
  const f = fictionalPlugins(false),
    m = mount(settingsWindow('plugins', 'classic', f.client), {}, { width: 1180, height: 900 })
  await vi.waitFor(() => expect(m.all('plugin-card')).toHaveLength(2))
  const release = f.holdInstall()
  m.q('plugin-install').click()
  await vi.waitFor(() => expect(m.q('plugin-starting').textContent?.trim()).toBe('Installing…'))
  expect(m.all('plugins-error')).toHaveLength(0)
  expect(m.all('plugin-start-error')).toHaveLength(0)
  release()
  // The new plugin's own page opens by itself, where its setup is.
  await vi.waitFor(() =>
    expect(f.calls.some((c) => c.kind === 'configure' && c.id === 'chrome')).toBe(true),
  )
  expect(m.all('plugin-configuration')).toHaveLength(1)
  expect(m.all('plugin-starting')).toHaveLength(0)
  m.q('plugin-close').click()
  await vi.waitFor(() => expect(m.q('plugin-state').textContent).toBe('Installed'))
})
it('hides Plugins without an injected or available real controller', async () => {
  const m = mount(settingsWindow('plugins', 'classic'), {}, { width: 1180, height: 900 })
  await vi.waitFor(() =>
    expect(m.all('provider-card')).toHaveLength(visibleProviderDescriptors(false).length),
  )
  expect(m.all('settings-tab-plugins')).toHaveLength(0)
  expect(m.all('plugins-section')).toHaveLength(0)
  expect(m.all('provider-card').map((row) => row.dataset['provider'])).toEqual(
    visibleProviderDescriptors(false).map((provider) => provider.id),
  )
})
it('shows the approved failure and tears down a revoked configuration', async () => {
  const f = fictionalPlugins(),
    m = mount(settingsWindow('plugins', 'classic', f.client), {}, { width: 1180, height: 900 })
  await vi.waitFor(() => expect(m.all('plugin-card')).toHaveLength(2))
  m.q('plugin-configure').click()
  await vi.waitFor(() => expect(m.all('plugin-stage')).toHaveLength(1))
  const opened = f.calls.find((call) => call.kind === 'configure')!
  if (opened.kind !== 'configure') throw new Error('expected configure')
  for (const stop of f.closed) stop(opened.screenId)
  await nextTick()
  expect(m.q('plugins-error').textContent).toBe(
    "Couldn't keep Chrome Settings open. The plugin Settings page closed unexpectedly. Try again.",
  )
  expect(m.all('plugin-stage')).toHaveLength(1)
  expect(m.q('plugin-configuration-retry').textContent?.trim()).toBe('Try again')
})
it.each(READABILITY_THEMES.flatMap((theme) => [1180, 760].map((width) => ({ theme, width }))))(
  'reads Plugins in $theme at $width',
  async ({ theme, width }) => {
    await page.viewport(width, 900)
    const f = fictionalPlugins()
    f.set([
      {
        id: 'chrome',
        name: 'Chrome',
        installed: true,
        state: 'Running',
        installedVersion: '0.1.0',
        updateVersion: '0.1.3',
      },
      { id: 'fictional-fir', name: 'Fictional Fir', installed: true, state: 'Unavailable' },
    ])
    const m = mount(settingsWindow('plugins', theme, f.client), {}, { width, height: 900 })
    await vi.waitFor(() => expect(m.all('plugin-card')).toHaveLength(2))
    const readings = await paintedReadings(m.q('plugins-section'))
    expect(readings.filter((r) => r.reading.is === 'read').length).toBeGreaterThan(8)
    expect(
      readings
        .filter(
          ({ node }) =>
            !node.parentElement?.closest(
              ':disabled,[aria-disabled="true"],svg,option,script,style,[hidden]',
            ),
        )
        .filter(
          ({ reading }) =>
            reading.is === 'unread' || (reading.is === 'read' && reading.ratio < 4.5),
        )
        .map(({ node, reading }) => ({ text: node.textContent?.trim(), reading })),
    ).toEqual([])
    m.q('plugin-configure').click()
    await vi.waitFor(() => expect(m.all('plugin-stage')).toHaveLength(1))
    const configReadings = await paintedReadings(m.q('plugin-configuration'))
    // Its title and Done; the workspace line is gone.
    expect(configReadings.filter((r) => r.reading.is === 'read').length).toBeGreaterThanOrEqual(2)
    expect(
      configReadings
        .filter(({ node }) => !node.parentElement?.closest(':disabled,svg,script,style'))
        .filter(
          ({ reading }) =>
            reading.is === 'unread' || (reading.is === 'read' && reading.ratio < 4.5),
        ),
    ).toEqual([])
    expect(m.q('plugin-stage').getBoundingClientRect().bottom).toBeLessThanOrEqual(900)
    expect(m.host.scrollWidth).toBeLessThanOrEqual(width)
    const box = m.q('plugin-close').getBoundingClientRect()
    expect(box.right).toBeLessThanOrEqual(width)
    expect(box.bottom).toBeLessThanOrEqual(900)
  },
)

it('keeps B visible when A finishes closing after Cancel and Configure again', async () => {
  const f = fictionalPlugins()
  const originalRequest = f.client.request
  let finishClose = () => {}
  let holdClose = false
  f.client.request = async (input) => {
    if (input.kind === 'close' && holdClose)
      return new Promise((resolve) => {
        finishClose = () => resolve({ ok: true })
      })
    return originalRequest(input)
  }
  const m = mount(settingsWindow('plugins', 'classic', f.client), {}, { width: 1180, height: 900 })
  await vi.waitFor(() => expect(m.all('plugin-card')).toHaveLength(2))
  m.q('plugin-configure').click()
  await vi.waitFor(() => expect(f.calls.filter((c) => c.kind === 'configure')).toHaveLength(1))
  const a = f.calls.find((c) => c.kind === 'configure')!
  if (a.kind !== 'configure') throw new Error('expected A')
  holdClose = true
  m.q('plugin-close').click()
  await nextTick()
  m.q('plugin-configure').click()
  await vi.waitFor(() => expect(f.calls.filter((c) => c.kind === 'configure')).toHaveLength(2))
  const b = f.calls.filter((c) => c.kind === 'configure')[1]!
  if (b.kind !== 'configure') throw new Error('expected B')
  expect(b.screenId).not.toBe(a.screenId)
  for (const stop of f.closed) stop(a.screenId)
  finishClose()
  await nextTick()
  expect(m.all('plugin-stage')).toHaveLength(1)
  expect(m.all('plugins-error')).toHaveLength(0)
  // Actual B revocation must still clear B.
  for (const stop of f.closed) stop(b.screenId)
  await nextTick()
  expect(m.all('plugin-stage')).toHaveLength(1)
  expect(m.q('plugin-configuration-retry').textContent?.trim()).toBe('Try again')
  expect(m.q('plugins-error').textContent).toBe(
    "Couldn't keep Chrome Settings open. The plugin Settings page closed unexpectedly. Try again.",
  )
})

it('an installed blocked plugin explains recovery, retry becomes Running, and never installs', async () => {
  const f = fictionalPlugins()
  f.set([{ id: 'fictional-fir', name: 'Fictional Fir', installed: true, state: 'Unavailable' }])
  const original = f.client.request
  f.client.request = async (input) => {
    if (input.kind === 'retry')
      f.set([{ id: 'fictional-fir', name: 'Fictional Fir', installed: true, state: 'Running' }])
    return original(input)
  }
  const m = mount(settingsWindow('plugins', 'classic', f.client), {}, { width: 1180, height: 900 })
  await vi.waitFor(() => expect(m.all('plugin-card')).toHaveLength(1))
  expect(m.q('plugin-start-error').textContent).toContain("Fictional Fir can't start right now.")
  expect(m.q('plugin-retry').textContent?.trim()).toBe('Try again')
  expect(m.all('plugin-install')).toHaveLength(0)
  expect(m.all('plugin-uninstall')).toHaveLength(0)
  expect(m.all('plugin-restart-hint')).toHaveLength(0)
  m.q('plugin-retry').click()
  await vi.waitFor(() => expect(m.q('plugin-state').textContent).toBe('Running'))
  expect(m.all('plugin-start-error')).toHaveLength(0)
  expect(m.all('plugin-configure')).toHaveLength(1)
  expect(f.calls.some((call) => call.kind === 'install' || call.kind === 'uninstall')).toBe(false)
})
it('a failed retry keeps the approved line and restart hint without raw errors', async () => {
  const f = fictionalPlugins()
  f.set([{ id: 'fictional-fir', name: 'Fictional Fir', installed: null, state: 'Unavailable' }])
  const original = f.client.request
  f.client.request = async (input) => {
    if (input.kind === 'retry') throw new Error('fictional-private-owner-stack')
    return original(input)
  }
  const m = mount(settingsWindow('plugins', 'classic', f.client), {}, { width: 760, height: 900 })
  await vi.waitFor(() => expect(m.all('plugin-retry')).toHaveLength(1))
  expect(m.all('plugin-install')).toHaveLength(0)
  m.q('plugin-retry').click()
  await vi.waitFor(() =>
    expect(m.q('plugin-restart-hint').textContent).toBe('Restart BroCrew if this keeps happening.'),
  )
  expect(m.q('plugin-start-error').textContent).toContain("Fictional Fir can't start right now.")
  expect(m.host.textContent).not.toContain('fictional-private-owner-stack')
  expect(m.all('plugin-install')).toHaveLength(0)
})
it.each([
  ['owner-window-open', 'If another BroCrew window is open, close it, then try again.'],
  ['restart-required', "BroCrew couldn't stop or check the previous plugin processes. Try again."],
  [
    'previous-service-stopping',
    "The previous plugin service didn't finish stopping. Try again to check its status.",
  ],
] as const)(
  'shows the specific %s remedy without an app-restart contradiction',
  async (reason, text) => {
    const f = fictionalPlugins()
    f.set([
      {
        id: 'fictional-fir',
        name: 'Fictional Fir',
        installed: true,
        state: 'Unavailable',
        unavailableReason: reason,
      },
    ])
    const m = mount(settingsWindow('plugins', 'classic', f.client), {}, { width: 760, height: 900 })
    await vi.waitFor(() => expect(m.all('plugin-retry')).toHaveLength(1))
    if (import.meta.env.VITE_LIVE_OWNER_CAPTURE)
      await page.screenshot({
        element: m.q('plugin-card'),
        path: `__screenshots__/live-owner-${import.meta.env.VITE_LIVE_OWNER_CAPTURE}-${reason}.png`,
      })
    expect(m.q('plugin-start-error').textContent).toContain(text)
    m.q('plugin-retry').click()
    await vi.waitFor(() => expect(f.calls.some((call) => call.kind === 'retry')).toBe(true))
    await nextTick()
    expect(m.q('plugin-start-error').textContent).toContain(text)
    expect(m.all('plugin-restart-hint')).toHaveLength(0)
    expect(m.all('plugin-install')).toHaveLength(0)
  },
)
it.each([true, null] as const)(
  'an installed row stays in recovery after Running and failed detach with presence %s',
  async (presence) => {
    const f = fictionalPlugins()
    f.set([{ id: 'fictional-fir', name: 'Fictional Fir', installed: false, state: 'Available' }])
    const original = f.client.request
    f.client.request = async (input) => {
      if (input.kind === 'retry')
        f.set([
          { id: 'fictional-fir', name: 'Fictional Fir', installed: presence, state: 'Unavailable' },
        ])
      const reply = await original(input)
      if (input.kind === 'install') {
        const cards = [
          {
            id: 'fictional-fir',
            name: 'Fictional Fir',
            installed: true,
            state: 'Running' as const,
          },
        ]
        f.set(cards)
        return { ok: true, cards }
      }
      return reply
    }
    let m = mount(settingsWindow('plugins', 'classic', f.client), {}, { width: 760, height: 900 })
    await vi.waitFor(() => expect(m.all('plugin-install')).toHaveLength(1))
    m.q('plugin-install').click()
    await vi.waitFor(() => expect(m.all('plugin-configuration')).toHaveLength(1))
    m.q('plugin-close').click()
    await vi.waitFor(() => expect(m.q('plugin-state').textContent).toBe('Running'))
    m.unmount()
    // A newly listed unavailable owner must keep the previously installed row out of Install.
    f.set([{ id: 'fictional-fir', name: 'Fictional Fir', installed: true, state: 'Unavailable' }])
    m = mount(settingsWindow('plugins', 'classic', f.client), {}, { width: 760, height: 900 })
    await vi.waitFor(() => expect(m.all('plugin-retry')).toHaveLength(1))
    m.q('plugin-retry').click()
    await vi.waitFor(() =>
      expect(m.q('plugin-restart-hint').textContent).toBe(
        'Restart BroCrew if this keeps happening.',
      ),
    )
    expect(m.q('plugin-start-error').textContent).toContain("Fictional Fir can't start right now.")
    expect(m.all('plugin-install')).toHaveLength(0)
    expect(f.calls.filter((call) => call.kind === 'install')).toHaveLength(1)
    expect(f.calls.some((call) => call.kind === 'uninstall')).toBe(false)
  },
)
it('a completed retry with uncertain cleanup keeps the restart hint and never offers Install', async () => {
  const f = fictionalPlugins()
  f.set([{ id: 'fictional-fir', name: 'Fictional Fir', installed: null, state: 'Unavailable' }])
  const m = mount(settingsWindow('plugins', 'classic', f.client), {}, { width: 760, height: 900 })
  await vi.waitFor(() => expect(m.all('plugin-retry')).toHaveLength(1))
  m.q('plugin-retry').click()
  await vi.waitFor(() =>
    expect(m.q('plugin-restart-hint').textContent).toBe('Restart BroCrew if this keeps happening.'),
  )
  m.q('plugin-retry').click()
  await vi.waitFor(() => expect(f.calls.filter((call) => call.kind === 'retry')).toHaveLength(2))
  expect(m.q('plugin-start-error').textContent).toContain("Fictional Fir can't start right now.")
  expect(m.all('plugin-install')).toHaveLength(0)
  expect(f.calls.some((call) => call.kind === 'install' || call.kind === 'uninstall')).toBe(false)
})
it.each([1180, 760])(
  'captures the old fallback and installed recovery row at %s',
  async (width) => {
    await page.viewport(width, 900)
    const f = fictionalPlugins()
    f.set([{ id: 'fictional-fir', name: 'Fictional Fir', installed: false, state: 'Unavailable' }])
    let m = mount(settingsWindow('plugins', 'classic', f.client), {}, { width, height: 900 })
    await vi.waitFor(() => expect(m.all('plugin-retry')).toHaveLength(1))
    expect(m.all('plugin-install')).toHaveLength(0)
    expect(m.q('plugin-start-error').textContent).toContain('did not report why')
    if (import.meta.env.VITE_W41144_CAPTURE)
      await page.screenshot({
        element: m.q('plugin-card'),
        path: `__screenshots__/fictional-w41144-before-${width}.png`,
      })
    m.unmount()
    f.set([{ id: 'fictional-fir', name: 'Fictional Fir', installed: true, state: 'Unavailable' }])
    m = mount(settingsWindow('plugins', 'classic', f.client), {}, { width, height: 900 })
    await vi.waitFor(() => expect(m.all('plugin-retry')).toHaveLength(1))
    expect(m.all('plugin-install')).toHaveLength(0)
    if (import.meta.env.VITE_W41144_CAPTURE)
      await page.screenshot({
        element: m.q('plugin-card'),
        path: `__screenshots__/fictional-w41144-after-${width}.png`,
      })
  },
)

it.each([
  { width: 1440, height: 1100 },
  { width: 760, height: 900 },
])(
  'fills the Configure content at $width by $height and sends its measured bounds',
  async ({ width, height }) => {
    await page.viewport(width, height)
    const f = fictionalPlugins()
    const m = mount(settingsWindow('plugins', 'classic', f.client), {}, { width, height })
    await vi.waitFor(() => expect(m.all('plugin-card')).toHaveLength(2))
    m.q('plugin-configure').click()
    await vi.waitFor(() => expect(f.calls.some((call) => call.kind === 'configure')).toBe(true))
    const stage = m.q('plugin-stage')
    const box = stage.getBoundingClientRect()
    const panel = document.getElementById('settings-panel-plugins')!
    const content = panel.getBoundingClientRect()
    const css = getComputedStyle(panel)
    // Below 560 px the bundled plugins switch to their narrow page.
    expect(box.width).toBeGreaterThan(560)
    expect(Math.abs(box.left - content.left - parseFloat(css.paddingLeft))).toBeLessThanOrEqual(1)
    expect(Math.abs(box.right - content.right + parseFloat(css.paddingRight))).toBeLessThanOrEqual(
      1,
    )
    expect(
      Math.abs(box.bottom - content.bottom + parseFloat(css.paddingBottom)),
    ).toBeLessThanOrEqual(1)
    expect(box.height).toBeGreaterThan(480)
    const opened = f.calls.find((call) => call.kind === 'configure')!
    expect(opened).toMatchObject({
      bounds: {
        x: Math.round(box.x),
        y: Math.round(box.y),
        width: Math.floor(box.width),
        height: Math.floor(box.height),
      },
    })
    m.host.style.width = `${width - 100}px`
    m.host.style.height = `${height - 100}px`
    await vi.waitFor(() => {
      const resized = stage.getBoundingClientRect()
      expect(f.calls.filter((call) => call.kind === 'bounds').at(-1)).toMatchObject({
        bounds: { width: Math.floor(resized.width), height: Math.floor(resized.height) },
      })
      expect(resized.width).toBeLessThan(box.width)
      expect(resized.height).toBeLessThan(box.height)
    })
  },
)

it('offers the current update on every page opening and tells the truth about data removal', async () => {
  await page.viewport(1180, 900)
  const f = fictionalPlugins()
  f.set([
    {
      id: 'whatsapp',
      name: 'WhatsApp',
      installed: true,
      state: 'Running',
      installedVersion: '0.1.0',
      updateVersion: '0.1.3',
      uninstallDeletesData: true,
    },
  ])
  const request = f.client.request.bind(f.client)
  f.client.request = async (input) => {
    if (input.kind === 'update')
      f.set([
        {
          id: 'whatsapp',
          name: 'WhatsApp',
          installed: true,
          state: 'Running',
          installedVersion: '0.1.3',
          uninstallDeletesData: true,
        },
      ])
    return request(input)
  }
  const m = mount(settingsWindow('plugins', 'classic', f.client), {}, { width: 1180, height: 900 })
  await vi.waitFor(() => expect(m.all('plugin-update')).toHaveLength(1))
  expect(m.q('plugin-update').textContent?.trim()).toBe('Update to 0.1.3')
  if (import.meta.env.VITE_PLUGIN_UPDATE_CAPTURE)
    await page.screenshot({
      element: m.q('plugin-card'),
      path: '__screenshots__/plugin-before-update.png',
    })
  m.q('plugin-update').click()
  await vi.waitFor(() => expect(m.all('plugin-update')).toHaveLength(0))
  expect(f.calls.some((call) => call.kind === 'update' && call.id === 'whatsapp')).toBe(true)
  expect(f.calls.some((call) => call.kind === 'uninstall')).toBe(false)
  if (import.meta.env.VITE_PLUGIN_UPDATE_CAPTURE)
    await page.screenshot({
      element: m.q('plugin-card'),
      path: '__screenshots__/plugin-after-update.png',
    })
  m.q('plugin-uninstall').click()
  await nextTick()
  if (import.meta.env.VITE_PLUGIN_UPDATE_CAPTURE)
    await page.screenshot({
      element: m.q('plugin-card'),
      path: '__screenshots__/plugin-uninstall-truth.png',
    })
  expect(m.q('plugin-confirmation').textContent).toContain(
    'Uninstall WhatsApp from all workspaces and delete its local data.',
  )
  m.q('settings-tab-general').click()
  await nextTick()
  m.q('settings-tab-plugins').click()
  await vi.waitFor(() => expect(f.calls.filter((call) => call.kind === 'list')).toHaveLength(2))
})

it.each([
  { detail: undefined, expected: "Couldn't update Fictional Fir. Plugin unavailable. Try again." },
  {
    detail: 'The package files do not match the selected bytes.',
    expected:
      "Couldn't update Fictional Fir. The package files do not match the selected bytes. Try again.",
  },
])(
  'a refused update keeps the installed card, offers retry and shows its error ($detail)',
  async ({ detail, expected }) => {
    const f = fictionalPlugins()
    f.set([
      {
        id: 'fictional-fir',
        name: 'Fictional Fir',
        installed: true,
        state: 'Running',
        installedVersion: '0.1.0',
        updateVersion: '0.1.3',
      },
    ])
    const request = f.client.request.bind(f.client)
    f.client.request = async (input) =>
      input.kind === 'update'
        ? {
            ok: false,
            error: 'Plugin unavailable. Try again.',
            detail,
          }
        : request(input)
    const m = mount(
      settingsWindow('plugins', 'classic', f.client),
      {},
      { width: 1180, height: 900 },
    )
    await vi.waitFor(() => expect(m.all('plugin-update')).toHaveLength(1))
    m.q('plugin-update').click()
    await vi.waitFor(() => expect(m.q('plugins-error').textContent).toBe(expected))
    expect((m.q('plugin-update') as HTMLButtonElement).disabled).toBe(false)
    expect(m.q('plugin-state').textContent).toBe('Running')
    expect(f.calls.some((call) => call.kind === 'uninstall')).toBe(false)
  },
)

it('shows the Configure screen over only the seen part of its stage in a window narrower than the app', async () => {
  // A 1024 by 728 window, the app's frame at its 1180 floor, as on a small display.
  await page.viewport(1024, 728)
  const f = fictionalPlugins()
  const m = mount(settingsWindow('plugins', 'classic', f.client), {}, { width: 1180, height: 728 })
  await vi.waitFor(() => expect(m.all('plugin-card')).toHaveLength(2))
  m.q('plugin-configure').click()
  await vi.waitFor(() => expect(f.calls.some((call) => call.kind === 'configure')).toBe(true))
  const stage = m.q('plugin-stage').getBoundingClientRect()
  expect(stage.right).toBeGreaterThan(1024)
  const opened = f.calls.find((call) => call.kind === 'configure')!
  expect(opened).toMatchObject({
    bounds: {
      x: Math.round(stage.x),
      y: Math.round(stage.y),
      width: 1024 - Math.round(stage.x),
      height: Math.min(Math.round(stage.y) + Math.floor(stage.height), 728) - Math.round(stage.y),
    },
  })
  // The frame scrolled sideways: the stage now starts left of the window.
  m.host.style.marginLeft = '-156px'
  window.dispatchEvent(new Event('scroll'))
  await vi.waitFor(() => {
    const moved = m.q('plugin-stage').getBoundingClientRect()
    expect(moved.x).toBeLessThan(0)
    expect(f.calls.filter((call) => call.kind === 'bounds').at(-1)).toMatchObject({
      bounds: { x: 0, width: Math.min(Math.round(moved.x) + Math.floor(moved.width), 1024) },
    })
  })
  expect(m.all('plugins-error')).toHaveLength(0)
})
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

it('keeps phone-removal guidance after uninstall removes the configuration page', async () => {
  const f = fictionalPlugins()
  f.set([
    {
      id: 'whatsapp',
      name: 'WhatsApp',
      installed: true,
      state: 'Running',
      uninstallDeletesData: true,
      uninstallNote: 'If logout cannot be confirmed, check Linked devices on your phone.',
    },
  ])
  const request = f.client.request.bind(f.client)
  f.client.request = async (input) => {
    const answer = await request(input)
    return input.kind === 'uninstall' && answer.ok
      ? {
          ...answer,
          removal: { data: 'deleted' as const, notice: 'Check Linked devices on your phone.' },
        }
      : answer
  }
  const m = mount(settingsWindow('plugins', 'classic', f.client), {}, { width: 1180, height: 900 })
  await vi.waitFor(() => expect(m.all('plugin-uninstall')).toHaveLength(1))
  m.q('plugin-uninstall').click()
  await nextTick()
  expect(m.q('plugin-confirmation').textContent).not.toContain('This logs it out')
  expect(m.q('plugin-confirmation').textContent).toContain('If logout cannot be confirmed')
  m.q('plugin-uninstall-confirm').click()
  await vi.waitFor(() => expect(m.all('plugin-uninstall')).toHaveLength(0))
  expect(m.q('plugins-removal-notice').textContent).toContain('local data was deleted')
  expect(m.q('plugins-removal-notice').textContent).toContain('WhatsApp')
  expect(m.q('plugins-removal-notice').textContent).toContain('Linked devices')
  expect(m.all('plugin-configuration')).toHaveLength(0)
})

it('explains unavailable updates while retaining Configure and Uninstall for an installed plugin', async () => {
  const f = fictionalPlugins()
  f.set([
    {
      id: 'fictional-cedar',
      name: 'Fictional Cedar',
      installed: true,
      state: 'Running',
      updatesUnavailable: true,
    },
  ])
  const m = mount(settingsWindow('plugins', 'classic', f.client), {}, { width: 1180, height: 900 })
  await vi.waitFor(() => expect(m.all('plugin-card')).toHaveLength(1))
  expect(m.q('plugin-updates-unavailable').textContent?.trim()).toBe(
    'Updates aren’t available for this version of BroCrew.',
  )
  expect(m.all('plugin-install')).toHaveLength(0)
  expect(m.all('plugin-update')).toHaveLength(0)
  expect(m.all('plugin-configure')).toHaveLength(1)
  expect(m.all('plugin-uninstall')).toHaveLength(1)
})

it('explains an uninstalled unavailable offer and retries without installing it', async () => {
  const f = fictionalPlugins(false)
  f.set([
    {
      id: 'fictional-cedar',
      name: 'Fictional Cedar',
      installed: false,
      state: 'Unavailable',
      unavailableReason: 'runtime',
      startupDiagnostic: {
        exitCode: 17,
        signal: null,
        stderr: 'Error: fictional <bridge> could not bind',
      },
    },
  ])
  const original = f.client.request
  f.client.request = async (input) => {
    if (input.kind === 'retry')
      f.set([
        { id: 'fictional-cedar', name: 'Fictional Cedar', installed: false, state: 'Available' },
      ])
    return original(input)
  }
  const m = mount(settingsWindow('plugins', 'classic', f.client), {}, { width: 760, height: 900 })
  await vi.waitFor(() => expect(m.all('plugin-card')).toHaveLength(1))
  expect(m.q('plugin-start-error').textContent).toContain(
    "BroCrew couldn't prepare its bundled plugin runtime.",
  )
  expect(m.q('plugin-start-diagnostic').textContent).toContain(
    'Exit code 17. Error: fictional <bridge> could not bind',
  )
  expect(m.q('plugin-start-diagnostic').querySelector('bridge')).toBeNull()
  expect(m.all('plugin-install')).toHaveLength(0)
  m.q('plugin-retry').click()
  await vi.waitFor(() => expect(m.q('plugin-state').textContent).toBe('Available'))
  expect(m.all('plugin-start-error')).toHaveLength(0)
  expect((m.q('plugin-install') as HTMLButtonElement).disabled).toBe(false)
  expect(f.calls.some((call) => call.kind === 'install')).toBe(false)
})
it('explains an unsupported offer without a futile Retry', async () => {
  const f = fictionalPlugins(false)
  f.set([
    {
      id: 'fictional-cedar',
      name: 'Fictional Cedar',
      installed: false,
      state: 'Unavailable',
      unavailableReason: 'unsupported',
    },
  ])
  const m = mount(settingsWindow('plugins', 'classic', f.client), {}, { width: 760, height: 900 })
  await vi.waitFor(() => expect(m.all('plugin-card')).toHaveLength(1))
  expect(m.q('plugin-start-error').textContent).toContain(
    'No compatible release is available for this computer',
  )
  expect(m.all('plugin-retry')).toHaveLength(0)
  expect(f.calls.some((call) => call.kind === 'install')).toBe(false)
})

it.each([
  { label: 'the list', cards: fictionalPlugins().client, shownCards: 2, message: null },
  {
    label: 'no plugins',
    cards: null,
    shownCards: 0,
    message: 'No plugins are available for this version yet.',
  },
])(
  'says plugins are loading until $label really arrives, and never says there are none before',
  async ({ cards, shownCards, message }) => {
    let answer: (reply: PluginSettingsReply) => void = () => {}
    const held = new Promise<PluginSettingsReply>((resolve) => {
      answer = resolve
    })
    const f = fictionalPlugins()
    const original = f.client.request
    f.client.request = (input) => (input.kind === 'list' ? held : original(input))
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    try {
      const m = mount(
        settingsWindow('plugins', 'classic', f.client),
        {},
        { width: 1180, height: 900 },
      )
      const seen: string[] = []
      const watch = new MutationObserver(() => {
        if (m.all('plugins-list-status').length) seen.push('list status')
        if (m.host.textContent?.includes('No plugins')) seen.push('no plugins')
        if (m.all('plugin-card').length && m.all('plugins-list-loading').length)
          seen.push('cards beside loading')
      })
      watch.observe(m.host, { subtree: true, childList: true, characterData: true })
      await nextTick()
      const loading = m.q('plugins-list-loading')
      expect(loading.querySelector('[role="status"]')?.textContent).toBe('Loading')
      expect(m.q('plugins-section').getAttribute('aria-busy')).toBe('true')
      expect(m.all('plugin-card')).toHaveLength(0)
      await vi.advanceTimersByTimeAsync(9_999)
      expect(m.all('plugins-list-slow')).toHaveLength(0)
      await vi.advanceTimersByTimeAsync(1)
      expect(m.all('plugins-list-slow')).toHaveLength(0)
      expect(loading.querySelector('[role="status"]')?.textContent).toBe('Loading')
      expect(seen).toEqual([])
      answer(cards ? await cards.request({ kind: 'list' }) : { ok: true, cards: [] })
      await vi.advanceTimersByTimeAsync(0)
      await nextTick()
      watch.disconnect()
      expect(m.all('plugins-list-loading')).toHaveLength(0)
      expect(m.all('plugins-list-slow')).toHaveLength(0)
      expect(m.q('plugins-section').getAttribute('aria-busy')).toBe('false')
      expect(m.all('plugin-card')).toHaveLength(shownCards)
      if (message) expect(m.q('plugins-list-status').textContent?.trim()).toBe(message)
      else expect(m.all('plugins-list-status')).toHaveLength(0)
      expect(seen).not.toContain('cards beside loading')
    } finally {
      vi.useRealTimers()
    }
  },
)

it('keeps Running and shows the approved agent health line for a live Chrome with dead tools', async () => {
  const f = fictionalPlugins()
  f.set([
    { id: 'chrome', name: 'Chrome', installed: true, state: 'Running', toolsUnavailable: true },
  ])
  const m = mount(settingsWindow('plugins', 'classic', f.client), {}, { width: 1180, height: 900 })
  await vi.waitFor(() => expect(m.all('plugin-card')).toHaveLength(1))
  expect(m.q('plugin-state').textContent).toBe('Running')
  expect(m.q('plugin-tools-unavailable').textContent?.trim()).toBe(
    "Agents can't use Chrome right now.",
  )
  expect(m.all('plugin-start-error')).toHaveLength(0)
  expect(m.all('plugin-retry')).toHaveLength(0)
})

it('refreshes tool health on an already open card without another catalogue fetch', async () => {
  const f = fictionalPlugins()
  f.set([{ id: 'chrome', name: 'Chrome', installed: true, state: 'Running' }])
  const original = f.client.request
  const kinds: string[] = []
  let unavailable = false
  f.client.request = async (input) => {
    kinds.push(input.kind)
    if (input.kind === 'status')
      return {
        ok: true,
        cards: [
          {
            id: 'chrome',
            name: 'Chrome',
            installed: true,
            state: 'Running',
            ...(unavailable ? { toolsUnavailable: true as const } : {}),
          },
        ],
      }
    return original(input)
  }
  // The page reads health 5 s after its last read; that timeout is moved on rather than waited out.
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  onTestFinished(() => void vi.useRealTimers())
  const m = mount(settingsWindow('plugins', 'classic', f.client), {}, { width: 1180, height: 900 })
  await vi.waitFor(() => expect(m.all('plugin-card')).toHaveLength(1))
  expect(m.all('plugin-tools-unavailable')).toHaveLength(0)
  unavailable = true
  await vi.advanceTimersByTimeAsync(5_000)
  await vi.waitFor(() =>
    expect(m.q('plugin-tools-unavailable').textContent?.trim()).toBe(
      "Agents can't use Chrome right now.",
    ),
  )
  expect(m.q('plugin-state').textContent).toBe('Running')
  expect(kinds.filter((kind) => kind === 'list')).toHaveLength(1)
})

it('offers the approved one-click Chrome restart only on the supported degraded card', async () => {
  const f = fictionalPlugins(),
    calls: string[] = []
  f.set([
    Object.assign(
      {
        id: 'chrome',
        name: 'Chrome',
        installed: true,
        state: 'Running' as const,
        toolsUnavailable: true as const,
      },
      {
        action: {
          id: 'fixture-restart',
          kind: 'restart' as const,
          label: 'Restart Chrome',
          note: 'Closes the Chrome windows BroCrew opened.',
          failureAction: 'restart Chrome',
        },
      },
    ),
  ])
  const original = f.client.request
  f.client.request = async (input) => {
    calls.push(input.kind)
    if (String(input.kind) === 'action')
      return {
        ok: true,
        cards: [{ id: 'chrome', name: 'Chrome', installed: true, state: 'Running' }],
      }
    return original(input)
  }
  const m = mount(settingsWindow('plugins', 'classic', f.client), {}, { width: 1180, height: 900 })
  await vi.waitFor(() => expect(m.all('plugin-card')).toHaveLength(1))
  expect(m.q('plugin-restart').textContent?.trim()).toBe('Restart Chrome')
  m.q('plugin-restart').click()
  await vi.waitFor(() => expect(calls.filter((kind) => kind === 'action')).toHaveLength(1))
  await vi.waitFor(() => expect(m.all('plugin-tools-unavailable')).toHaveLength(0))
  expect(m.all('plugin-restart')).toHaveLength(0)
  expect(calls).not.toContain('install')
  expect(calls).not.toContain('uninstall')
})

it('renders supplied action words, targets that card and ignores a reply after leaving', async () => {
  const f = fictionalPlugins()
  const card = {
    id: 'fictional-fir',
    name: 'Fictional Fir',
    installed: true,
    state: 'Running' as const,
    toolsUnavailable: true as const,
  }
  f.set([card])
  const m = mount(settingsWindow('plugins', 'classic', f.client), {}, { width: 1180, height: 900 })
  await vi.waitFor(() => expect(m.all('plugin-card')).toHaveLength(1))
  expect(m.all('plugin-restart')).toHaveLength(0)
  m.q('settings-tab-general').click()
  await nextTick()
  f.set([
    {
      ...card,
      action: {
        id: 'fixture-restart',
        kind: 'restart',
        label: 'Reconnect the fictional browser',
        note: 'Closes its fictional windows.',
        failureAction: 'reconnect the fictional browser',
      },
    },
  ])
  const original = f.client.request
  let finish!: (reply: PluginSettingsReply) => void
  const held = new Promise<PluginSettingsReply>((resolve) => {
    finish = resolve
  })
  const restarts: PluginSettingsRequest[] = []
  f.client.request = (input) => {
    if (input.kind === 'action') {
      restarts.push(input)
      return held
    }
    return original(input)
  }
  m.q('settings-tab-plugins').click()
  await vi.waitFor(() => expect(m.all('plugin-restart')).toHaveLength(1))
  expect(m.q('plugin-restart').textContent?.trim()).toBe('Reconnect the fictional browser')
  m.q('plugin-restart').click()
  await nextTick()
  expect(m.q('plugin-restart').hasAttribute('disabled')).toBe(true)
  m.q('plugin-restart').click()
  expect(restarts).toEqual([{ kind: 'action', actionId: 'fixture-restart', id: 'fictional-fir' }])
  m.q('settings-tab-general').click()
  await nextTick()
  finish({ ok: false, error: 'Plugin unavailable. Try again.', detail: 'Fictional late failure.' })
  await nextTick()
  expect(m.all('plugins-error')).toHaveLength(0)
  m.q('settings-tab-plugins').click()
  await vi.waitFor(() => expect(m.all('plugin-card')).toHaveLength(1))
  expect(m.all('plugins-error')).toHaveLength(0)
})

it('finishes Loading plugins before displaying the truthful Running Chrome warning', async () => {
  const f = fictionalPlugins()
  const original = f.client.request
  let answer!: (reply: PluginSettingsReply) => void
  const held = new Promise<PluginSettingsReply>((resolve) => {
    answer = resolve
  })
  f.client.request = (input) => (input.kind === 'list' ? held : original(input))
  const m = mount(settingsWindow('plugins', 'classic', f.client), {}, { width: 1180, height: 900 })
  await nextTick()
  expect(m.q('plugins-list-loading').textContent).toContain('Loading')
  expect(m.all('plugin-tools-unavailable')).toHaveLength(0)
  answer({
    ok: true,
    cards: [
      { id: 'chrome', name: 'Chrome', installed: true, state: 'Running', toolsUnavailable: true },
    ],
  })
  await vi.waitFor(() => expect(m.all('plugin-card')).toHaveLength(1))
  expect(m.all('plugins-list-loading')).toHaveLength(0)
  expect(m.q('plugins-section').getAttribute('aria-busy')).toBe('false')
  expect(m.q('plugin-state').textContent).toBe('Running')
  expect(m.q('plugin-tools-unavailable').textContent?.trim()).toBe(
    "Agents can't use Chrome right now.",
  )
})
