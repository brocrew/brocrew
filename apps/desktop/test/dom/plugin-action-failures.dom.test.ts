import { afterEach, expect, it, vi } from 'vitest'
import type {
  PluginCard,
  PluginsClient,
  PluginSettingsRequest,
  PluginSettingsReply,
  PluginWindowReview,
} from '../../src/shared/plugin-settings'
import { nextTick } from 'vue'
import PluginsSection from '../../src/renderer/src/components/PluginsSection.vue'
import { mount, unmountAll } from './harness'
import { applyTheme } from '../../src/renderer/src/lib/apply-theme'

afterEach(() => {
  unmountAll()
  applyTheme(null)
  Reflect.deleteProperty(window, 'api')
})

function actionFailures(card: Partial<PluginCard> = {}) {
  const cards: PluginCard[] = [
    {
      id: 'chrome',
      name: 'Chrome',
      installed: true,
      state: card.installed === false ? 'Available' : 'Running',
      ...(card.installed === false ? {} : { installedVersion: '1.0.1', updateVersion: '1.0.2' }),
      ...card,
    },
  ]
  const calls: PluginSettingsRequest[] = []
  const faults = new Map<
    PluginSettingsRequest['kind'],
    (input: PluginSettingsRequest) => PluginSettingsReply | Promise<PluginSettingsReply>
  >()
  const invalidations = new Set<() => void>()
  const closed = new Set<(id: string) => void>()
  const review: PluginWindowReview = {
    id: 'chrome',
    action: cards[0]!.installed ? 'update' : 'install',

    consent: { reviewId: crypto.randomUUID() },
    details: {
      version: '1.0.2',
      digest: 'a'.repeat(64),
      manifestSha256: 'c'.repeat(64),
      authors: ['fern-makers'],
      permissions: { description: 'Fictional recipes', resources: [] },
    },
    installed: null,
    changes: { authors: true, permissions: true },
  }
  const client: PluginsClient = {
    async request(input) {
      calls.push(input)
      const fault = faults.get(input.kind)
      if (fault) return fault(input)
      return input.kind === 'prepare'
        ? { ok: true, review }
        : { ok: true, cards: cards.map((c) => ({ ...c })) }
    },
    onClosed(listener) {
      closed.add(listener)
      return () => closed.delete(listener)
    },
    onReviewInvalidated(listener) {
      invalidations.add(listener)
      return () => invalidations.delete(listener)
    },
  }
  return { cards, calls, faults, review, client, invalidations, closed }
}
const actionRefused: PluginSettingsReply = {
  ok: false,
  error: 'Plugin unavailable. Try again.',
  detail: 'The fictional owner refused this action.',
  mutationFailure: 'unavailable',
  stack: 'fictional-private-stack',
}

it('only explains the upgrade needed for an uninstalled plugin the service cannot offer', async () => {
  const f = actionFailures({
    installed: false,
    state: 'Unavailable',
    mutationBlocked: 'owner-incompatible',
  })
  const m = mount(PluginsSection, { client: f.client })
  await vi.waitFor(() => expect(m.q('plugin-card').textContent).toContain('every BroCrew'))
  expect(m.all('plugin-start-error')).toHaveLength(0)
  expect(m.all('plugin-retry')).toHaveLength(0)
  expect(m.q('plugin-install').hasAttribute('disabled')).toBe(true)
})

