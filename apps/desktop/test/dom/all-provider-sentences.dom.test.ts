import { afterEach, expect, it, vi } from 'vitest'
import { defineComponent, h, nextTick, provide, type Component } from 'vue'
import { PROVIDER_DESCRIPTORS, type ProviderDescriptor } from '@brobot2/shared'
import type { ClientApi } from '../../src/shared/client-api'
import type { StorageBridge } from '../../src/shared/storage'
import { CLIENT_PROVIDERS } from '../../src/renderer/src/client-provider/injection'
import { createDesktopProviderApi } from '../../src/renderer/src/client-provider/desktop'
import SideRail from '../../src/renderer/src/components/SideRail.vue'
import StorageSection from '../../src/renderer/src/components/StorageSection.vue'
import { deferred, settleTicks } from '../helpers/test-timing'
import { mount, unmountAll } from './harness'
import { emptyStorageOperations } from './storage-bridge-parts'

afterEach(() => {
  unmountAll()
  vi.unstubAllGlobals()
})

it('the rail, palette and Storage replace pending words with their selected client’s names', async () => {
  const answer = deferred<readonly ProviderDescriptor[]>()
  const rawCatalogue = vi.fn(async () => PROVIDER_DESCRIPTORS)
  vi.stubGlobal('api', { runtime: { providerCatalogue: rawCatalogue } })
  const providerCatalogue = vi.fn(() => answer.promise)
  const client: ClientApi = {
    ...createDesktopProviderApi(
      (): never => {
        throw new Error('Unexpected raw provider operation')
      },
      () => undefined,
    ),
    providerCatalogue,
    storage: {
      freeSpace: async () => 0,
      measure: async () => ({
        totalBytes: 1,
        freeBytes: 0,
        measuredAt: 1,
        partial: false,
        parts: [{ id: 'provider-conversations', bytes: 1, partial: false }],
      }),
      watchCacheClear: () => () => {},
      ...emptyStorageOperations,
      clearCache: async () => ({ ok: true, operation: { id: 1, status: 'complete' } }),
    } satisfies StorageBridge,
  }
  const draw = (component: Component, props: Record<string, unknown> = {}) =>
    mount(
      defineComponent({
        setup() {
          provide(CLIENT_PROVIDERS, client)
          return () => h(component, props)
        },
      }),
      {},
      { width: 1180, height: 900 },
    )
  const rail = draw(SideRail, { open: [], activeId: null, place: null })
  const storage = draw(StorageSection)
  const settle = () => settleTicks(nextTick, { timerMs: 0 })
  await settle()
  rail.q('command-palette').click()
  await settle()
  const railLine = () => rail.q('rail-sessions').querySelector('small')!
  const paletteLine = () =>
    document.body.querySelector<HTMLElement>('[data-cy="palette-row-go-sessions"] small')!
  const storageLine = () => storage.host.querySelector('[data-part="provider-conversations"] p')!
  const expectWords = (phrase: string) => {
    const sentence = `Includes chats from ${phrase} on this computer.`
    expect(railLine().textContent?.trim()).toBe(sentence)
    expect(railLine().getAttribute('title')).toBe(sentence)
    expect(paletteLine().textContent?.trim()).toBe(sentence)
    expect(storageLine().textContent?.trim()).toBe(`${phrase} conversation history for each agent`)
  }
  expectWords('the providers')
  const supplied = PROVIDER_DESCRIPTORS.map((one, index) => ({
    ...one,
    displayName: `Garden ${index + 1}`,
  }))
  answer.resolve(supplied)
  await settle()
  expectWords(
    new Intl.ListFormat('en', { type: 'conjunction' }).format(
      supplied.map((one) => one.displayName),
    ),
  )
  expect(providerCatalogue).toHaveBeenCalledTimes(1)
  expect(rawCatalogue).not.toHaveBeenCalled()
})
