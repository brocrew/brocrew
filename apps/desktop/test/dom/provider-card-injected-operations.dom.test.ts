import { providerConnectionFixtures } from '../../look/fixtures/providers'
import { asClient } from '../lib/desktop-client'
import { inertSetup } from '../lib/inert-window-api'
import { afterEach, expect, it, vi } from 'vitest'
import { settleTicks } from '../helpers/test-timing'
import { defineComponent, h, nextTick, provide, reactive } from 'vue'
import { providerDescriptor } from '@brobot2/shared'
import type { ClientProviderApi } from '../../src/shared/client-provider-api'
import type { ApiKeyStatus, ProviderVersion } from '../../src/shared/runtime-ipc'
import { CLIENT_PROVIDERS } from '../../src/renderer/src/client-provider/injection'
import { ScreenCard } from './the-screens-card'
import ModelPicker from '../../src/renderer/src/components/ModelPicker.vue'
import type { ModelList } from '../../src/shared/model-choice-contracts'
import { useModelLists } from '../../src/renderer/src/composables/useModelLists'
import { DEFAULT_PROFILE_ID } from '../../src/shared/runtime-ipc'
import { mount, unmountAll } from './harness'
import {
  connectionKindFixtures,
  connectionViewFixtures,
} from '../../look/fixtures/connection-reads'

const settle = (): Promise<void> =>
  settleTicks(nextTick, { rounds: 6, timerMs: 0, tickFirst: true })