it.each([
  'review-install',
  'review-update',
  'install',
  'update',
  'uninstall',
  'configure',
  'retry',
  'restart',
  'guarded-install',
  'guarded-update',
])(
  'shows the active %s action and public cause instead of silently re-enabling it',
  async (action) => {
    const install =
        action === 'install' || action === 'review-install' || action === 'guarded-install',
      guarded = action.startsWith('guarded'),
      review = action.startsWith('review') || guarded
    const f = actionFailures({
      installed: !install,
      ...(review ? { preparationRequired: true } : {}),
      ...(action === 'retry' ? { state: 'Unavailable' } : {}),
      ...(action === 'restart'
        ? {
            toolsUnavailable: true,
            action: {
              id: 'fixture-restart',
              kind: 'restart' as const,
              label: 'Restart Chrome',
              note: 'Closes the Chrome windows BroCrew opened.',
              failureAction: 'restart Chrome',
            },
          }
        : {}),
    })
    const kind = action.startsWith('review')
      ? 'prepare'
      : guarded
        ? install
          ? 'install'
          : 'update'
        : action === 'restart'
          ? 'action'
          : action
    if (
      !['prepare', 'install', 'update', 'uninstall', 'configure', 'retry', 'action'].includes(kind)
    )
      throw new Error('unexpected action')
    const inputKind = (kind === 'action' ? 'action' : kind) as PluginSettingsRequest['kind']
    const m = mount(PluginsSection, { client: f.client })
    await vi.waitFor(() => expect(m.all('plugin-card')).toHaveLength(1))
    if (guarded) {
      m.q(install ? 'plugin-review-install' : 'plugin-review-update').click()
      await vi.waitFor(() => expect(m.all('plugin-review-details')).toHaveLength(1))
    }
    f.faults.set(inputKind, () => actionRefused)
    m.q(guarded ? 'plugin-review-confirm' : `plugin-${action}`).click()
    if (action === 'uninstall') {
      await nextTick()
      m.q('plugin-uninstall-confirm').click()
    }
    await vi.waitFor(() => expect(m.all('plugins-error')).toHaveLength(1))
    const text = m.q('plugins-error').textContent!
    expect(text).toContain("Couldn't")
    expect(text).toContain('Chrome')
    expect(text).toContain('The fictional owner refused this action.')
    expect(text).toContain('Try again')
    expect(text).not.toContain("This change couldn't be confirmed")
    expect(m.host.textContent).not.toContain('fictional-private-stack')
  },
)

it('reports a rejected bridge without exposing the private rejection or replacing it with a consent warning', async () => {
  const f = actionFailures({ state: 'Unavailable' }),
    m = mount(PluginsSection, { client: f.client })
  f.faults.set('retry', () => {
    throw new Error('fictional-private-view-path')
  })
  await vi.waitFor(() => expect(m.all('plugin-retry')).toHaveLength(1))
  m.q('plugin-retry').click()
  await vi.waitFor(() => expect(m.all('plugins-error')).toHaveLength(1))
  expect(m.q('plugins-error').textContent).toContain('Settings request failed')
  expect(m.q('plugins-error').textContent).toContain('Try again')
  expect(m.host.textContent).not.toContain('fictional-private-view-path')
})

it.each(['retry', 'restart'] as const)(
  'reports an unchanged degraded status after %s',
  async (action) => {
    const f = actionFailures(
        action === 'retry'
          ? { state: 'Unavailable' }
          : {
              toolsUnavailable: true,
              action: {
                id: 'fixture-restart',
                kind: 'restart' as const,
                label: 'Restart Chrome',
                note: 'Closes the Chrome windows BroCrew opened.',
                failureAction: 'restart Chrome',
              },
            },
      ),
      m = mount(PluginsSection, { client: f.client })
    await vi.waitFor(() => expect(m.all(`plugin-${action}`)).toHaveLength(1))
    m.q(`plugin-${action}`).click()
    await vi.waitFor(() => expect(m.all('plugins-error')).toHaveLength(1))
    expect(m.q('plugins-error').textContent).toContain(
      action === 'retry' ? 'start Chrome again' : 'after the restart request',
    )
    expect(m.all('plugin-install')).toHaveLength(0)
  },
)

it('uses the supplied failure phrase and reports a missing target after a restart', async () => {
  const f = actionFailures({
    id: 'fictional-fir',
    name: 'Fictional Fir',
    toolsUnavailable: true,
    action: {
      id: 'fixture-restart',
      kind: 'restart',
      label: 'Reconnect the fictional browser',
      note: 'Closes its fictional windows.',
      failureAction: 'reconnect the fictional browser',
    },
  })
  const m = mount(PluginsSection, { client: f.client })
  await vi.waitFor(() => expect(m.all('plugin-restart')).toHaveLength(1))
  f.faults.set('action', () => actionRefused)
  m.q('plugin-restart').click()
  await vi.waitFor(() =>
    expect(m.q('plugins-error').textContent).toContain("Couldn't reconnect the fictional browser."),
  )
  expect(m.q('plugins-error').textContent).toContain('The fictional owner refused this action.')
  f.faults.set('action', () => ({ ok: true, cards: [] }))
  m.q('plugin-restart').click()
  await vi.waitFor(() =>
    expect(m.q('plugins-error').textContent).toContain(
      'Fictional Fir is still unavailable after the restart request.',
    ),
  )
  expect(m.q('plugins-error').textContent).toContain('did not report why')
  expect(f.calls.filter((call) => call.kind === 'action')).toEqual([
    { kind: 'action', actionId: 'fixture-restart', id: 'fictional-fir' },
    { kind: 'action', actionId: 'fixture-restart', id: 'fictional-fir' },
  ])
})

