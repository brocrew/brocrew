import { afterEach, beforeEach } from 'vitest'
import type { ProviderConnection } from '@brobot2/shared'
import type { OfferedConnection, ProviderLaunchChoices } from '../../src/shared/provider-launch'
import { kindFixtureOf } from '../../look/fixtures/connection-reads'
import { computed, defineComponent, h, nextTick, provide, ref, type Ref } from 'vue'
import { compatibilityConnectionId, providerRecord, type Provider } from '@brobot2/shared'
import type { RunningConversation } from '../../src/renderer/src/composables/useWhoCalledWhom'
import { providerConnectionFixtures, providersBridge } from '../../look/fixtures/providers'
import { mount, unmountAll, type Mounted } from './harness'
import { CLIENT_PROVIDERS } from '../../src/renderer/src/client-provider/injection'
import { NO_LAUNCH_CHOICES, type LaunchChoices } from '../../src/renderer/src/lib/launch-choices'
import NewConversation from '../../src/renderer/src/components/NewConversation.vue'
import { createModelLists, launchFacts } from '../lib/provider-launch-fixture'
import { createModelLists as spelledModelLists } from '../lib/model-lists-fixture'
import { desktopClient } from '../lib/desktop-client'
import { createAttachmentBook, draftKey } from '../../src/renderer/src/lib/drafts'
import type { ClientProviderApi } from '../../src/shared/client-provider-api'
import type { ClientApi } from '../../src/shared/client-api'
import { desktopProviderApi } from '../../src/renderer/src/client-provider/window'
import { useModelLists } from '../../src/renderer/src/composables/useModelLists'
import type { ProviderUsageReading } from '../../src/shared/runtime-ipc'
import { providePlaceNavigator } from '../../src/renderer/src/composables/usePlaceNavigator'

/** Rows as the launch read offers them: set up and usable. */
export function offered(rows: readonly ProviderConnection[]): OfferedConnection[] {
  return rows.map((row) => ({
    ...row,
    kind: kindFixtureOf(row),
    auth: {
      state: 'usable',
      login: row.authMethod === 'api-key' ? 'api-key' : 'account',
      expiresAt: null,
    },
  }))
}

export function providerLaunchFixture(): void {
  beforeEach(() => providersBridge())
  afterEach(() => {
    unmountAll()
    Reflect.deleteProperty(window, 'api')
  })
}

export async function settleProviderLaunch(): Promise<void> {
  for (let i = 0; i < 5; i++) {
    await nextTick()
    await new Promise((resolve) => setTimeout(resolve, 0))
  }
}

export function providerCardReadingProps(readings: readonly ProviderUsageReading[] | null) {
  return {
    readings,
    resources: null,
    resourcesPaused: false,
    resourcesError: null,
    loginMoved: 0,
    lists: createModelLists(() => ({
      modelList: window.api.runtime.modelList,
      addHandAddedModel: window.api.runtime.addHandAddedModel,
      deleteHandAddedModel: window.api.runtime.deleteHandAddedModel,
    })),
  }
}

export function provideIdlePlaceNavigator(): void {
  providePlaceNavigator({
    backTo: computed(() => null),
    openPlugins: () => {},
    forwardTo: computed(() => null),
    back: () => {},
    forward: () => {},
  })
}

/** Fictional sign-in connections with one running agent on each. */
export function runningSignInFixtures(): RunningConversation[] {
  return providerConnectionFixtures()
    .filter((row) => row.authMethod === 'sign-in')
    .map((row) => ({
      sessionId: `fictional-${row.id}`,
      provider: row.provider,
      connectionId: row.id,
      state: { is: 'idle' as const },
    }))
}

/** A launch read that names these rows as the set-up connections, each usable. */
export function launchReadNaming(
  rows: readonly ProviderConnection[],
): ClientProviderApi['providerLaunchChoices'] {
  return async ({ provider }) => ({
    ...launchFacts(
      { provider, notAsked: null, standIn: null, models: [], lastPicked: null, startsOn: null },
      { state: 'usable', login: 'account', expiresAt: null },
    ),
    connections: offered(rows.filter((row) => row.provider === provider)),
  })
}

/**
 * The read the screen makes as it arrives, into the holder the title bar takes its set-up
 * connections from. The title bar reads nothing of its own.
 */
export async function readSetUpConnections(
  api: ClientProviderApi = desktopProviderApi,
): Promise<void> {
  const lists = useModelLists(api)
  await lists.read('claude')
  await lists.read('codex')
}

