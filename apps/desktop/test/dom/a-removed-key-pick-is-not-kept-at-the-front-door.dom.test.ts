import { expect, it, vi } from 'vitest'
import { computed, defineComponent, h, nextTick, provide, ref } from 'vue'
import type { Provider, ProviderConnection } from '@brobot2/shared'
import type { ClientProviderApi } from '../../src/shared/client-provider-api'
import type { ProviderLaunchChoices } from '../../src/shared/provider-launch'
import { DEFAULT_PROFILE_ID } from '../../src/shared/runtime-ipc'
import { CLIENT_PROVIDERS } from '../../src/renderer/src/client-provider/injection'
import { createDesktopProviderApi } from '../../src/renderer/src/client-provider/desktop'
import { createModelLists } from '../lib/model-lists-fixture'
import { createAttachmentBook, draftKey } from '../../src/renderer/src/lib/drafts'
import { NO_LAUNCH_CHOICES, type LaunchChoices } from '../../src/renderer/src/lib/launch-choices'
import NewConversation from '../../src/renderer/src/components/NewConversation.vue'
import { mount } from './harness'
import {
  offered,
  providerLaunchFixture,
  settleProviderLaunch as settle,
} from './provider-launch.fixture'

providerLaunchFixture()

const saved = (provider: Provider, id: string, authMethod: 'api-key' | 'sign-in') =>
  ({
    id,
    provider,
    name: id,
    authMethod,
    credentialSource: authMethod === 'api-key' ? 'provider-api-key' : 'provider-sign-in',
    baseUrl: null,
    enabled: true,
    contractVersion: 1,
  }) as ProviderConnection

/** As the app answers once the first key is removed and a second one is saved. */
function answer(provider: Provider, connectionId?: string): ProviderLaunchChoices {
  const first = `${provider}:api-key`
  const spare = saved(provider, `${provider}:fictional-spare`, 'api-key')
  const absent = connectionId === first
  const pair = { model: `fictional-${provider}-model`, effort: 'fictional-low' }
  return {
    list: {
      provider,
      models: [],
      notAsked: null,
      standIn: null,
      lastPicked: null,
      startsOn: { ...pair, from: 'the-providers-default' },
    },
    auth: absent
      ? { state: 'absent', reason: 'Save an API key.' }
      : { state: 'usable', login: 'api-key', expiresAt: null },
    ready: !absent,
    // The connection asked about is always offered, with or without its key.
    connections: [
      ...(absent
        ? [
            {
              ...saved(provider, first, 'api-key'),
              kind: `${provider}-api-key`,
              auth: { state: 'absent' as const, reason: 'x' },
            },
          ]
        : []),
      ...offered([spare]),
    ],
    defaultConnectionId: connectionId ?? spare.id,
    defaultModel: pair,
    defaultModelToSend: null,
  }
}

async function frontDoor(
  provider: Provider,
  held: string,
  saved: 'read' | 'failed' | 'pending' = 'read',
) {
  const runtime = window.api.runtime
  const api: ClientProviderApi = {
    ...createDesktopProviderApi(
      () => runtime,
      () => undefined,
    ),
    providerLaunchChoices: async (input) => {
      if (input.connectionId === undefined && saved === 'failed')
        throw new Error('The fictional connections could not be read')
      if (input.connectionId === undefined && saved === 'pending') return new Promise(() => {})
      return answer(provider, input.connectionId)
    },
  }
  const lists = createModelLists(() => api)
  void lists.read(provider)
  await settle()
  const choices = ref<LaunchChoices>({
    ...NO_LAUNCH_CHOICES,
    provider,
    connectionId: held,
    model: `fictional-${provider}-model`,
  })
  const started = vi.fn()
  mount(
    defineComponent({
      setup() {
        provide(CLIENT_PROVIDERS, api)
        return () =>
          h(NewConversation, {
            choices: choices.value,
            'onUpdate:choices': (next: LaunchChoices) => (choices.value = next),
            defaultProvider: provider,
            providerReadiness: { [provider]: true },
            defaultApprovalMode: 'ask',
            approvalDefaultChosen: true,
            draft: 'Keep these fictional words.',
            busy: false,
            error: null,
            handing: createAttachmentBook().handing(draftKey('fictional-removed-key-door')),
            capabilities: null,
            lists,
            onStart: started,
          })
      },
    }),
    {},
    { width: 1000, height: 900 },
  )
  await settle()
  return { choices }
}

it.each(['claude', 'codex'] as const)(
  '%s: a held pick of a key that is gone is dropped, so the start falls to the saved one',
  async (provider) => {
    const door = await frontDoor(provider, `${provider}:api-key`)
    expect(door.choices.value).toMatchObject({ provider, model: '', reasoningEffort: '' })
    expect(door.choices.value.connectionId).toBeUndefined()
  },
)