it('does not install after a failed prerequisite close', async () => {
  const f = actionFailures({ installed: false }),
    m = mount(PluginsSection, { client: f.client })
  f.faults.set('close', () => actionRefused)
  await vi.waitFor(() => expect(m.all('plugin-install')).toHaveLength(1))
  m.q('plugin-install').click()
  await vi.waitFor(() => expect(m.all('plugins-error')).toHaveLength(1))
  expect(m.q('plugins-error').textContent).toContain('close')
  expect(m.q('plugins-error').textContent).toContain('The fictional owner refused this action.')
  expect(f.calls.filter((c) => c.kind === 'install')).toHaveLength(0)
  expect(m.q('plugin-install').hasAttribute('disabled')).toBe(false)
  f.faults.delete('close')
})

it.each([
  ['deleted', 'local data was deleted'],
  ['retained', 'local data was kept'],
] as const)('sends uninstall while the page cannot close (data %s)', async (data, words) => {
  const f = actionFailures(),
    m = mount(PluginsSection, { client: f.client })
  f.faults.set('close', () => actionRefused)
  f.faults.set('uninstall', () => ({
    ok: true,
    cards: [{ id: 'chrome', name: 'Chrome', installed: false, state: 'Available' }],
    removal: { data, notice: 'Check the fictional phone.' },
  }))
  await vi.waitFor(() => expect(m.all('plugin-uninstall')).toHaveLength(1))
  m.q('plugin-uninstall').click()
  await nextTick()
  m.q('plugin-uninstall-confirm').click()
  await vi.waitFor(() => expect(m.all('plugins-removal-notice')).toHaveLength(1))
  expect(m.q('plugins-removal-notice').textContent).toContain(words)
  expect(m.q('plugins-removal-notice').textContent).toContain('Check the fictional phone.')
  expect(m.q('plugin-state').textContent).toBe('Available')
  expect(m.all('plugins-error')).toHaveLength(0)
  expect(f.calls.map((c) => c.kind).filter((kind) => kind !== 'list')).toEqual(['uninstall'])
  f.faults.delete('close')
})

it.each(['configuration', 'review'])(
  'reports an active failed %s close, but ignores the same failure after replacement',
  async (view) => {
    const f = actionFailures({ preparationRequired: true }),
      m = mount(PluginsSection, { client: f.client })
    await vi.waitFor(() => expect(m.all('plugin-card')).toHaveLength(1))
    const open = async () => {
      m.q(view === 'configuration' ? 'plugin-configure' : 'plugin-review-update').click()
      await vi.waitFor(() =>
        expect(
          m.all(view === 'configuration' ? 'plugin-stage' : 'plugin-review-details'),
        ).toHaveLength(1),
      )
    }
    await open()
    f.faults.set('close', () => actionRefused)
    m.q(view === 'configuration' ? 'plugin-close' : 'plugin-review-cancel').click()
    await vi.waitFor(() => expect(m.all('plugins-error')).toHaveLength(1))
    expect(m.q('plugins-error').textContent).toContain('close')
    let finish!: (reply: PluginSettingsReply) => void
    f.faults.delete('close')
    await open()
    f.faults.set(
      'close',
      () =>
        new Promise((resolve) => {
          finish = resolve
        }),
    )
    m.q(view === 'configuration' ? 'plugin-close' : 'plugin-review-cancel').click()
    await nextTick()
    await open()
    finish(actionRefused)
    await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()))
    expect(m.all('plugins-error')).toHaveLength(0)
    expect(m.all(view === 'configuration' ? 'plugin-stage' : 'plugin-review-details')).toHaveLength(
      1,
    )
    f.faults.delete('close')
  },
)