/** Fictional sign-in connections: what is set up where no key is saved. */
export function signInConnections(): ProviderConnection[] {
  return providerConnectionFixtures().filter((row) => row.authMethod === 'sign-in')
}

/** These fictional readings belong to the fixture's compatibility sign-ins. */
export function attributedUsageFixtures(
  /** A provider left out has no readings. */
  readings: Readonly<Partial<Record<Provider, readonly ProviderUsageReading[]>>>,
): Record<Provider, ProviderUsageReading[]> {
  return providerRecord((provider) =>
    (readings[provider] ?? []).map((reading) => ({
      ...reading,
      connectionId: compatibilityConnectionId(provider, 'sign-in'),
    })),
  )
}

/** The new-conversation page over a provider api, with the props a test names on top of the choices. */
function mountNewConversation(
  api: ClientApi,
  choices: Ref<LaunchChoices>,
  props: Record<string, unknown>,
  size: { width: number; height: number },
): Mounted {
  return mount(
    defineComponent({
      setup() {
        provide(CLIENT_PROVIDERS, api)
        return () =>
          h(NewConversation, {
            choices: choices.value,
            'onUpdate:choices': (next: LaunchChoices) => (choices.value = next),
            ...props,
          } as never)
      },
    }),
    {},
    size,
  )
}

/** A ready route for tests about sending or approval, with a last pick unless told otherwise. */
export function listsWithLastPick(provider: Provider, profileId?: string, picked = true) {
  const lists = spelledModelLists(() => ({
    ...window.api.runtime,
    async providerLaunchChoices({ provider, connectionId }) {
      const lastPicked = picked ? { model: 'fictional-saved-model', effort: null } : null
      return {
        ...launchFacts({
          provider,
          notAsked: null,
          standIn: null,
          models: [],
          startsOn: null,
          lastPicked,
        }),
        defaultConnectionId: connectionId ?? compatibilityConnectionId(provider, 'sign-in'),
      }
    },
  }))
  void lists.read(provider, profileId)
  return lists
}

/** Types into one of the page's fields, as a person does. */
export async function typeInto(m: Mounted, cy: string, value: string): Promise<void> {
  const field = m.q(cy) as HTMLInputElement
  field.value = value
  field.dispatchEvent(new Event('input'))
  await nextTick()
}

export const SUBSCRIPTION = 'codex:sign-in'
export const SERVER = 'codex:fictional-server'

const codexRow = (id: string, host?: string): ProviderConnection => ({
  id,
  provider: 'codex',
  name: id,
  authMethod: 'sign-in',
  credentialSource: 'provider-sign-in',
  ...(host === undefined ? {} : { sshHost: host }),
  enabled: true,
})

/** What the app answers: the subscription and one server, both offered. */
function subscriptionAndServer(): ProviderLaunchChoices {
  const pair = { model: 'fictional-model', effort: 'fictional-low' }
  return {
    list: {
      provider: 'codex',
      models: [],
      notAsked: null,
      standIn: null,
      lastPicked: null,
      startsOn: { ...pair, from: 'the-providers-default' },
    },
    auth: { state: 'usable', login: 'account', expiresAt: null },
    ready: true,
    connections: offered([codexRow(SUBSCRIPTION), codexRow(SERVER, 'build-box')]),
    defaultConnectionId: SUBSCRIPTION,
    defaultModel: pair,
    defaultModelToSend: null,
  }
}

/**
 * The new-conversation page on the subscription or the server, over the window's runtime, with
 * the props a test names on top. A test's getters stay getters, so props it moves are tracked.
 */
export async function mountServerFrontDoor(held: string, props: Record<string, unknown>) {
  const runtime = window.api.runtime
  const api: ClientApi = {
    ...desktopClient(
      () => runtime,
      () => undefined,
    ),
    providerLaunchChoices: async () => subscriptionAndServer(),
  }
  const lists = spelledModelLists(() => api)
  void lists.read('codex')
  await settleProviderLaunch()
  const choices = ref<LaunchChoices>({
    ...NO_LAUNCH_CHOICES,
    provider: 'codex',
    connectionId: held,
    model: 'fictional-model',
  })
  const shown = Object.defineProperties(
    {
      defaultProvider: 'codex',
      providerReadiness: { codex: true },
      defaultApprovalMode: 'ask',
      approvalDefaultChosen: true,
      handing: createAttachmentBook().handing(draftKey('fictional-server-door')),
      lists,
    },
    Object.getOwnPropertyDescriptors(props),
  )
  const m = mountNewConversation(api, choices, shown, { width: 1000, height: 900 })
  await settleProviderLaunch()
  return { m, choices }
}