it.each(['claude', 'codex'] as const)(
  '%s: a held pick that is still offered, or of the subscription, is kept',
  async (provider) => {
    for (const held of [`${provider}:fictional-spare`, `${provider}:sign-in`]) {
      const door = await frontDoor(provider, held)
      expect(door.choices.value.connectionId).toBe(held)
    }
  },
)

it.each(['failed', 'pending'] as const)(
  'while the read of the saved connections is %s, the pick is kept',
  async (saved) => {
    const door = await frontDoor('codex', 'codex:api-key', saved)
    expect(door.choices.value.connectionId).toBe('codex:api-key')
  },
)

const first = (provider: Provider) => `${provider}:api-key`
const spareOf = (provider: Provider) => `${provider}:fictional-spare`

/** As the app answers when the agent's default is the first key, since removed, and a spare is saved. */
function defaultGone(provider: Provider, connectionId?: string): ProviderLaunchChoices {
  const gone = connectionId !== spareOf(provider)
  const pair = { model: `fictional-${provider}-model`, effort: 'fictional-low' }
  return {
    list: {
      provider,
      models: gone
        ? []
        : [
            {
              id: pair.model,
              label: pair.model,
              addedBy: 'the-provider',
              isDefault: true,
              efforts: [{ id: pair.effort, label: 'low' }],
              defaultEffort: pair.effort,
            },
          ],
      // A list that could not be asked is asked again whenever the picker opens.
      notAsked: gone ? ({ ok: false, reason: 'No connection to ask.' } as never) : null,
      standIn: null,
      lastPicked: null,
      startsOn: gone ? null : { ...pair, from: 'the-providers-default' },
    },
    auth: gone
      ? { state: 'absent', reason: 'This connection was removed. Pick another.' }
      : { state: 'usable', login: 'api-key', expiresAt: null },
    ready: !gone,
    connections: [
      {
        ...saved(provider, first(provider), 'api-key'),
        kind: `${provider}-api-key`,
        auth: { state: 'absent' as const, reason: 'Removed.' },
      },
      ...offered([saved(provider, spareOf(provider), 'api-key')]),
    ],
    defaultConnectionId: connectionId ?? first(provider),
    defaultModel: gone ? null : pair,
    defaultModelToSend: null,
  }
}

/** A launcher on an agent whose default is gone, with no provider ready. */
async function aDoorWithItsDefaultGone(
  provider: Provider,
  team?: { profileId: string; name: string },
) {
  const runtime = window.api.runtime
  const reading = { fails: false }
  const api: ClientProviderApi = {
    ...createDesktopProviderApi(
      () => runtime,
      () => undefined,
    ),
    // Answered a turn of the event loop later, so the reading in between is drawn.
    providerLaunchChoices: async (input) => {
      await new Promise((resolve) => setTimeout(resolve, 0))
      if (reading.fails) throw new Error('The fictional connections could not be read')
      return defaultGone(input.provider, input.connectionId)
    },
  }
  const lists = createModelLists(() => api)
  void lists.read(provider, team?.profileId)
  await settle()
  const choices = ref<LaunchChoices>({ ...NO_LAUNCH_CHOICES, provider })
  const started = vi.fn()
  const m = mount(
    defineComponent({
      setup() {
        provide(CLIENT_PROVIDERS, api)
        return () =>
          h(NewConversation, {
            choices: choices.value,
            'onUpdate:choices': (next: LaunchChoices) => (choices.value = next),
            defaultProvider: provider,
            providerReadiness: { claude: false, codex: false },
            defaultApprovalMode: 'ask',
            approvalDefaultChosen: true,
            draft: 'Keep these fictional words.',
            busy: false,
            error: null,
            handing: createAttachmentBook().handing(draftKey('fictional-removed-default')),
            capabilities: null,
            lists,
            onStart: started,
            ...(team === undefined ? {} : { team }),
          })
      },
    }),
    {},
    { width: 1000, height: 900 },
  )
  await settle()
  return { m, lists, reading, choices, started, face: m.q('model-picker-face') }
}

it.each([
  ['claude', 'New conversation'],
  ['codex', 'New conversation'],
  ['claude', 'the Team popup'],
  ['codex', 'the Team popup'],
] as const)(
  '%s, %s: with the default removed, the picker opens, takes the spare key and starts',
  async (provider, door) => {
    const team =
      door === 'the Team popup' ? { profileId: 'fictional-fern', name: 'Fern' } : undefined
    const f = await aDoorWithItsDefaultGone(provider, team)
    const { m, face } = f

    face.click()
    await settle()
    await settle()
    expect(m.q('model-picker-face')).toBe(face)
    expect(face.getAttribute('aria-expanded')).toBe('true')

    const spare = m
      .all('model-picker-connection')
      .find((one) => one.dataset.connection === spareOf(provider))
    spare!.querySelector<HTMLInputElement>('input')!.click()
    await settle()
    await settle()
    m.all('model-picker-row')[0]!.querySelector<HTMLInputElement>('input')!.click()
    await settle()
    m.q('model-picker-take').click()
    await settle()
    await settle()
    expect(f.choices.value).toMatchObject({ connectionId: spareOf(provider) })

    m.q('send-prompt').click()
    await settle()
    expect(f.started.mock.calls[0]?.[0]).toMatchObject({ connectionId: spareOf(provider) })
  },
)