it('preserves the active bounds failure and a failed cleanup close without losing either cause', async () => {
  const f = actionFailures(),
    m = mount(PluginsSection, { client: f.client })
  await vi.waitFor(() => expect(m.all('plugin-configure')).toHaveLength(1))
  m.q('plugin-configure').click()
  await vi.waitFor(() => expect(f.calls.some((c) => c.kind === 'configure')).toBe(true))
  await vi.waitFor(() => expect(m.q('plugin-stage').getAttribute('aria-busy')).toBe('false'))
  f.faults.set('bounds', () => actionRefused)
  f.faults.set('close', () => ({
    ok: false,
    error: 'Plugin unavailable. Try again.',
    detail: 'The fictional page could not close.',
  }))
  window.dispatchEvent(new Event('resize'))
  await vi.waitFor(() => expect(m.all('plugins-error')).toHaveLength(1))
  await vi.waitFor(() =>
    expect(m.q('plugins-error').textContent).toContain('The fictional page could not close.'),
  )
  expect(m.q('plugins-error').textContent).toContain('The fictional owner refused this action.')
  expect(m.q('plugins-error').textContent).toContain('resize')
  f.faults.delete('close')
})

it('reports an externally invalidated review without restoring late consent or failures', async () => {
  const f = actionFailures({ preparationRequired: true }),
    m = mount(PluginsSection, { client: f.client })
  let finish!: (reply: PluginSettingsReply) => void
  f.faults.set(
    'prepare',
    () =>
      new Promise((resolve) => {
        finish = resolve
      }),
  )
  await vi.waitFor(() => expect(m.all('plugin-review-update')).toHaveLength(1))
  m.q('plugin-review-update').click()
  await vi.waitFor(() => expect(f.calls.some((c) => c.kind === 'prepare')).toBe(true))
  for (const invalidate of f.invalidations) invalidate()
  finish({ ok: true, review: f.review })
  await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()))
  expect(m.all('plugin-review-details')).toHaveLength(0)
  expect(m.q('plugins-error').textContent).toContain('Review is out of date. Review again.')
  expect(m.q('plugins-error').textContent).toContain('Review again')
  expect(m.q('plugin-review-update').hasAttribute('disabled')).toBe(false)
  m.q('plugin-review-update').click()
  await nextTick()
  m.unmount()
  finish(actionRefused)
  await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()))
  expect(m.host.textContent).toBe('')
  expect(f.invalidations.size).toBe(0)
  expect(f.closed.size).toBe(0)
})

it.each([
  ['network', "Couldn't download this plugin. Check your connection and try again."],
  ['download-stalled', 'The plugin download stalled. Try again.'],
  [
    'package-invalid',
    "Couldn't verify this plugin package. Download it again or contact its publisher.",
  ],
] as const)(
  'shows the public %s cause once when the producer supplies that same detail',
  async (mutationFailure, detail) => {
    const f = actionFailures({ preparationRequired: true }),
      m = mount(PluginsSection, { client: f.client })
    f.faults.set('prepare', () => ({
      ok: false,
      error: 'Plugin unavailable. Try again.',
      detail,
      mutationFailure,
    }))
    await vi.waitFor(() => expect(m.all('plugin-review-update')).toHaveLength(1))
    m.q('plugin-review-update').click()
    await vi.waitFor(() => expect(m.all('plugins-error')).toHaveLength(1))
    const text = m.q('plugins-error').textContent!
    expect(text).toContain("Couldn't update Chrome.")
    expect(text.split(detail)).toHaveLength(2)
  },
)

it('reports a missing reply for the current clicked action', async () => {
  const f = actionFailures({ state: 'Unavailable' }),
    m = mount(PluginsSection, { client: f.client })
  f.faults.set('retry', () => undefined as unknown as PluginSettingsReply)
  await vi.waitFor(() => expect(m.all('plugin-retry')).toHaveLength(1))
  m.q('plugin-retry').click()
  await vi.waitFor(() => expect(m.all('plugins-error')).toHaveLength(1))
  expect(m.q('plugins-error').textContent).toContain('did not return a reply')
  expect(m.q('plugins-error').textContent).toContain('start Chrome again')
  expect(m.q('plugin-retry').hasAttribute('disabled')).toBe(false)
})

it('keeps an old pre-close failure from installing or showing an error after unmount', async () => {
  const f = actionFailures({ installed: false }),
    m = mount(PluginsSection, { client: f.client })
  const finishes: ((reply: PluginSettingsReply) => void)[] = []
  f.faults.set('close', () => new Promise((resolve) => finishes.push(resolve)))
  await vi.waitFor(() => expect(m.all('plugin-install')).toHaveLength(1))
  m.q('plugin-install').click()
  await vi.waitFor(() => expect(finishes).toHaveLength(1))
  m.unmount()
  finishes[0]!(actionRefused)
  await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()))
  expect(f.calls.filter((c) => c.kind === 'install')).toHaveLength(0)
  expect(m.host.textContent).toBe('')
  f.faults.delete('close')
})

