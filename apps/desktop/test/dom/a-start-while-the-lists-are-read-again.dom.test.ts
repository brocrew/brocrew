import { expect, it, vi } from 'vitest'
import { defineComponent, h, provide, ref, unref } from 'vue'
import ModelPicker from '../../src/renderer/src/components/ModelPicker.vue'
import NewConversation from '../../src/renderer/src/components/NewConversation.vue'
import { CLIENT_PROVIDERS } from '../../src/renderer/src/client-provider/injection'
import { useLaunchProvider } from '../../src/renderer/src/composables/useLaunchProvider'
import { createAttachmentBook, NEW_CONVERSATION } from '../../src/renderer/src/lib/drafts'
import { NO_LAUNCH_CHOICES, type LaunchChoices } from '../../src/renderer/src/lib/launch-choices'
import type { ClientApi } from '../../src/shared/client-api'
import type { ResolveProviderLaunchInput } from '../../src/shared/provider-launch'
import { DEFAULT_PROFILE_ID, type LaunchRefusal } from '../../src/shared/runtime-ipc'
import { desktopClient } from '../lib/desktop-client'
import {
  KEY,
  MODEL,
  signedOut,
  SUBSCRIPTION,
  subscriptionBesideAKey,
} from '../lib/launch-choices-over-rows'
import { createModelLists } from '../lib/model-lists-fixture'
import { mount, type Mounted } from './harness'
import { providerLaunchFixture, settleProviderLaunch as settle } from './provider-launch.fixture'

providerLaunchFixture()

/** The window's lists over answers that wait once `hold` was called, until `answer` is. */
function heldAnswers() {
  let gate: Promise<void> | undefined
  let answer: () => void = () => undefined
  const { read, stands } = subscriptionBesideAKey(() => gate)
  const api = {
    ...desktopClient(
      () => window.api.runtime,
      () => undefined,
    ),
    providerConnections: async () => [SUBSCRIPTION, KEY],
    providerLaunchChoices: read,
    resolveProviderLaunch: async ({
      askedConnectionId,
      providers,
    }: ResolveProviderLaunchInput) => ({
      provider: 'claude',
      pickerProvider: 'claude',
      connectionId: askedConnectionId ?? SUBSCRIPTION.id,
      readiness: providers.map(({ provider, ready }) => ({ provider, ready })),
    }),
    checkProviderAuth: async () => stands[SUBSCRIPTION.id],
  } as unknown as ClientApi
  const lists = createModelLists(() => api)
  return {
    api,
    lists,
    stands,
    /** What the window does as a sign-in changes, or anything else its lists show. */
    async moved(what: 'login' | 'models') {
      gate = new Promise((resolve) => (answer = resolve))
      if (what === 'login')
        lists.forget(DEFAULT_PROFILE_ID, {
          retainAnswered: true,
          provider: 'claude',
          changed: 'sign-ins',
        })
      void lists.reread('claude')
      await settle()
    },
    async answer() {
      gate = undefined
      answer()
      await settle()
    },
  }
}

const connections = (view: Mounted) =>
  view.all('model-picker-connection').map((one) => one.innerText.replace(/\s+/g, ' ').trim())
async function choose(view: Mounted, id: string) {
  view.host.querySelector<HTMLInputElement>(`[data-connection="${id}"] input`)!.click()
  await settle()
  view.q('model-picker-take').click()
  await settle()
}

/** The new-conversation page, on the subscription, whose starts end in `refusal` where one is set. */
async function page() {
  const held = heldAnswers()
  const choices = ref<LaunchChoices>({ ...NO_LAUNCH_CHOICES })
  const draft = ref('Fictional words.')
  const launch = ref({ busy: false, error: null as string | null })
  const refusal = ref<string>()
  const handing = createAttachmentBook().handing(NEW_CONVERSATION)
  const start = vi.fn<(...asked: unknown[]) => Promise<void>>(async () => {
    launch.value = { busy: true, error: null }
    draft.value = ''
    await settle()
    launch.value = { busy: false, error: refusal.value ?? null }
  })
  const view = mount(
    defineComponent({
      setup() {
        provide(CLIENT_PROVIDERS, held.api)
        const door = useLaunchProvider(held.lists, choices, ref(null))
        return () =>
          door.provider.value !== null &&
          h(NewConversation, {
            ...launch.value,
            refusedAs: launch.value.error === null ? null : ('sign-in' as LaunchRefusal),
            draft: draft.value,
            'onUpdate:draft': (next: string) => (draft.value = next),
            handing,
            defaultProvider: door.provider.value,
            lastUsedConnection: unref(door.lastUsedConnection),
            providerReadiness: door.readiness.value,
            defaultApprovalMode: 'ask',
            approvalDefaultChosen: true,
            capabilities: null,
            choices: choices.value,
            'onUpdate:choices': (next: LaunchChoices) => (choices.value = next),
            lists: held.lists,
            onStart: start,
          })
      },
    }),
    {},
    { width: 1000, height: 900 },
  )
  await settle()
  await settle()
  return {
    ...held,
    view,
    start,
    draft,
    refusal,
    face: () => view.q('model-picker-face').innerText.trim(),
    blocked: () => view.all('send-blocked').map((one) => one.innerText.trim()),
    async press() {
      view.q('send-prompt').click()
      await settle()
    },
  }
}

