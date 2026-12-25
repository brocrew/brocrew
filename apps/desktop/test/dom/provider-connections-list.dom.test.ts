import { settleTicks } from '../helpers/test-timing'
import { compatibilityConnectionId, providerDescriptor } from '@brobot2/shared'
import type { ModelList } from '../../src/shared/model-choice-contracts'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { defineComponent, h, nextTick, reactive, type ComponentInternalInstance } from 'vue'
import type { Provider, ProviderConnection } from '@brobot2/shared'
import { DEFAULT_PROFILE_ID } from '../../src/shared/runtime-ipc'
import ConnectionStatusBadge from '../../src/renderer/src/components/ConnectionStatusBadge.vue'
import { ScreenCard } from './the-screens-card'

import { providersBridge } from '../../look/fixtures/providers'
import { mount, unmountAll } from './harness'
import { providerCardReadingProps } from './provider-launch.fixture'

const rows = (provider: Provider, name = 'Fictional subscription'): ProviderConnection[] => [
  {
    id: `${provider}:sign-in`,
    provider,
    name,
    authMethod: 'sign-in',
    credentialSource: 'provider-sign-in',
    enabled: true,
  },
]
const settle = (): Promise<void> =>
  settleTicks(nextTick, { rounds: 5, timerMs: 0, tickFirst: true })
function held<T>() {
  let answer!: (value: T) => void
  const promise = new Promise<T>((resolve) => {
    answer = resolve
  })
  return { promise, answer }
}
beforeEach(() => providersBridge())
afterEach(() => {
  unmountAll()
  vi.restoreAllMocks()
  Reflect.deleteProperty(window, 'api')
})

function card(read: () => Promise<readonly ProviderConnection[]>) {
  Reflect.set(window.api.runtime, 'providerConnections', read)
  const props = reactive({
    provider: 'claude' as Provider,
    capabilities: null,
    limit: null,
    limitsRead: true,
    clock: Date.now(),
    version: { version: 'fictional' },
    ...providerCardReadingProps([]),
  })
  const component = defineComponent({
    setup: () => () =>
      h(ScreenCard, {
        ...props,
        descriptor: providerDescriptor(props.provider),
      }),
  })
  return { props, m: mount(component, {}, { width: 520, height: 900 }) }
}

it('shows a pending metadata read without inventing a connection or readiness', async () => {
  const pending = held<ProviderConnection[]>()
  const { m } = card(() => pending.promise)
  await settle()
  expect(m.q('provider-connections').querySelector('[data-cy="loading-cards"]')).not.toBeNull()
  expect(m.all('provider-connection')).toHaveLength(0)
  pending.answer(rows('claude'))
  await settle()
  expect(m.all('provider-connection')).toHaveLength(1)
})

it('shows named compatibility rows only in their provider drawer', async () => {
  const { m } = card(async () => [...rows('claude'), ...rows('codex', 'Other account')])
  await settle()
  const text = m.q('provider-connections').textContent
  expect(text).toContain('Fictional subscription')
  expect(text).not.toContain('In use')
  expect(text).toContain('Ready')
  expect(text).not.toContain('Other account')
  expect(text).toContain('Subscription · Max plan')
  expect(m.all('connection-row')).toHaveLength(1)
  const entry = m.q('provider-connection')
  expect(entry.querySelectorAll('[data-cy="provider-status"]')).toHaveLength(1)
  expect(entry.querySelectorAll('[data-cy="provider-usage"]')).toHaveLength(0)
  expect(entry.querySelector('[data-cy="provider-key"]')).toBeNull()
  expect(m.all('provider-status')).toHaveLength(1)
  expect(m.all('provider-usage')).toHaveLength(0)
})

it('reads metadata beside the shared sign-in check without adding mutations', async () => {
  const auth = vi.fn(window.api.runtime.checkProviderAuth)
  const model = vi.fn(window.api.runtime.modelList)
  const login = vi.fn(window.api.runtime.signInProvider)
  window.api.runtime.checkProviderAuth = auth
  window.api.runtime.modelList = model
  window.api.runtime.signInProvider = login
  const { m } = card(async () => rows('claude'))
  await settle()
  expect(m.all('provider-connection')).toHaveLength(1)
  expect(auth.mock.calls).toEqual([
    [
      {
        provider: 'claude',
        profileId: DEFAULT_PROFILE_ID,
        connectionId: compatibilityConnectionId('claude', 'sign-in'),
      },
    ],
  ])
  // The provider's own list, and the listed connection's.
  expect(model).toHaveBeenCalledTimes(2)
  expect(login).not.toHaveBeenCalled()
})