it('keeps the mutation cause visible when its follow-up catalogue refresh also fails', async () => {
  const f = actionFailures({ preparationRequired: true }),
    m = mount(PluginsSection, { client: f.client })
  await vi.waitFor(() => expect(m.all('plugin-review-update')).toHaveLength(1))
  m.q('plugin-review-update').click()
  await vi.waitFor(() => expect(m.all('plugin-review-details')).toHaveLength(1))
  f.faults.set('update', () => actionRefused)
  f.faults.set('list', () => ({ ok: false, listState: 'fetch-error' }))
  m.q('plugin-review-confirm').click()
  await vi.waitFor(() =>
    expect(m.q('plugins-error').textContent).toContain('The fictional owner refused this action.'),
  )
  await vi.waitFor(() =>
    expect(m.q('plugins-error').textContent).toContain("Couldn't refresh plugins"),
  )
  expect(m.all('plugin-review-details')).toHaveLength(0)
  expect(f.calls.filter((c) => c.kind === 'update')).toHaveLength(1)
})

it('keeps the installed version when an older status reply arrives after an update', async () => {
  const f = actionFailures()
  const finishes: ((reply: PluginSettingsReply) => void)[] = []
  f.faults.set('status', () => new Promise((resolve) => finishes.push(resolve)))
  // The page reads status 5 s after its last read; that timeout is moved on rather than waited out.
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  const m = mount(PluginsSection, { client: f.client })
  try {
    await vi.waitFor(() => expect(m.all('plugin-update')).toHaveLength(1))
    await vi.advanceTimersByTimeAsync(5_000)
    await vi.waitFor(() => expect(finishes).toHaveLength(1))
    f.faults.set('update', () => ({
      ok: true,
      cards: [{ ...f.cards[0]!, installedVersion: '1.0.2', updateVersion: undefined }],
    }))
    m.q('plugin-update').click()
    await vi.waitFor(() => expect(m.all('plugin-update')).toHaveLength(0))
    finishes[0]!({ ok: true, cards: f.cards })
    await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()))
    expect(m.all('plugin-update')).toHaveLength(0)
    expect(m.q('plugin-card').textContent).toContain('1.0.2')
    expect(m.all('plugins-error')).toHaveLength(0)
  } finally {
    for (const finish of finishes) finish({ ok: true, cards: f.cards })
    m.unmount()
    vi.useRealTimers()
  }
})

it.each(['install', 'update', 'uninstall', 'restart'] as const)(
  'shows no failure for a done %s whose answer carries no list',
  async (action) => {
    const f = actionFailures(
        action === 'install'
          ? { installed: false }
          : action === 'restart'
            ? {
                toolsUnavailable: true,
                action: {
                  id: 'fixture-restart',
                  kind: 'restart' as const,
                  label: 'Restart Chrome',
                  note: 'Closes the Chrome windows BroCrew opened.',
                  failureAction: 'restart Chrome',
                },
              }
            : {},
      ),
      m = mount(PluginsSection, { client: f.client })
    await vi.waitFor(() => expect(m.all(`plugin-${action}`)).toHaveLength(1))
    const kind = action === 'restart' ? 'action' : action
    f.faults.set(kind, () => ({
      ok: true,
      ...(action === 'uninstall'
        ? { removal: { data: 'deleted' as const, notice: 'Check your fictional phone.' } }
        : {}),
    }))
    m.q(`plugin-${action}`).click()
    if (action === 'uninstall') {
      await nextTick()
      m.q('plugin-uninstall-confirm').click()
    }
    await vi.waitFor(() => expect(f.calls.filter((c) => c.kind === kind)).toHaveLength(1))
    // The fake answers at once, so a frame later the page has taken the reply.
    await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()))
    expect(m.q(`plugin-${action}`).hasAttribute('disabled')).toBe(false)
    expect(m.all('plugins-error')).toHaveLength(0)
    if (action === 'uninstall')
      expect(m.q('plugins-removal-notice').textContent?.trim()).toBe(
        "Chrome's local data was deleted. Check your fictional phone.",
      )
  },
)