afterEach(() => {
  unmountAll()
  Reflect.deleteProperty(window, 'api')
})
function card(models: ModelList['models'] = []) {
  const descriptor = {
    ...providerDescriptor('claude'),
    displayName: 'Fern',
  }
  const empty: ApiKeyStatus = { provider: 'claude', set: false, setAt: null, inUse: false }
  const saved = { ...empty, set: true, inUse: true }
  let stored = empty
  const list = {
    provider: 'claude' as const,
    models,
    notAsked: null,
    standIn: null,
    startsOn: null,
    lastPicked: null,
  }
  const api: ClientProviderApi = {
    providerCatalogue: async () => [descriptor],
    providerSetup: async () => ({ claude: null, codex: null, opencode: null }),
    providerUsage: async () => ({ claude: [], codex: [], opencode: [] }),
    keptOnThePreviousAccount: async () => [],
    moveToTheCurrentAccount: async () => 0,
    providerConnections: async () => providerConnectionFixtures(),
    connectionKinds: async (provider) => connectionKindFixtures(provider),
    // The host's list over this client's own records, read without counting as the card's calls.
    connectionViews: async (provider) =>
      connectionViewFixtures(
        {
          providerConnections: async () => providerConnectionFixtures(),
          apiKeyStatus: async () => stored,
          checkProviderAuth: async () => ({ state: 'usable', login: 'account', expiresAt: null }),
        },
        provider,
      ),
    updateProviderConnection: async () => {
      throw new Error('No metadata edit expected by this card test')
    },
    addProviderConnection: async () => {
      throw new Error('No connection is added by this card')
    },
    addServerConnection: async () => {
      throw new Error('No server is added by this card')
    },
    removeProviderConnection: async () => {
      throw new Error('No connection is removed by this card')
    },
    providerVersions: async () => {
      throw new Error('No version read expected by this card')
    },
    providerResources: async () => {
      throw new Error('No resource read expected by this card')
    },
    providerLaunchChoices: async () => ({
      list,
      auth: { state: 'usable', login: 'account', expiresAt: null },
      ready: true,
      defaultModel: null,
      defaultModelToSend: null,
    }),
    resolveProviderLaunch: async () => ({
      provider: 'claude',
      pickerProvider: 'claude',
      readiness: [],
    }),
    addHandAddedModel: async () => [],
    deleteHandAddedModel: async () => [],
    checkProviderAuth: async () => ({ state: 'usable', login: 'account', expiresAt: null }),
    apiKeyStatus: async () => stored,
    setApiKey: vi.fn<ClientProviderApi['setApiKey']>(async () => saved),
    removeApiKey: vi.fn<ClientProviderApi['removeApiKey']>(async () => empty),
    checkApiKey: vi.fn<ClientProviderApi['checkApiKey']>(async () => ({
      ok: false,
      reason: 'Fern supplied refusal.',
    })),
    reprovisionProviderAuth: vi.fn<ClientProviderApi['reprovisionProviderAuth']>(
      async () => 'replaced',
    ),
    reprovisionProviderHomes: vi.fn<ClientProviderApi['reprovisionProviderHomes']>(async () => ({
      replaced: 1,
      pending: 0,
      skipped: 0,
      failed: 0,
      profiles: [{ profileId: 'fern', state: 'replaced' }],
    })),
    signInProvider: async () => ({
      success: false,
      state: { state: 'unknown', reason: 'Not requested.' },
    }),
    cancelProviderSignIn: async () => {},
    onProvidersChanged: () => () => {},
    setup: inertSetup,
  }
  const forbidden = vi.fn(() => {
    throw new Error('ProviderCard reached the global operation')
  })
  Reflect.set(window, 'api', {
    runtime: {
      providerConnections: async () => [],
      setApiKey: forbidden,
      removeApiKey: forbidden,
      checkApiKey: forbidden,
      reprovisionProviderAuth: forbidden,
      reprovisionProviderHomes: forbidden,
    },
  })
  const version: ProviderVersion = {
    version: 'fictional',
    program: {
      standing: 'tested',
      from: 'native-installer',
      installerLabel: 'Fern’s supplied installer',
      path: '/fictional/fern',
      version: 'fictional',
      tested: null,
      said: 'Opaque program observation.',
      help: null,
      others: [],
      updatedFrom: null,
    },
  }
  const props = reactive({
    provider: 'claude' as const,
    descriptor,
    capabilities: null,
    limit: null,
    limitsRead: true,
    clock: Date.now(),
    version,
    readings: [],
    resources: null,
    resourcesPaused: false,
    resourcesError: null,
    loginMoved: 0,
  })
  const m = mount(
    defineComponent({
      setup() {
        provide(CLIENT_PROVIDERS, asClient(api))
        return () => h(ScreenCard, props)
      },
    }),
    {},
    { width: 760, height: 1400 },
  )
  return {
    api,
    list,
    props,
    m,
    forbidden,
    saved,
    store: (value: ApiKeyStatus) => {
      stored = value
    },
  }
}
it('uses injected key operations, keeps the key in its busy field and keeps supplied refusal words', async () => {
  const out = card()
  await settle()
  out.m.q('connection-add').click()
  await settle()
  out.m.q('connection-add-api-key').click()
  await settle()
  let finish!: (value: ApiKeyStatus) => void
  vi.mocked(out.api.setApiKey).mockImplementationOnce(
    () =>
      new Promise((done) => {
        finish = done
      }),
  )
  const field = out.m.q('provider-key-input') as HTMLInputElement
  field.value = 'fictional-key'
  field.dispatchEvent(new Event('input', { bubbles: true }))
  await nextTick()
  field.closest('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
  await nextTick()
  expect(field.value).toBe('fictional-key')
  expect(field.disabled).toBe(true)
  expect(out.api.setApiKey).toHaveBeenCalledExactlyOnceWith({
    provider: 'claude',
    key: 'fictional-key',
  })
  out.store(out.saved)
  finish(out.saved)
  // Save and check: the new key is checked without another press.
  await settle()
  expect(out.api.checkApiKey).toHaveBeenCalledExactlyOnceWith({ provider: 'claude' })
  expect(out.m.q('provider-key-said').textContent?.trim()).toBe('Key check failed. Try again.')
  expect(
    out.m.host.querySelector('[data-cy="provider-key-wrong"] [data-cy="error-details-text"]')
      ?.textContent,
  ).toBe('Fern supplied refusal.')
  // The host no longer lists a key once it is removed.
  out.store({ provider: 'claude', set: false, setAt: null, inUse: false })
  out.m.q('provider-key-remove').click()
  await settle()
  expect(out.api.removeApiKey).toHaveBeenCalledExactlyOnceWith({ provider: 'claude' })
  // The removed key is no longer listed.
  expect(out.m.all('provider-key')).toHaveLength(0)
  expect(out.forbidden).not.toHaveBeenCalled()
})
it('renders supplied installer words and preserves an older observation without guessing its owner', async () => {
  const { m, props } = card()
  await settle()
  m.q('provider-details').click()
  await settle()
  expect(m.q('provider-version').textContent).toContain('Fern’s supplied installer')
  expect(m.q('provider-version').textContent).not.toContain('Anthropic')
  if (!props.version.program) throw new Error('Fixture requires a program')
  props.version = {
    ...props.version,
    program: { ...props.version.program, installerLabel: undefined },
  }
  await nextTick()
  expect(m.q('provider-version').textContent).toContain('native-installer')
  expect(m.q('provider-version').textContent).not.toContain('Anthropic')
})
it('keeps the supplied login and individual check without offering or sampling a bulk copy', async () => {
  const { m, api, forbidden } = card()
  const check = vi.spyOn(api, 'checkProviderAuth')
  await settle()
  expect(m.q('provider-status').textContent).toContain('Check again')
  expect(m.all('copy-all-sign-ins')).toHaveLength(0)
  expect(api.reprovisionProviderHomes).not.toHaveBeenCalled()
  const before = check.mock.calls.length
  const button = [...m.q('provider-status').querySelectorAll<HTMLButtonElement>('button')].find(
    (item) => item.textContent?.trim() === 'Check again',
  )!
  button.click()
  await settle()
  expect(check).toHaveBeenCalledTimes(before + 1)
  expect(check).toHaveBeenLastCalledWith(
    expect.objectContaining({ provider: 'claude', profileId: DEFAULT_PROFILE_ID }),
  )
  expect(api.reprovisionProviderHomes).not.toHaveBeenCalled()
  expect(forbidden).not.toHaveBeenCalled()
})

it('one refreshed provider catalogue feeds the drawer, the agent picker and the taken launch aliases', async () => {
  const rows = (current: boolean): ModelList['models'] => [
    {
      id: 'default',
      label: 'Default (recommended)',
      resolvesTo: current ? 'claude-opus-5-5' : 'claude-sonnet-5-5',
      isDefault: true,
      addedBy: 'the-provider',
    },
    {
      id: 'fable',
      label: current ? 'Fable 5.2' : 'Fable',
      resolvesTo: current ? 'claude-fable-5-2' : 'claude-fable-5-1',
      addedBy: 'the-provider',
    },
  ]
  const out = card(rows(false))
  const lists = useModelLists(out.api)
  await lists.read('claude', 'fern')
  const take = vi.fn(async () => null)
  const picker = mount(
    defineComponent({
      setup() {
        provide(CLIENT_PROVIDERS, asClient(out.api))
        return () =>
          h(ModelPicker, {
            providers: ['claude'],
            profileId: 'fern',
            shown: { provider: 'claude', model: 'default', effort: null },
            takeWords: 'Switch from your next message',
            take,
            lists,
            readiness: { claude: true },
          })
      },
    }),
    {},
    { width: 760, height: 900 },
  )
  await settle()
  ;(picker.q('model-picker-face') as HTMLElement).click()
  await settle()
  out.list.models = rows(true)
  // As the window does when a provider's account moves.
  lists.forget(DEFAULT_PROFILE_ID, { retainAnswered: true })
  await lists.reread()
  await settle()
  out.m.q('provider-models-all').click()
  await settle()
  const drawerRows = [
    ...out.m.q('provider-models-sheet').querySelectorAll('[data-cy="provider-model-row"]'),
  ]
  const pickerRows = picker.all('model-picker-row')
  expect(drawerRows).toHaveLength(2)
  expect(pickerRows).toHaveLength(2)
  for (const [index, row] of rows(true).entries()) {
    for (const drawn of [drawerRows[index]!, pickerRows[index]!]) {
      expect(drawn.getAttribute('data-model')).toBe(row.id)
      expect(drawn.textContent).toContain(row.label)
      expect(drawn.textContent).toContain(row.resolvesTo)
    }
  }
  for (const row of rows(true)) {
    if (picker.q('model-picker-face').getAttribute('aria-expanded') !== 'true') {
      ;(picker.q('model-picker-face') as HTMLElement).click()
      await settle()
    }
    const input = picker.host.querySelector<HTMLInputElement>(`input[value="claude:${row.id}"]`)!
    input.checked = true
    input.dispatchEvent(new Event('change', { bubbles: true }))
    await settle()
    ;(picker.q('model-picker-take') as HTMLButtonElement).click()
    await settle()
    expect(take).toHaveBeenLastCalledWith({ provider: 'claude', model: row.id, effort: null })
  }
})
