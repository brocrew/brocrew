import { unreadUsage } from './usage-cards'
import { afterEach, expect, it, vi } from 'vitest'
import { nextTick } from 'vue'
import type { AppInfo } from '@brobot2/shared'
import AppTitleBar from '../../src/renderer/src/components/AppTitleBar.vue'
import SignInPanel from '../../src/renderer/src/components/SignInPanel.vue'
import ProvidersScreen from '../../src/renderer/src/components/ProvidersScreen.vue'
import { providersBridge } from '../../look/fixtures/providers'
import { railFacts } from '../../src/renderer/src/composables/useWhoCalledWhom'
import { attributedUsageFixtures, runningSignInFixtures } from './provider-launch.fixture'
import { CAPABILITY_FIXTURE } from '../provider-capability-fixture'
import { mount, unmountAll } from './harness'
import { assertDrawn, drawnReady } from './drawn'

afterEach(() => {
  unmountAll()
  railFacts().update({ runningConversations: null })
  vi.unstubAllEnvs()
})
const info: AppInfo = {
  name: 'BroCrew',
  windowTitle: 'BroCrew',
  workspace: { name: 'Bakery', path: '/fictional/bakery', isDefault: false },
  version: '0.1.5',
  step: '',
  build: {
    id: 'a1b2c3d',
    commit: 'a1b2c3d'.padEnd(40, '0'),
    dirty: false,
    branches: [{ name: 'meadow', tip: 'b2c3d4e', held: true }],
  },
  db: { migrationsApplied: 7, providerSessionCount: 0 },
}
async function settle() {
  for (let index = 0; index < 5; index++) {
    await nextTick()
    await new Promise((resolve) => setTimeout(resolve, 0))
  }
  await drawnReady()
}
it.each([true, false])('shows build diagnostics only in development (%s)', async (development) => {
  providersBridge()
  vi.stubEnv('DEV', development)
  const m = mount(AppTitleBar, { info, error: null }, { width: 1180, height: 32 })
  await settle()
  expect(m.all('build-line')).toHaveLength(development ? 1 : 0)
  expect(m.all('app-info')).toHaveLength(development ? 1 : 0)
  expect(m.host.textContent).not.toContain('Saved locally')
  expect(m.host.querySelector('.sync-dot')).toBeNull()
  if (development) {
    expect(m.q('build-line').textContent).toContain('a1b2c3d · schema 7')
    expect(m.q('build-line').getAttribute('title')).toContain('meadow')
  } else {
    expect(m.host.textContent).not.toMatch(/a1b2c3d|schema|meadow/)
  }
})

it.each([true, false])(
  'shows startup errors independently of build diagnostics (%s)',
  async (development) => {
    providersBridge()
    vi.stubEnv('DEV', development)
    for (const read of [null, info]) {
      const m = mount(
        AppTitleBar,
        { info: read, error: 'Could not read capabilities' },
        { width: 1180, height: 32 },
      )
      await settle()
      expect(m.q('startup-error').textContent).toBe('Could not read capabilities')
      expect(m.all('build-line')).toHaveLength(development && read ? 1 : 0)
      m.unmount()
    }
    const empty = mount(AppTitleBar, { info: null, error: null }, { width: 1180, height: 32 })
    expect(empty.all('app-info')).toHaveLength(0)
  },
)

it('explains unknown title-bar usage through its tooltip and accessible name', async () => {
  providersBridge()
  window.api.runtime.providerUsage = async () => attributedUsageFixtures(unreadUsage())
  railFacts().update({ runningConversations: runningSignInFixtures() })
  const m = mount(AppTitleBar, { info: null, error: null }, { width: 1180, height: 32 })
  await settle()
  const usage = m.q('app-usage')
  expect(usage.getAttribute('title')).toContain('0 working of 2 agents open')
  expect(usage.getAttribute('title')).toContain('Their memory: not read yet')
  assertDrawn(usage, 'unknown usage', m.host)
  expect(usage.scrollWidth).toBeLessThanOrEqual(usage.clientWidth + 1)
  for (const words of [
    'Claude · subscription 5-hour usage: unknown',
    'Claude · subscription weekly usage: unknown',
    'Codex · ChatGPT weekly usage: unknown',
  ]) {
    expect(usage.getAttribute('title')).toContain(words)
    expect(usage.getAttribute('aria-label')).toContain(words)
  }
})

it('explains the provider connection and the empty API key in plain words', async () => {
  providersBridge()
  const m = mount(
    ProvidersScreen,
    { capabilities: CAPABILITY_FIXTURE, warnings: null, clock: Date.now() },
    { width: 1180, height: 1000 },
  )
  await settle()
  assertDrawn(m.q('providers-screen'), 'Providers page', m.host)
  expect(m.host.textContent).toContain(
    'Each provider has its own connections. Each connection has its own models.',
  )
  expect(m.q('providers-per-workspace').textContent?.trim()).toBe(
    'Keys are saved for this workspace only.',
  )
  // The key field is in the sheet that adds a key.
  for (const provider of ['claude', 'codex']) {
    const card = m.host.querySelector<HTMLElement>(
      `[data-cy="provider-card"][data-provider="${provider}"]`,
    )
    expect(card).not.toBeNull()
    card!.querySelector<HTMLButtonElement>('[data-cy="connection-add"]')!.click()
    await settle()
    m.q('connection-add-api-key').click()
    await settle()
    expect(m.all('provider-key-none')).toHaveLength(0)
    const field = m.q('provider-key-input') as HTMLInputElement
    assertDrawn(field, `${provider} API key paste field`, m.host)
    expect(field.placeholder).toContain('API key')
    expect(field.value).toBe('')
    m.q('connection-key-sheet')
      .querySelector<HTMLButtonElement>('[data-cy="close-overlay"]')!
      .click()
    await settle()
    expect(m.all('connection-key-sheet')).toHaveLength(0)
  }
})

it.each(['claude', 'codex'] as const)('names %s in each sign-in state', async (provider) => {
  const service = provider === 'claude' ? 'Claude' : 'Codex'
  for (const [state, words] of [
    ['absent', `Sign in to use ${service} with this agent`],
    ['stale', `Sign in again to use ${service} with this agent`],
    ['unknown', `Couldn't check this agent's ${service} sign-in`],
  ] as const) {
    const m = mount(
      SignInPanel,
      {
        displayName: service,
        state: { state, reason: 'Try signing in.' },
        signIn: { state: 'available' },
        reprovision: { state: 'available' },
        busy: 'idle',
        notice: null,
      },
      { width: 440, height: 450 },
    )
    await settle()
    expect(m.q('sign-in-heading').textContent).toBe(words)
    expect(m.q('sign-in-start').textContent?.trim()).toBe('Sign in for all agents')
    expect(m.q('sign-in-caveat').textContent?.replace(/\s+/g, ' ').trim()).toBe(
      'Sign in here to keep this login separate.',
    )
    unmountAll()
  }
})