it('uses fixed read-error words rather than displaying an exception', async () => {
  const { m } = card(async () => {
    throw new Error('fictional-private-diagnostic')
  })
  await settle()
  expect(m.q('provider-connections').textContent).toContain('Connections could not be read.')
  expect(m.q('provider-connections').textContent).not.toContain('fictional-private-diagnostic')
})

it('does not advertise models below when the existing catalog read failed', async () => {
  window.api.runtime.modelList = async () => {
    throw new Error('fictional-catalog-unavailable')
  }
  const { m } = card(async () => rows('claude'))
  await settle()
  expect(m.q('provider-connections').textContent).not.toContain('Models not checked.')
  expect(m.q('provider-connections').textContent).not.not.toContain('Models are shown below.')
})

it('shows an empty metadata result without a setup or selection control', async () => {
  const { m } = card(async () => [])
  await settle()
  expect(m.q('provider-connections').textContent).toContain('No connections yet. Add one to start.')
  expect(m.q('provider-connections').querySelectorAll('input,select,a')).toHaveLength(0)
})

it('keeps a known billing refusal from becoming a Ready key connection', async () => {
  window.api.runtime.apiKeyStatus = async () => ({
    provider: 'claude',
    set: true,
    setAt: 1,
    inUse: true,
    refusedForBilling: { at: Date.now(), aLoginRunsWithoutIt: false },
  })
  window.api.runtime.checkProviderAuth = async () => ({
    state: 'usable',
    login: 'api-key',
    expiresAt: null,
  })
  const key: ProviderConnection = {
    ...rows('claude')[0]!,
    id: 'claude:api-key',
    name: 'Fictional key',
    authMethod: 'api-key',
    credentialSource: 'provider-api-key',
  }
  const { m } = card(async () => [key])
  await settle()
  expect(m.q('provider-connection').textContent).toContain('API key needs attention')
  expect(m.q('provider-connection').textContent).not.toContain('Ready')
})

it('does not let an older metadata answer replace the selected provider reading', async () => {
  const pending = held<ProviderConnection[]>()
  let calls = 0
  const { m, props } = card(async () =>
    ++calls === 1 ? pending.promise : rows('codex', 'New name'),
  )
  await settle()
  props.provider = 'codex'
  // The screen gives each provider its own card; one card moved over is told to ask again.
  props.loginMoved++
  await settle()
  pending.answer(rows('codex', 'Old name'))
  await settle()
  expect(m.q('provider-connections').textContent).toContain('New name')
  expect(m.q('provider-connections').textContent).not.toContain('Old name')
})

it('does not claim per-connection totals or checked models for an inactive connection', async () => {
  const key: ProviderConnection = {
    ...rows('claude')[0]!,
    id: 'claude:api-key',
    name: 'Fictional key',
    authMethod: 'api-key',
    credentialSource: 'provider-api-key',
  }
  window.api.runtime.apiKeyStatus = async () => ({
    provider: 'claude',
    set: true,
    setAt: 1,
    inUse: true,
  })
  window.api.runtime.checkProviderAuth = async () => ({
    state: 'usable',
    login: 'api-key',
    expiresAt: null,
  })
  const { m } = card(async () => [...rows('claude'), key])
  await settle()
  // The sign-in check says a key is in use, so the unused subscription isn't listed.
  const entries = m.all('provider-connection')
  expect(entries).toHaveLength(1)
  expect(entries[0]!.querySelector('[data-cy=connection-status]')?.textContent).toContain('Ready')
  expect(entries[0]!.textContent).not.toContain('Models are shown below.')
  expect(entries[0]!.querySelectorAll('[data-cy="provider-key"]')).toHaveLength(1)
  expect(entries[0]!.querySelector('[data-cy="provider-status"]')).toBeNull()
  expect(entries[0]!.querySelector('[data-cy="provider-usage"]')).toBeNull()
  expect(m.all('provider-key')).toHaveLength(1)
  expect(entries[0]!.querySelectorAll('meter')).toHaveLength(0)
  expect(m.q('provider-connections').textContent).not.toContain('In use')
})

