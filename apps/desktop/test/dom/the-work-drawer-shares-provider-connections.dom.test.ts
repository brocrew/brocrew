import { PROVIDER_DESCRIPTORS } from '@brobot2/shared'
import { afterEach, expect, it, vi } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import { defineComponent, h, nextTick, provide, ref } from 'vue'
import type { ClientApi } from '../../src/shared/client-api'
import type { RuntimeBridge } from '../../src/shared/runtime-ipc'
import { CLIENT_PROVIDERS } from '../../src/renderer/src/client-provider/injection'
import WorkingTogether from '../../src/renderer/src/components/WorkingTogether.vue'
import { useProviderConnections } from '../../src/renderer/src/composables/useProviderConnections'
import { railFacts, screenFacts } from '../../src/renderer/src/composables/useWhoCalledWhom'
import { conversationList } from '../../src/renderer/src/lib/conversation-list'
import { mount, unmountAll } from './harness'
import { idlePanel, OWNER } from './sub-agents-idle-fixture'

afterEach(() => {
  unmountAll()
  railFacts().clear()
  screenFacts().release()
})

it('reads connection metadata once for all work card pickers, and refreshes it together', async () => {
  const data = idlePanel(50)
  railFacts().update({
    listedConversations: conversationList({ resumable: data.rows, unresumable: [] }),
  })
  screenFacts().update({ railSays: data.rail(), pickModel: async () => null })
  const listeners = new Set<Parameters<RuntimeBridge['onProvidersChanged']>[0]>()
  let name = 'First connection name'
  const read = vi.fn(async () => [
    {
      id: 'fixture_connection',
      provider: 'codex',
      name,
      authMethod: 'sign-in',
      credentialSource: 'provider-sign-in',
      enabled: true,
    },
  ])
  const client = {
    providerConnections: read,
    providerCatalogue: async () => PROVIDER_DESCRIPTORS,
    connectionKinds: async () => [],
    onProvidersChanged: (hear: Parameters<RuntimeBridge['onProvidersChanged']>[0]) => {
      listeners.add(hear)
      return () => listeners.delete(hear)
    },
  } as unknown as ClientApi
  const Reader = defineComponent({
    setup() {
      const rows = useProviderConnections()
      return () => h('output', { 'data-cy': 'held-connections' }, rows.value[0]?.name)
    },
  })
  const visible = ref(true)
  const readers = ref(0)
  const m = mount(
    defineComponent({
      setup() {
        provide(CLIENT_PROVIDERS, client)
        return () =>
          h('div', [
            Array.from({ length: readers.value }, (_, key) => h(Reader, { key })),
            visible.value
              ? h(WorkingTogether, {
                  conversation: OWNER,
                  reading: data.reading,
                  identities: data.identities,
                  canOpen: true,
                  capabilities: null,
                })
              : null,
          ])
      },
    }),
    {},
    { width: 560, height: 700 },
  )
  m.q('cast-everyone').click()
  await nextTick()

  expect(m.all('model-picker')).toHaveLength(50)
  expect(read).toHaveBeenCalledTimes(1)
  expect(listeners.size).toBe(1)
  await vi.waitFor(() => expect(read).toHaveResolvedTimes(1))
  readers.value = 1
  await nextTick()
  expect(m.q('held-connections').textContent).toBe(name)
  expect(read).toHaveBeenCalledTimes(1)
  expect(listeners.size).toBe(1)

  name = 'Renamed connection'
  for (const hear of listeners) hear({ what: 'connections', provider: 'codex', metadataOnly: true })
  await vi.waitFor(() => expect(m.q('held-connections').textContent).toBe(name))
  expect(read).toHaveBeenCalledTimes(2)

  visible.value = false
  await nextTick()
  expect(m.all('model-picker')).toHaveLength(0)
  visible.value = true
  await nextTick()
  expect(m.all('model-picker')).toHaveLength(4)
  expect(read).toHaveBeenCalledTimes(2)
  const lastName = name
  name = 'Connection name after retry'
  read.mockRejectedValueOnce(new Error('Temporarily unavailable'))
  for (const hear of listeners) hear({ what: 'connections', provider: 'codex', metadataOnly: true })
  await vi.waitFor(() => expect(read).toHaveBeenCalledTimes(3))
  expect(m.q('held-connections').textContent).toBe(lastName)

  readers.value = 4
  await vi.waitFor(() =>
    expect(m.all('held-connections').map((output) => output.textContent)).toEqual(
      Array(4).fill(name),
    ),
  )
  expect(read).toHaveBeenCalledTimes(4)
  expect(listeners.size).toBe(1)
  m.unmount()
  expect(listeners.size).toBe(0)
})

it('mounts a picker with its card and opens it by mouse and keyboard after scrolling', async () => {
  const data = idlePanel(160)
  railFacts().update({
    listedConversations: conversationList({ resumable: data.rows, unresumable: [] }),
  })
  const facts = new Map(data.rail())
  const first = 'fictional-reader-1'
  facts.set(first, { ...facts.get(first)!, model: 'First model' })
  screenFacts().update({ railSays: facts, pickModel: async () => null })
  const client = {
    providerConnections: async () => [],
    providerCatalogue: async () => PROVIDER_DESCRIPTORS,
    connectionKinds: async () => [],
    onProvidersChanged: () => () => {},
  } as unknown as ClientApi
  const m = mount(
    defineComponent({
      setup() {
        provide(CLIENT_PROVIDERS, client)
        return () =>
          h('div', { style: 'overflow-y: auto; height: 400px' }, [
            h(WorkingTogether, {
              conversation: OWNER,
              reading: data.reading,
              identities: data.identities,
              canOpen: true,
              capabilities: null,
            }),
          ])
      },
    }),
    {},
    { width: 560, height: 700 },
  )
  m.q('cast-everyone').click()
  await nextTick()
  const cell = (index: number) => m.q('cast-children-strip').children[index - 1] as HTMLElement
  const picker = (index: number) => cell(index).querySelector('[data-cy="model-picker-panel"]')
  await vi.waitFor(() => expect(cell(100).dataset.drawn).toBe('false'))
  expect(cell(100).querySelector('[data-cy="model-picker"]')).toBeNull()
  await page.getByRole('button', { name: 'Change model, now First model' }).click()
  await vi.waitFor(() => expect(picker(1)?.matches(':popover-open')).toBe(true))
  await userEvent.keyboard('{Escape}')
  await vi.waitFor(() => expect(picker(1)?.matches(':popover-open')).toBe(false))

  cell(100).scrollIntoView({ block: 'center' })
  const far = 'cast-tile-pick-model-fictional-reader-100'
  await vi.waitFor(() => expect(m.all(far)).toHaveLength(1))
  const button = m.q(far)
  button.focus()
  await userEvent.keyboard('{Enter}')
  await vi.waitFor(() => expect(picker(100)?.matches(':popover-open')).toBe(true))
  await userEvent.keyboard('{Escape}')
  await vi.waitFor(() => expect(picker(100)?.matches(':popover-open')).toBe(false))
  expect(document.activeElement).toBe(button)
})
