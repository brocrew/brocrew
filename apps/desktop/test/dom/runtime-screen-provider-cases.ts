import { expect, it, vi } from 'vitest'
import { defineComponent, h, nextTick, provide, ref, isProxy, type Component } from 'vue'
import type {
  AuthState,
  CreatedSession,
  Provider,
  ProviderProgram,
  RefusedLaunch,
  RuntimeBridge,
} from '../../src/shared/runtime-ipc'
import { DEFAULT_PROFILE_ID } from '../../src/shared/runtime-ipc'
import type { ResolvedProviderLaunch } from '../../src/shared/provider-launch'
import type { ClientProviderApi } from '../../src/shared/client-provider-api'
import {
  compatibilityConnectionId,
  PROVIDER_DESCRIPTORS,
  SUPPORTED_PROVIDERS,
  type ProviderConnection,
  type ProviderDescriptor,
} from '@brobot2/shared'
import { CLIENT_PROVIDERS } from '../../src/renderer/src/client-provider/injection'
import { asClient, desktopClient } from '../lib/desktop-client'
import { createSessionStore } from '../../src/renderer/src/lib/session-store'
import { createAgentStore } from '../../src/renderer/src/lib/agent-store'
import { useProfileSignIn } from '../../src/renderer/src/composables/useProfileSignIn'
import { useOverlays } from '../../src/renderer/src/lib/overlay-store'
import { createModelLists as suppliedModelLists } from '../lib/model-lists-fixture'
import { launchFacts, resolveProviderLaunch } from '../lib/provider-launch-fixture'
import { deferred } from '../helpers/test-timing'
import { providerConnectionFixtures, providersBridge } from '../../look/fixtures/providers'
import { kindFixtureOf } from '../../look/fixtures/connection-reads'
import { mount, unmountAll } from './harness'
import {
  sessions,
  agentStore,
  runtime,
  replaceFixtureAgentStore,
  replaceFixtureSessionStore,
  replaceFixtureModelLists,
} from './runtime-screen-fixture'
import { pickOn } from './server-pick-fixture'

/** The desktop client over this window's own api, as the app builds it. */
function windowClient() {
  return desktopClient(
    () => window.api.runtime,
    () => undefined,
    undefined,
    () => window.api.runtime as never,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    () => window.api as never,
    () => window.api.runtime as never,
  )
}