it('rereads metadata when the existing provider login notice changes', async () => {
  let current = rows('claude', 'Before')
  const { m, props } = card(async () => current)
  await settle()
  current = rows('claude', 'After')
  props.loginMoved++
  await settle()
  expect(m.q('provider-connections').textContent).toContain('After')
  expect(m.q('provider-connections').textContent).not.toContain('Before')
})

it('keeps known connections and readiness visible while the same login is rechecked', async () => {
  const pending = held<ProviderConnection[]>()
  let refreshing = false
  const { m, props } = card(() =>
    refreshing ? pending.promise : Promise.resolve(rows('claude', 'Known account')),
  )
  await settle()
  expect(m.q('provider-connection').textContent).toContain('Known account')
  expect(m.q('provider-connection').textContent).toContain('Ready')
  refreshing = true
  props.loginMoved++
  await settle()
  expect(m.all('provider-connection')).toHaveLength(1)
  expect(m.q('provider-connection').textContent).toContain('Known account')
  expect(m.q('provider-connection').textContent).toContain('Ready')
  expect(m.q('provider-connections').querySelector('[data-cy="loading-cards"]')).toBeNull()
  pending.answer(rows('claude', 'Refreshed account'))
  await settle()
  expect(m.q('provider-connection').textContent).toContain('Refreshed account')
  expect(m.q('provider-connections').getAttribute('aria-busy')).toBe('false')
})

it('clears known connections immediately when switching provider during a read', async () => {
  const pending = held<ProviderConnection[]>()
  let switching = false
  const { m, props } = card(() =>
    switching ? pending.promise : Promise.resolve(rows('claude', 'Previous provider')),
  )
  await settle()
  expect(m.q('provider-connection').textContent).toContain('Previous provider')
  switching = true
  props.provider = 'codex'
  props.loginMoved++
  await settle()
  expect(m.all('provider-connection')).toHaveLength(0)
  expect(m.q('provider-connections').textContent).not.toContain('Previous provider')
  pending.answer(rows('codex', 'Next provider'))
  await settle()
  expect(m.q('provider-connection').textContent).toContain('Next provider')
})

it('clears the previous metadata when the recheck identifies a different account', async () => {
  const pending = held<ProviderConnection[]>()
  let refreshing = false
  let account = 'first@example.test'
  window.api.runtime.checkProviderAuth = async () => {
    // Once the recheck names another account, the list's next read stays out until answered.
    refreshing = account !== 'first@example.test'
    return { state: 'usable', login: 'account', account, expiresAt: null }
  }
  const { m, props } = card(() =>
    refreshing ? pending.promise : Promise.resolve(rows('claude', 'Previous account')),
  )
  await settle()
  expect(m.q('provider-connection').textContent).toContain('Previous account')
  account = 'second@example.test'
  props.loginMoved++
  await settle()
  expect(m.all('provider-connection')).toHaveLength(0)
  expect(m.q('provider-connections').textContent).not.toContain('Previous account')
  pending.answer(rows('claude', 'Next account'))
  await settle()
  expect(m.q('provider-connection').textContent).toContain('Next account')
  expect(m.q('provider-connections').getAttribute('aria-busy')).toBe('false')
})

