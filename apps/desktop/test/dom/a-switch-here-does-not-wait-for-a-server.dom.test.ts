import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { defineComponent, h, ref } from 'vue'
import { CLIENT_PROVIDERS } from '../../src/renderer/src/client-provider/injection'
import { useFrontDoorResolve } from '../../src/renderer/src/composables/useFrontDoorResolve'
import type { ClientApi } from '../../src/shared/client-api'
import { DEFAULT_PROFILE_ID } from '../../src/shared/runtime-ipc'
import { desktopClient } from '../lib/desktop-client'
import {
  away,
  KEY,
  SERVER,
  SUBSCRIPTION,
  subscriptionBesideAKey,
  usable,
} from '../lib/launch-choices-over-rows'
import { mount } from './harness'
import { providerLaunchFixture } from './provider-launch.fixture'

const THE_CHECK_MS = 1_000
const THE_SERVER_FAILS_AFTER_MS = 10_000

providerLaunchFixture()
beforeEach(() => {
  vi.useFakeTimers()
})
afterEach(() => {
  vi.useRealTimers()
})

/** The screen's own lists, read once on every connection before the server went away. */
async function lists() {
  let slow = false
  const { read, stands } = subscriptionBesideAKey(
    (id) =>
      !slow || id === KEY.id
        ? undefined
        : new Promise((resolve) =>
            setTimeout(resolve, id === SERVER.id ? THE_SERVER_FAILS_AFTER_MS : THE_CHECK_MS),
          ),
    [SUBSCRIPTION, KEY, SERVER],
  )
  const asked = vi.fn(read)
  const api = {
    ...desktopClient(
      () => window.api.runtime,
      () => undefined,
    ),
    providerLaunchChoices: asked,
    checkProviderAuth: async () => usable,
  } as unknown as ClientApi
  let door!: ReturnType<typeof useFrontDoorResolve>
  const Screen = defineComponent({
    setup() {
      door = useFrontDoorResolve({
        runtime: () => ({ profiles: async () => [], providerVersions: async () => ({}) }),
        screen: { place: ref('new'), active: ref(null), activeId: ref(null) },
        store: {},
        agentStore: { identities: ref(null) },
        areActionableReadsClosed: () => false,
      } as never)
      return () => null
    },
  })
  mount(
    defineComponent({
      provide: { [CLIENT_PROVIDERS as symbol]: api },
      setup: () => () => h(Screen),
    }),
    {},
  )
  for (const { id } of [SUBSCRIPTION, KEY, SERVER])
    await door.modelLists.read('claude', undefined, { connectionId: id })
  slow = true
  stands[SERVER.id] = away
  asked.mockClear()
  return {
    changed: (only?: 'sign-ins') => door.authChangedFor(DEFAULT_PROFILE_ID, 'claude', only),
    askedOfTheServer: () =>
      asked.mock.calls.filter(([{ connectionId }]) => connectionId === SERVER.id).length,
    says: () =>
      [SUBSCRIPTION, KEY, SERVER].map(({ id }) => {
        const now = door.modelLists.readiness('claude', undefined, id)
        return now.state === 'pending' ? 'checking' : now.ready
      }),
  }
}

it('asks no server after a switch on this computer', async () => {
  const { changed, askedOfTheServer, says } = await lists()
  changed('sign-ins')
  await vi.advanceTimersByTimeAsync(THE_CHECK_MS - 1)
  expect(says()).toEqual(['checking', true, true])
  await vi.advanceTimersByTimeAsync(2)
  expect(says()).toEqual([true, true, true])
  expect(askedOfTheServer()).toBe(0)
})

it('is ready here again after a second change, while a server still takes 10 s to fail', async () => {
  const { changed, askedOfTheServer, says } = await lists()
  changed()
  await vi.advanceTimersByTimeAsync(THE_CHECK_MS + 1)
  expect(says()).toEqual([true, true, 'checking'])
  expect(askedOfTheServer()).toBe(1)
  changed('sign-ins')
  await vi.advanceTimersByTimeAsync(THE_CHECK_MS + 1)
  expect(says()).toEqual([true, true, 'checking'])
  await vi.advanceTimersByTimeAsync(THE_SERVER_FAILS_AFTER_MS)
  expect(says()).toEqual([true, true, null])
})