it('starts on what is known while the lists are read again and no sign-in has changed', async () => {
  const { moved, face, blocked, press, start } = await page()
  const before = face()
  expect(before).toContain(MODEL)
  await moved('models')
  expect(face()).toBe(before)
  expect(blocked()).toEqual([])
  await press()
  expect(start).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({ connectionId: SUBSCRIPTION.id, model: MODEL }),
    'Fictional words.',
    [],
  )
})

it('keeps the model and the words after a switch, and starts on the key meanwhile', async () => {
  const { lists, moved, view, face, blocked, press, start, draft, answer } = await page()
  // The key was looked at before in this window, so its models are known.
  await lists.read('claude', undefined, { connectionId: KEY.id })
  const before = face()
  await moved('login')
  expect(face()).toBe(before)
  expect(blocked()).toEqual(['Claude · Checking…'])
  await press()
  expect(start).not.toHaveBeenCalled()
  expect(draft.value).toBe('Fictional words.')

  view.q('model-picker-face').click()
  await settle()
  expect(connections(view)).toEqual(['Subscription Checking…', 'Team key Ready'])
  await choose(view, KEY.id)
  expect(blocked()).toEqual([])
  await press()
  expect(start).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({ connectionId: KEY.id, model: MODEL }),
    'Fictional words.',
    [],
  )
  await answer()
})

it('gives the words back and says why when a start finds the connection no longer ready', async () => {
  const { moved, view, press, start, draft, refusal, stands } = await page()
  stands[SUBSCRIPTION.id] = signedOut
  refusal.value = signedOut.reason
  await moved('models')
  await press()
  await settle()
  expect(start).toHaveBeenCalledOnce()
  expect(draft.value).toBe('Fictional words.')
  expect(view.host.innerText).toContain(refusal.value)
})

it.each([
  { what: 'models', says: 'Ready' },
  { what: 'login', says: 'Checking…' },
] as const)(
  "keeps a running conversation's picker filled while its list is read again ($what moved)",
  async ({ what, says }) => {
    const { api, lists, moved, answer } = heldAnswers()
    for (const { id } of [SUBSCRIPTION, KEY])
      await lists.read('claude', undefined, { connectionId: id })
    const take = vi.fn(async () => null)
    const view = mount(
      defineComponent({
        setup() {
          provide(CLIENT_PROVIDERS, api)
          return () =>
            h(ModelPicker, {
              providers: ['claude'],
              chooseConnection: true,
              recordedConnection: true,
              connectionId: SUBSCRIPTION.id,
              shown: {
                provider: 'claude',
                connectionId: SUBSCRIPTION.id,
                model: MODEL,
                effort: null,
              },
              takeWords: 'Use this model',
              take,
              lists,
            })
        },
      }),
      {},
    )
    await settle()
    view.q('model-picker-face').click()
    await settle()
    await moved(what)
    expect(connections(view)).toEqual([`Subscription ${says}`, 'Team key Ready'])
    expect(view.all('model-picker-row')).toHaveLength(2)
    await choose(view, KEY.id)
    expect(take).toHaveBeenCalledOnce()
    await answer()
  },
)

it.each(['login', 'models'] as const)(
  "keeps the model's name while a picker opened then asks again about a sign-in nobody could check ('%s' moved)",
  async (what) => {
    const { view, stands, moved, answer, face, press, start } = await page()
    stands[SUBSCRIPTION.id] = { state: 'unknown', reason: 'Fictional check that timed out.' }
    await moved('models')
    await answer()
    const known = face()
    expect(known).toContain(MODEL)
    await moved(what)
    view.q('model-picker-face').click()
    await settle()
    expect(face()).toBe(known)
    view.q('model-picker-cancel').click()
    await settle()
    if (what === 'models') {
      await press()
      expect(start).toHaveBeenCalledTimes(1)
    }
    await answer()
    expect(face()).toBe(known)
  },
)