it('a reading that fails as the picker opens leaves the composer where it is', async () => {
  const f = await aDoorWithItsDefaultGone('codex')

  f.reading.fails = true
  f.face.click()
  await settle()
  await settle()

  expect(f.m.q('model-picker-face')).toBe(f.face)
  expect(f.face.getAttribute('aria-expanded')).toBe('true')
})

it('a key notice, whose read then fails, leaves the composer where it is', async () => {
  const f = await aDoorWithItsDefaultGone('codex')

  f.reading.fails = true
  // What a "key" or "login" notice does: every held reading of the provider is retired.
  f.lists.forget(DEFAULT_PROFILE_ID, { retainAnswered: true, provider: 'codex' })
  await nextTick()
  expect(f.m.q('model-picker-face')).toBe(f.face)
  await f.lists.reread('codex')
  await settle()

  expect(f.m.q('model-picker-face')).toBe(f.face)
})

it.each(['pending', 'settled', 'no spare', 'ready'] as const)(
  'the Team picker can start on a spare when Codex is %s',
  async (timing) => {
    const runtime = window.api.runtime
    let finishCodex!: () => void
    const codexRead = new Promise<void>((resolve) => (finishCodex = resolve))
    const api: ClientProviderApi = {
      ...createDesktopProviderApi(
        () => runtime,
        () => undefined,
      ),
      providerLaunchChoices: async (input) => {
        if (input.provider === 'codex') {
          await codexRead
        }
        const answer = defaultGone(input.provider, input.connectionId)
        if (input.provider === 'claude') return { ...answer, connections: [] }
        if (timing === 'no spare') return { ...answer, connections: [] }
        if (timing === 'ready') {
          const ready = defaultGone('codex', spareOf('codex'))
          return { ...ready, connections: offered([saved('codex', spareOf('codex'), 'api-key')]) }
        }
        return answer
      },
    }
    const lists = createModelLists(() => api)
    const readiness = computed(() => {
      const check = lists.readiness('codex', 'fictional-fern')
      return { claude: false, codex: check.state === 'pending' ? null : check.ready }
    })
    if (timing === 'settled' || timing === 'ready') {
      finishCodex()
      await lists.read('codex', 'fictional-fern')
    }
    const choices = ref<LaunchChoices>({ ...NO_LAUNCH_CHOICES })
    const started = vi.fn()
    const m = mount(
      defineComponent({
        setup() {
          provide(CLIENT_PROVIDERS, api)
          return () =>
            h(NewConversation, {
              team: { profileId: 'fictional-fern', name: 'Fern' },
              choices: choices.value,
              'onUpdate:choices': (next: LaunchChoices) => (choices.value = next),
              defaultProvider: choices.value.provider ?? 'claude',
              providerReadiness: readiness.value,
              defaultApprovalMode: 'ask',
              draft: 'Keep these fictional words.',
              busy: false,
              error: null,
              handing: createAttachmentBook().handing(draftKey('fictional-team-spare')),
              capabilities: null,
              lists,
              onStart: started,
            })
        },
      }),
      {},
      { width: 1000, height: 900 },
    )
    await settle()
    m.q('model-picker-face').click()
    await nextTick()
    m.q('model-picker-choose-codex').click()
    if (timing === 'pending' || timing === 'no spare') finishCodex()
    await settle()
    if (timing === 'no spare') {
      expect(m.all('model-picker-face')).toHaveLength(0)
      expect(m.all('new-provider-setup')).toHaveLength(1)
      return
    }
    expect(m.q('model-picker-face').getAttribute('aria-expanded')).toBe('true')
    m.all('model-picker-connection')
      .find((row) => row.dataset.connection === spareOf('codex'))!
      .querySelector<HTMLInputElement>('input')!
      .click()
    await settle()
    m.all('model-picker-row')[0]!.querySelector<HTMLInputElement>('input')!.click()
    await settle()
    m.q('model-picker-take').click()
    await settle()
    m.q('send-prompt').click()
    await settle()
    expect(started.mock.calls[0]?.[0]).toMatchObject({
      provider: 'codex',
      connectionId: spareOf('codex'),
    })
  },
)