export function registerRootProviderCases(RuntimeScreen: Component) {
  it('opens Providers from the unavailable-provider launcher and sets up Codex after its catalogue answers', async () => {
    const original = window.api
    providersBridge()
    const providerRuntime = window.api.runtime
    let answer!: (value: readonly ProviderDescriptor[]) => void
    const catalogue = new Promise<readonly ProviderDescriptor[]>((resolve) => {
      answer = resolve
    })
    const read = vi.fn(() => catalogue)
    window.api = {
      ...original,
      runtime: {
        ...providerRuntime,
        ...original.runtime,
        providerCatalogue: read,
        modelList: providerRuntime.modelList,
        checkProviderAuth: async () => ({
          state: 'absent',
          why: 'no-login',
          reason: 'No fictional login.',
        }),
      },
    }
    for (const provider of SUPPORTED_PROVIDERS)
      useProfileSignIn(provider, DEFAULT_PROFILE_ID).auth = {
        state: 'absent',
        why: 'no-login',
        reason: 'No fictional login.',
      }
    const api = windowClient()
    const host = defineComponent({
      setup() {
        provide(CLIENT_PROVIDERS, api)
        return () => h(RuntimeScreen)
      },
    })
    try {
      const screen = mount(host, {})
      await expect.poll(() => screen.all('new-provider-setup').length).toBe(1)
      screen.q('new-provider-setup').click()
      await expect.poll(() => read.mock.calls.length).toBe(1)
      await nextTick()
      await new Promise((resolve) => setTimeout(resolve, 0))
      expect(screen.all('provider-inline-setup')).toHaveLength(0)
      answer(PROVIDER_DESCRIPTORS)
      await expect
        .poll(() => screen.all('provider-card').map((card) => card.dataset.provider))
        .toEqual(SUPPORTED_PROVIDERS)
      const codex = '[data-cy="provider-card"][data-provider="codex"]'
      await expect
        .poll(() => screen.host.querySelector(`${codex} [data-cy="connection-add-sign-in"]`))
        .not.toBeNull()
      screen.host
        .querySelector<HTMLButtonElement>(`${codex} [data-cy="connection-add-sign-in"]`)!
        .click()
      await expect.poll(() => screen.all('provider-inline-setup').length).toBe(1)
      // The sheet is drawn in the screen's dialog layer, and names its provider.
      expect(
        screen.q('provider-inline-setup').closest('[role="dialog"]')?.querySelector('small')
          ?.textContent,
      ).toBe('Codex')
      expect(document.querySelector('[data-cy="setup-title"]')?.textContent).toBe('Add connection')
    } finally {
      unmountAll()
      window.api = original
    }
  })

  it('carries actual root reactive programme facts through the desktop adapter and armed wire', async () => {
    const original = window.api
    providersBridge()
    const providerRuntime = window.api.runtime
    const program = ref<ProviderProgram>({
      standing: 'tested',
      from: null,
      path: null,
      version: null,
      tested: null,
      said: 'Fictional observed programme',
      help: null,
      update: null,
      others: [],
      updatedFrom: null,
    })
    const resolve = vi.fn<RuntimeBridge['resolveProviderLaunch']>(async (input) =>
      resolveProviderLaunch(input, null),
    )
    window.api = {
      ...original,
      runtime: {
        ...providerRuntime,
        ...original.runtime,
        modelList: providerRuntime.modelList,
        providerLaunchChoices: providerRuntime.providerLaunchChoices,
        resolveProviderLaunch: resolve,
        providerVersions: async () => ({
          claude: { version: 'fictional', program: program.value },
          codex: { version: null, reason: 'No fictional Codex version observation.' },
          opencode: { version: null, reason: 'No fictional OpenCode version observation.' },
        }),
      },
    }
    const api = windowClient()
    replaceFixtureModelLists(suppliedModelLists(() => api))
    const host = defineComponent({
      setup() {
        provide(CLIENT_PROVIDERS, api)
        return () => h(RuntimeScreen)
      },
    })
    try {
      const screen = mount(host, {})
      await expect
        .poll(() =>
          resolve.mock.calls.some(([input]) =>
            input.providers.some(
              (row) => row.provider === 'claude' && row.program?.standing === 'tested',
            ),
          ),
        )
        .toBe(true)
      const observed = resolve.mock.calls
        .flatMap(([input]) => input.providers)
        .find((row) => row.provider === 'claude' && row.program?.standing === 'tested')
      expect(observed?.program).toEqual({ standing: 'tested' })
      expect(isProxy(program.value)).toBe(true)
      expect(isProxy(observed?.program)).toBe(false)
      expect(observed?.program).not.toBe(program.value)
      await expect.poll(() => screen.all('model-picker-face').length).toBe(1)
      expect(screen.all('launch-choices-unread')).toHaveLength(0)
      const delivered = resolve.mock.calls.length
      await expect(
        window.api.runtime.resolveProviderLaunch({
          askedProvider: null,
          providers: [{ provider: 'claude', ready: true, program: program.value }],
        }),
      ).rejects.toThrow(/would not survive ipcRenderer\.invoke/)
      expect(resolve).toHaveBeenCalledTimes(delivered)
    } finally {
      unmountAll()
      replaceFixtureModelLists(null)
      window.api = original
    }
  })

  it('offers a first server and its models on the start page, left before the server was ready', async () => {
    const original = window.api
    providersBridge()
    const providerRuntime = window.api.runtime
    const listeners = new Set<Parameters<RuntimeBridge['onProvidersChanged']>[0]>()
    const tell = (what: 'connections' | 'models') => {
      for (const listener of [...listeners]) listener({ what, provider: 'claude' })
    }
    const absent = { state: 'absent', why: 'no-login', reason: 'No fictional login.' } as const
    const garden = 'fictional-garden'
    let server: 'none' | 'setting-up' | 'ready' = 'none'
    // As the app: a list read meanwhile waits for the server's answer behind it, and says it moved.
    let waitedFor = false
    // The server's own list asks for its models first, then waits until the server is set up.
    const setUp = deferred<void>()
    window.api = {
      ...original,
      runtime: {
        ...providerRuntime,
        ...original.runtime,
        checkProviderAuth: async () => absent,
        onProvidersChanged: (listener) => {
          listeners.add(listener)
          return () => listeners.delete(listener)
        },
        providerLaunchChoices: async ({ provider, connectionId }) => {
          const named = connectionId === garden
          if (provider === 'claude' && !named && server === 'setting-up') waitedFor = true
          const tooEarly = named && server === 'setting-up'
          if (tooEarly) await setUp.promise
          // By then it is signed in, and still without the models it was asked for too early.
          const signedIn = named && server === 'ready'
          const answers = signedIn && !tooEarly
          const auth: AuthState = signedIn
            ? { state: 'usable', login: 'account', expiresAt: null }
            : absent
          return {
            list: {
              provider,
              notAsked: answers ? null : { ok: false, reason: 'refused', detail: 'Not there.' },
              standIn: null,
              models: answers
                ? [{ id: 'fictional-model', label: 'Fictional model', addedBy: 'the-provider' }]
                : [],
              lastPicked: null,
              startsOn: null,
            },
            auth,
            ready: signedIn,
            defaultModel: null,
            defaultModelToSend: null,
            defaultConnectionId: connectionId ?? compatibilityConnectionId(provider, 'sign-in'),
            connections:
              provider === 'claude' && (named || server === 'ready')
                ? [
                    {
                      id: garden,
                      provider,
                      name: 'Garden box',
                      authMethod: 'sign-in',
                      credentialSource: 'provider-sign-in',
                      sshHost: 'garden',
                      enabled: true,
                      kind: 'claude-server',
                      auth:
                        server === 'ready'
                          ? { state: 'usable', login: 'account', expiresAt: null }
                          : { state: 'unknown', reason: 'Setting up.' },
                    },
                  ]
                : [],
          }
        },
      },
    }
    for (const provider of ['claude', 'codex'] as const)
      useProfileSignIn(provider, DEFAULT_PROFILE_ID).auth = absent
    const api = windowClient()
    const lists = suppliedModelLists(() => api)
    replaceFixtureModelLists(lists)
    const host = defineComponent({
      setup() {
        provide(CLIENT_PROVIDERS, api)
        return () => h(RuntimeScreen)
      },
    })
    try {
      const screen = mount(host, {}, { width: 1200, height: 800 })
      await expect.poll(() => screen.all('new-provider-setup').length).toBe(1)
      // Saved in Settings, which asks the new server for its models before it is set up.
      server = 'setting-up'
      tell('connections')
      const ownList = lists.read('claude', undefined, { connectionId: garden })
      await new Promise((resolve) => setTimeout(resolve, 0))
      server = 'ready'
      if (waitedFor) tell('models')
      await new Promise((resolve) => setTimeout(resolve, 0))
      setUp.resolve()
      await ownList

      await expect.poll(() => screen.all('model-picker-face').length).toBe(1)
      await pickOn(screen, 'claude', garden)
      await expect.poll(() => screen.q('model-picker-face').textContent).toContain('Garden box')
    } finally {
      unmountAll()
      replaceFixtureModelLists(null)
      window.api = original
    }
  })

  async function placedProviderScreen(
    resolve: ClientProviderApi['resolveProviderLaunch'],
    rememberModel = false,
    /** Servers recorded here; the first was used last and says nothing when it is asked. */
    servers: readonly ProviderConnection[] = [],
  ) {
    const hanging = servers[0]
    const original = window.api
    providersBridge()
    const providerRuntime = window.api.runtime
    window.api = {
      ...original,
      runtime: { ...providerRuntime, ...original.runtime, modelList: providerRuntime.modelList },
    }
    sessions.dispose()
    replaceFixtureSessionStore(createSessionStore(window.api.runtime))
    replaceFixtureAgentStore(createAgentStore(window.api.runtime))
    const api: ClientProviderApi = {
      ...windowClient(),
      ...(hanging && {
        providerConnections: async () => [...providerConnectionFixtures(), ...servers],
      }),
      providerLaunchChoices: async (input) => {
        if (
          input.profileId === 'editor' &&
          input.provider === hanging?.provider &&
          (input.connectionId ?? hanging.id) === hanging.id
        )
          return new Promise<never>(() => {})
        const choices = await window.api.runtime.providerLaunchChoices(input)
        const connection =
          servers.find(({ id }) => id === input.connectionId) ??
          providerConnectionFixtures().find(
            ({ provider, authMethod }) => provider === input.provider && authMethod === 'sign-in',
          )!
        const first = choices.list.models[0]
        const lastPicked =
          rememberModel && first !== undefined ? { model: first.id, effort: null } : null
        return {
          ...choices,
          list: { ...choices.list, lastPicked },
          defaultModel: lastPicked,
          defaultModelToSend: lastPicked,
          defaultConnectionId: connection.id,
          connections: [{ ...connection, kind: kindFixtureOf(connection), auth: choices.auth }],
        }
      },
      resolveProviderLaunch: (input) =>
        input.profileId === DEFAULT_PROFILE_ID || input.providers.length > 0
          ? providerRuntime.resolveProviderLaunch(input)
          : resolve(input),
    }
    replaceFixtureModelLists(suppliedModelLists(() => api))
    const host = defineComponent({
      setup() {
        provide(CLIENT_PROVIDERS, asClient(api))
        return () => h(RuntimeScreen)
      },
    })
    const screen = mount(host, {}, { width: 1200, height: 800 })
    await expect.poll(() => agentStore.loaded.value).toBe(true)
    await expect.poll(() => screen.all('model-picker-face').length).toBe(1)
    return screen
  }
  const suppliedPlacedProvider = (provider: 'claude' | 'codex'): ResolvedProviderLaunch => ({
    provider,
    pickerProvider: null,
    readiness: [],
  })

  it('uses supplied core choice for the actual placed sheet and launch despite the saved identity', async () => {
    const resolve = vi.fn<ClientProviderApi['resolveProviderLaunch']>(async () =>
      suppliedPlacedProvider('claude'),
    )
    const screen = await placedProviderScreen(resolve)
    const create = vi.spyOn(sessions, 'create').mockResolvedValue(null)
    useOverlays().open({ kind: 'startAsAgent', profileSlug: 'editor' })
    await expect.poll(() => screen.all('start-as-agent').length).toBe(1)
    const sheet = screen.q('start-as-agent')
    const face = sheet.querySelector<HTMLButtonElement>('[data-cy="model-picker-face"]')!
    await expect.poll(() => face.textContent).toContain('Choose a model')
    expect(agentStore.identities.value?.identities[0]?.provider).toBe('codex')
    expect(resolve).toHaveBeenCalledWith({
      profileId: 'editor',
      askedProvider: null,
      providers: [],
    })
    face.click()
    const model = 'claude-opus-5-5'
    const row = `[data-cy="model-picker-row"][data-model="${model}"] input`
    await expect.poll(() => screen.host.querySelector(row)).not.toBeNull()
    screen.host.querySelector<HTMLInputElement>(row)!.click()
    await nextTick()
    screen.q('model-picker-take').click()
    await expect.poll(() => face.textContent).toContain(model)

    const prompt = sheet.querySelector<HTMLTextAreaElement>('[data-cy="prompt-input"]')!
    prompt.value = 'Read this fictional draft.'
    prompt.dispatchEvent(new Event('input'))
    await nextTick()
    screen.q('start-as-agent').querySelector<HTMLButtonElement>('[data-cy="send-prompt"]')!.click()
    await expect.poll(() => create.mock.calls.length).toBe(1)
    expect(create.mock.calls[0]?.[0]).toMatchObject({
      profileId: 'editor',
      provider: 'claude',
      connectionId: compatibilityConnectionId('claude', 'sign-in'),
      model,
    })
    expect(runtime.send).not.toHaveBeenCalled()
  })

  it('starts as another agent on another connection while the server used last says nothing', async () => {
    const server = (id: string, name: string): ProviderConnection => ({
      id,
      provider: 'codex',
      name,
      authMethod: 'sign-in',
      credentialSource: 'provider-sign-in',
      sshHost: id,
      enabled: true,
    })
    const resolve = vi.fn<ClientProviderApi['resolveProviderLaunch']>(async () => ({
      ...suppliedPlacedProvider('codex'),
      connectionId: 'fir-box',
    }))
    const screen = await placedProviderScreen(resolve, true, [
      server('fir-box', 'Fir box'),
      server('elm-box', 'Elm box'),
    ])
    const create = vi.spyOn(sessions, 'create').mockResolvedValue(null)
    useOverlays().open({ kind: 'startAsAgent', profileSlug: 'editor' })
    await expect.poll(() => screen.all('start-as-agent').length).toBe(1)
    const sheet = screen.q('start-as-agent')
    const part = <T extends HTMLElement>(cy: string) => sheet.querySelector<T>(`[data-cy="${cy}"]`)
    await expect.poll(() => part('model-picker-face')?.textContent).toContain('Fir box · Checking…')
    expect(part('send-blocked')?.textContent).toContain('Fir box · Checking…')
    part('model-picker-face')!.click()
    await expect.poll(() => screen.all('model-picker-choose-codex').length).toBe(1)
    screen.q('model-picker-choose-codex').click()
    const other = '[data-connection="elm-box"] input'
    await expect.poll(() => screen.host.querySelector(other)).not.toBeNull()
    screen.host.querySelector<HTMLInputElement>(other)!.click()
    await expect.poll(() => screen.all('model-picker-row').length).toBeGreaterThan(0)
    await expect.poll(() => screen.q('model-picker-take').hasAttribute('disabled')).toBe(false)
    screen.q('model-picker-take').click()
    await expect.poll(() => part('send-blocked')).toBeNull()
    const prompt = part<HTMLTextAreaElement>('prompt-input')!
    prompt.value = 'Read this fictional draft.'
    prompt.dispatchEvent(new Event('input'))
    await nextTick()
    part('send-prompt')!.click()
    await expect.poll(() => create.mock.calls.length).toBe(1)
    expect(create.mock.calls[0]?.[0]).toMatchObject({
      profileId: 'editor',
      connectionId: 'elm-box',
    })
  })

  it("reads every provider's launch readiness for the profile, so the Team popup never waits on one nobody asked", async () => {
    const resolve = vi.fn<ClientProviderApi['resolveProviderLaunch']>(async () =>
      suppliedPlacedProvider('claude'),
    )
    const screen = await placedProviderScreen(resolve)
    const read = vi.spyOn(window.api.runtime, 'providerLaunchChoices')
    useOverlays().open({ kind: 'startAsAgent', profileSlug: 'editor' })
    await expect.poll(() => screen.all('start-as-agent').length).toBe(1)
    await expect
      .poll(() =>
        [
          ...new Set(
            read.mock.calls
              .filter(([input]) => input.profileId === 'editor')
              .map(([i]) => i.provider),
          ),
        ].sort(),
      )
      .toEqual([...SUPPORTED_PROVIDERS].sort())
  })

  it('uses the same supplied provider for capability disclosure and its placed-conversation door', async () => {
    const resolve = vi.fn<ClientProviderApi['resolveProviderLaunch']>(async () =>
      suppliedPlacedProvider('claude'),
    )
    const screen = await placedProviderScreen(resolve, true)
    useOverlays().open({ kind: 'agentProfile', profileSlug: 'editor', section: 'settings' })
    await expect.poll(() => screen.all('capabilities-sheet').length).toBe(1)
    expect(screen.q('capabilities-provider-note').textContent).toBe(
      'Changes apply to new conversations.',
    )
    screen.q('capabilities-start-conversation').click()
    await expect.poll(() => screen.all('start-as-agent').length).toBe(1)
    await expect.poll(() => screen.q('start-as-agent').textContent).toContain('claude-opus-5-5')
    expect(resolve.mock.calls.map(([input]) => input.profileId)).toEqual(['editor', 'editor'])
  })

  it('disowns older profile, close, same-profile reopen and unmount resolution answers', async () => {
    const answers: ((value: ResolvedProviderLaunch) => void)[] = []
    const resolve = vi.fn<ClientProviderApi['resolveProviderLaunch']>(
      () => new Promise((done) => answers.push(done)),
    )
    const screen = await placedProviderScreen(resolve)
    useOverlays().open({ kind: 'startAsAgent', profileSlug: 'first-draft' })
    await nextTick()
    expect(screen.all('start-as-agent')).toHaveLength(0)
    expect(screen.q('overlay-provider-status').textContent).toContain('Reading launch choices')
    useOverlays().open({ kind: 'startAsAgent', profileSlug: 'editor' })
    await nextTick()
    answers[0]!(suppliedPlacedProvider('codex'))
    await nextTick()
    expect(screen.all('start-as-agent')).toHaveLength(0)
    screen.q('overlay-provider-close').focus()
    answers[1]!(suppliedPlacedProvider('claude'))
    await expect.poll(() => screen.all('start-as-agent').length).toBe(1)
    expect(screen.q('start-as-agent-title').textContent).toContain('Editor')
    expect(document.activeElement).toBe(
      screen.q('start-as-agent').querySelector('[data-cy="close-overlay"]'),
    )
    useOverlays().open({ kind: 'startAsAgent', profileSlug: 'editor' })
    await nextTick()
    useOverlays().close()
    answers[2]!(suppliedPlacedProvider('codex'))
    await nextTick()
    expect(useOverlays().overlay.value).toBeNull()
    expect(screen.all('start-as-agent')).toHaveLength(0)
    useOverlays().open({ kind: 'startAsAgent', profileSlug: 'editor' })
    await nextTick()
    useOverlays().close()
    useOverlays().open({ kind: 'startAsAgent', profileSlug: 'editor' })
    await nextTick()
    answers[3]!(suppliedPlacedProvider('codex'))
    await nextTick()
    expect(screen.all('start-as-agent')).toHaveLength(0)
    answers[4]!(suppliedPlacedProvider('claude'))
    await expect.poll(() => screen.all('start-as-agent').length).toBe(1)
    useOverlays().open({ kind: 'agentProfile', profileSlug: 'editor', section: 'settings' })
    await nextTick()
    unmountAll()
    answers[5]!(suppliedPlacedProvider('codex'))
    await nextTick()
    expect(screen.host.querySelector('[data-cy="capabilities-sheet"]')).toBeNull()
  })

  it('reports a refused resolution and retries without a fallback or losing a refreshed draft', async () => {
    const resolve = vi
      .fn<ClientProviderApi['resolveProviderLaunch']>()
      .mockRejectedValueOnce(new Error('Fictional launch choice unreadable'))
      .mockResolvedValueOnce(suppliedPlacedProvider('claude'))
    const screen = await placedProviderScreen(resolve, true)
    useOverlays().open({ kind: 'startAsAgent', profileSlug: 'editor' })
    await expect.poll(() => screen.all('overlay-provider-retry').length).toBe(1)
    expect(screen.q('overlay-provider-status').textContent).toContain(
      'Fictional launch choice unreadable',
    )
    expect(screen.all('start-as-agent')).toHaveLength(0)
    screen.q('overlay-provider-retry').click()
    await expect.poll(() => screen.all('start-as-agent').length).toBe(1)
    const prompt = screen
      .q('start-as-agent')
      .querySelector<HTMLTextAreaElement>('[data-cy="prompt-input"]')!
    prompt.value = 'Keep this draft during the roster read.'
    prompt.dispatchEvent(new Event('input'))
    let finish!: (value: ResolvedProviderLaunch) => void
    resolve.mockReturnValueOnce(
      new Promise((done) => {
        finish = done
      }),
    )
    runtime.agentIdentities.mockResolvedValueOnce({ ...agentStore.identities.value! })
    await agentStore.load()
    await nextTick()
    expect(screen.q('start-as-agent').querySelector('textarea')).toBe(prompt)
    expect(screen.q('start-as-agent').closest('[inert]')).not.toBeNull()
    finish(suppliedPlacedProvider('codex'))
    await expect.poll(() => screen.q('start-as-agent').textContent).toContain('gpt-5.5')
    expect(prompt.value).toBe('Keep this draft during the roster read.')
    expect(screen.q('start-as-agent').closest('[inert]')).toBeNull()
  })

  async function frontDoorChoiceScreen() {
    const original = window.api
    providersBridge()
    const providerRuntime = window.api.runtime
    window.api = {
      ...original,
      runtime: { ...providerRuntime, ...original.runtime },
    }
    let identity: 'claude' | 'codex' = 'claude'
    const ready = { claude: true, codex: true, opencode: true }
    const resolve = vi.fn<ClientProviderApi['resolveProviderLaunch']>(async (input) =>
      resolveProviderLaunch(input, identity),
    )
    const api: ClientProviderApi = {
      ...windowClient(),
      resolveProviderLaunch: resolve,
      providerLaunchChoices: async ({ provider }) => {
        const connectionId = compatibilityConnectionId(provider, 'sign-in')
        const connection = providerConnectionFixtures().find(({ id }) => id === connectionId)!
        const auth: AuthState = ready[provider]
          ? { state: 'usable', login: 'account', expiresAt: null }
          : { state: 'absent', why: 'no-login', reason: 'The fictional connection is signed out.' }
        return {
          auth,
          ready: ready[provider],
          defaultConnectionId: connectionId,
          connections: [{ ...connection, kind: kindFixtureOf(connection), auth }],
          defaultModel: { model: `${provider}-default`, effort: null },
          defaultModelToSend: null,
          list: {
            provider,
            notAsked: null,
            standIn: null,
            lastPicked: { model: `${provider}-default`, effort: null },
            startsOn: null,
            models: ['default', 'person'].map((name) => ({
              id: `${provider}-${name}`,
              label: `${provider}-${name}`,
              ...(name === 'default' ? { isDefault: true as const } : {}),
              efforts: [],
              addedBy: 'the-provider' as const,
            })),
          },
        }
      },
    }
    const lists = suppliedModelLists(() => api)
    replaceFixtureModelLists(lists)
    const host = defineComponent({
      setup() {
        provide(CLIENT_PROVIDERS, asClient(api))
        return () => h(RuntimeScreen)
      },
    })
    const screen = mount(host, {}, { width: 1200, height: 800 })
    await expect.poll(() => agentStore.loaded.value).toBe(true)
    await expect.poll(() => screen.q('model-picker-face').textContent).toContain('claude-default')
    const prompt = screen.q('prompt-input') as HTMLTextAreaElement
    prompt.value = 'Keep this unsent provider draft.'
    prompt.dispatchEvent(new Event('input'))
    await nextTick()
    return {
      screen,
      resolve,
      prompt,
      async changeIdentity(provider: 'claude' | 'codex') {
        identity = provider
        runtime.agentIdentities.mockResolvedValueOnce({ ...agentStore.identities.value! })
        await agentStore.load()
      },
      async changeReadiness(provider: Provider, value: boolean) {
        ready[provider] = value
        lists.forget(DEFAULT_PROFILE_ID, { provider, retainAnswered: true })
        await lists.reread(provider)
      },
    }
  }

  it('keeps an untouched root choice automatic when the core identity default changes', async () => {
    const { screen, resolve, prompt, changeIdentity } = await frontDoorChoiceScreen()
    expect(resolve.mock.calls.every(([input]) => input.askedProvider === null)).toBe(true)
    await changeIdentity('codex')
    await expect.poll(() => screen.q('model-picker-face').textContent).toContain('codex-default')
    expect(resolve.mock.calls.every(([input]) => input.askedProvider === null)).toBe(true)
    expect(screen.q('prompt-input')).toBe(prompt)
    expect(prompt.value).toBe('Keep this unsent provider draft.')
    const create = vi.spyOn(sessions, 'create').mockResolvedValue(null)
    screen.q('send-prompt').click()
    await expect.poll(() => create.mock.calls.length).toBe(1)
    expect(create.mock.calls[0]?.[0]).toMatchObject({ provider: 'codex' })
  })

  it('keeps an explicit root connection and model while the connection is temporarily unavailable', async () => {
    const { screen, resolve, prompt, changeIdentity, changeReadiness } =
      await frontDoorChoiceScreen()
    screen.q('model-picker-face').click()
    await expect.poll(() => screen.all('model-picker-choose-codex').length).toBe(1)
    screen.q('model-picker-choose-codex').click()
    const connection = () =>
      screen.host.querySelector<HTMLInputElement>(
        '[data-cy="model-picker-connection"][data-connection="codex:sign-in"] input',
      )
    await expect.poll(connection).not.toBeNull()
    connection()!.click()
    await expect.poll(() => connection()?.checked).toBe(true)
    const row = () =>
      screen.host.querySelector<HTMLInputElement>(
        '[data-cy="model-picker-row"][data-model="codex-person"] input',
      )
    await expect.poll(row).not.toBeNull()
    row()!.click()
    const take = screen.q('model-picker-take') as HTMLButtonElement
    await expect.poll(() => take.disabled).toBe(false)
    expect(row()!.checked).toBe(true)
    take.click()
    await expect.poll(() => screen.q('model-picker-face').textContent).toContain('codex-person')
    await changeIdentity('claude')
    await changeReadiness('codex', false)
    const send = screen.q('send-prompt') as HTMLButtonElement
    await expect.poll(() => send.disabled).toBe(true)
    expect(screen.q('model-picker-face').textContent).toContain('codex-person')
    expect(resolve.mock.calls.at(-1)?.[0]).toMatchObject({
      askedProvider: 'codex',
      askedConnectionId: 'codex:sign-in',
    })
    expect(prompt.value).toBe('Keep this unsent provider draft.')
    const create = vi.spyOn(sessions, 'create').mockResolvedValue(null)
    send.click()
    expect(create).not.toHaveBeenCalled()
    await changeReadiness('codex', true)
    await expect.poll(() => send.disabled).toBe(false)
    send.click()
    await expect.poll(() => create.mock.calls.length).toBe(1)
    expect(create.mock.calls[0]?.[0]).toMatchObject({
      provider: 'codex',
      connectionId: 'codex:sign-in',
      model: 'codex-person',
    })
  })

  it.each(['launch', 'sign-in'] as const)(
    'draws the exact launcher refusal and offers sign-in help only for the matching %s word',
    async (word) => {
      const answer = deferred<CreatedSession | RefusedLaunch>()
      const check = vi.fn<RuntimeBridge['checkProviderAuth']>(async () => ({
        state: 'unknown',
        reason: 'The fictional sign-in check could not answer.',
      }))
      const catalogue = vi.fn<RuntimeBridge['modelList']>(async ({ provider }) => ({
        provider,
        notAsked: null,
        standIn: null,
        models: [
          {
            id: 'fictional-model',
            label: 'Fictional model',
            isDefault: true,
            addedBy: 'the-provider',
            efforts: [],
          },
        ],
        lastPicked: { model: 'fictional-model', effort: null },
        startsOn: null,
      }))
      const previousCatalogue = Object.getOwnPropertyDescriptor(runtime, 'modelList')
      const previousChoices = Object.getOwnPropertyDescriptor(runtime, 'providerLaunchChoices')
      const previous = Object.getOwnPropertyDescriptor(runtime, 'checkProviderAuth')
      const previousApi = window.api
      Object.assign(runtime, {
        checkProviderAuth: check,
        modelList: catalogue,
        providerLaunchChoices: async (
          input: Parameters<RuntimeBridge['providerLaunchChoices']>[0],
        ) => ({
          ...launchFacts(await catalogue(input)),
          defaultConnectionId: input.connectionId ?? `${input.provider}:sign-in`,
        }),
      })
      window.api = { ...previousApi, runtime: runtime as unknown as RuntimeBridge }
      runtime.createSession.mockReturnValueOnce(answer.promise)
      runtime.profiles.mockResolvedValueOnce([DEFAULT_PROFILE_ID])
      const screen = mount(RuntimeScreen, {})
      try {
        await expect.poll(() => agentStore.loaded.value).toBe(true)
        await expect.poll(() => screen.all('prompt-input').length).toBe(1)
        const input = screen.q('prompt-input') as HTMLTextAreaElement
        input.value = 'Read the fictional draft.'
        input.dispatchEvent(new Event('input', { bubbles: true }))
        await expect.poll(() => (screen.q('send-prompt') as HTMLButtonElement).disabled).toBe(false)
        screen.q('send-prompt').click()
        await expect.poll(() => runtime.createSession.mock.calls.length).toBe(1)
        await expect.poll(() => screen.all('cancel-launch').length).toBe(1)
        expect(screen.all('command-error')).toHaveLength(0)
        expect(check).not.toHaveBeenCalled()
        const start = runtime.createSession.mock.calls[0]![0]
        expect(start).toMatchObject({
          connectionId: `${start.provider}:sign-in`,
          model: 'fictional-model',
        })
        await expect
          .poll(() => catalogue.mock.calls.some(([input]) => input.provider === start.provider))
          .toBe(true)
        answer.resolve({ refused: { reason: word, said: 'The fictional launch did not open.' } })
        await expect.poll(() => screen.all('cancel-launch').length).toBe(0)
        // Both words can carry a remedy only the host's sentence says (a key to prepare, a model to
        // choose): the sentence stays visible, with no summary over it and nothing behind Details.
        await expect
          .poll(() => screen.q('command-error').textContent)
          .toBe('The fictional launch did not open.')
        expect(screen.q('command-error').nextElementSibling?.tagName).not.toBe('DETAILS')
        expect(screen.all('command-error')).toHaveLength(1)
        expect(sessions.launchRefusal.value).toBe(word)
        if (word === 'sign-in') {
          await expect.poll(() => check.mock.calls.length).toBe(1)
          await expect.poll(() => screen.all('sign-in-panel').length).toBe(1)
          expect(screen.q('sign-in-reason').textContent).toBe("Couldn't check the sign-in.")
          expect(
            screen.q('sign-in-panel').querySelector('[data-cy="error-details-text"]')?.textContent,
          ).toContain('The fictional sign-in check could not answer.')
          expect(screen.q('sign-in-open-providers')).toBeTruthy()
        } else {
          await nextTick()
          expect(check).not.toHaveBeenCalled()
          expect(screen.all('sign-in-panel')).toHaveLength(0)
        }
      } finally {
        screen.unmount()
        if (previous) Object.defineProperty(runtime, 'checkProviderAuth', previous)
        else Reflect.deleteProperty(runtime, 'checkProviderAuth')
        if (previousCatalogue) Object.defineProperty(runtime, 'modelList', previousCatalogue)
        else Reflect.deleteProperty(runtime, 'modelList')
        if (previousChoices)
          Object.defineProperty(runtime, 'providerLaunchChoices', previousChoices)
        else Reflect.deleteProperty(runtime, 'providerLaunchChoices')
        window.api = previousApi
      }
    },
  )
}