it('keeps model chips visible and names the pending refresh until its new answer settles', async () => {
  const pending = held<ModelList>()
  let refreshing = false
  const known: ModelList = {
    provider: 'claude',
    notAsked: null,
    standIn: null,
    lastPicked: null,
    startsOn: null,
    models: [{ id: 'fern-known', label: 'Fern known', addedBy: 'the-provider' }],
  }
  window.api.runtime.modelList = () => (refreshing ? pending.promise : Promise.resolve(known))
  const { m, props } = card(async () => rows('claude'))
  await settle()
  m.q('provider-models-all').click()
  await settle()
  expect(m.q('provider-model-row').textContent).toContain('Fern known')
  refreshing = true
  props.lists.forget(DEFAULT_PROFILE_ID, { retainAnswered: true })
  const refresh = props.lists.reread()
  await settle()
  expect(m.q('provider-model-row').textContent).toContain('Fern known')
  expect(m.q('provider-models-said').textContent).toContain('Updating models…')
  expect(m.q('provider-models').querySelector('[data-cy="loading-cards"]')).toBeNull()
  pending.answer({ ...known, models: [] })
  await refresh
  await settle()
  expect(m.all('provider-model-row')).toHaveLength(0)
  expect(m.q('provider-models').textContent).not.toContain('Updating models…')
  expect(m.q('provider-models').querySelector('[data-cy="loading-cards"]')).toBeNull()
})

it('offers Try again for a failed model list, and not while that list is being read again', async () => {
  const pending = held<ModelList>()
  const failed: ModelList = {
    provider: 'claude',
    notAsked: { ok: false, reason: 'refused', detail: 'Fictional refusal' },
    standIn: null,
    lastPicked: null,
    startsOn: null,
    models: [],
  }
  let again = false
  window.api.runtime.modelList = () => (again ? pending.promise : Promise.resolve(failed))
  const { m } = card(async () => rows('claude'))
  await settle()
  const tryAgain = () =>
    [...m.q('provider-models').querySelectorAll('button')].filter(
      (button) => button.textContent?.trim() === 'Try again',
    )
  expect(tryAgain()).toHaveLength(1)
  again = true
  tryAgain()[0]!.click()
  await settle()
  expect(m.q('provider-models-said').textContent).toContain('Updating models…')
  expect(tryAgain()).toHaveLength(0)
  pending.answer(failed)
  await settle()
  expect(m.q('provider-models-said').textContent).not.toContain('Updating models…')
  expect(tryAgain()).toHaveLength(1)
})

for (const state of ['absent', 'unknown'] as const) {
  it(`does not label an ${state} sign-in route as In use`, async () => {
    window.api.runtime.checkProviderAuth = async () => ({ state, reason: 'Fictional status' })
    const { m } = card(async () => rows('claude'))
    await settle()
    // A sign-in that was never made isn't set up, so it has no entry of its own.
    const said = state === 'absent' ? 'provider-connections' : 'provider-connection'
    expect(m.q(said).textContent).not.toMatch(/Selected|In use/)
  })
}

for (const state of ['usable', 'unknown'] as const) {
  it(`draws a ${state} connection's status with one badge in its row and its detail`, async () => {
    if (state === 'unknown')
      window.api.runtime.checkProviderAuth = async () => ({ state, reason: 'Fictional status' })
    const { m } = card(async () => rows('claude'))
    await settle()
    const badges = [m.q('connection-row').querySelector('.standing'), m.q('connection-status')]
    for (const badge of badges)
      expect(
        (badge as { __vueParentComponent?: ComponentInternalInstance } | null)?.__vueParentComponent
          ?.type,
      ).toBe(ConnectionStatusBadge)
    const [row, detail] = badges as [HTMLElement, HTMLElement]
    expect(detail.textContent).toBe(row.textContent)
    expect(detail.className).toBe(row.className)
    expect(row.classList.contains('ready')).toBe(state === 'usable')
  })
}

it('shows every choice of Add connection in a window too low for them', async () => {
  const { m } = card(async () => rows('claude'))
  await settle()
  const add = m.q('connection-add')
  // The window ends below the first choice, which needs no scrolling to take the focus.
  m.host.style.overflow = 'auto'
  m.host.style.height = `${String(add.getBoundingClientRect().bottom - m.host.getBoundingClientRect().top + 50)}px`
  add.click()
  await settle()
  const edge = m.host.getBoundingClientRect().bottom
  const choices = [...m.host.querySelectorAll('[role="menuitem"]')]
  expect(choices.length).toBeGreaterThan(1)
  for (const choice of choices) {
    expect(choice.getBoundingClientRect().bottom, choice.textContent ?? '').toBeLessThanOrEqual(
      edge,
    )
  }
})
