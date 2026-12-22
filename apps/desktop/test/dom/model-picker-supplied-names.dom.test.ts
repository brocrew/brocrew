import { afterEach, expect, it, vi } from 'vitest'
import { settleTicks } from '../helpers/test-timing'
import { defineComponent, h, nextTick, provide } from 'vue'
import { PROVIDER_DESCRIPTORS } from '@brobot2/shared'
import type { Provider } from '../../src/shared/runtime-ipc'
import type { ModelList } from '../../src/shared/model-choice-contracts'
import { CLIENT_PROVIDERS } from '../../src/renderer/src/client-provider/injection'
import { desktopClient } from '../lib/desktop-client'
import ModelPicker from '../../src/renderer/src/components/ModelPicker.vue'
import { launchFacts, resolveProviderLaunch } from '../lib/provider-launch-fixture'
import { mount, unmountAll } from './harness'

const list = (provider: Provider): ModelList => ({
  provider,
  models: [
    {
      id: 'listed-model',
      label: 'Listed Model',
      addedBy: 'the-provider',
      efforts: [{ id: 'high', label: 'High' }],
      defaultEffort: 'high',
    },
  ],
  notAsked: null,
  standIn: null,
  startsOn: null,
  lastPicked: null,
})
const settle = (): Promise<void> =>
  settleTicks(nextTick, { rounds: 5, timerMs: 0, tickFirst: true })
afterEach(() => {
  unmountAll()
  Reflect.deleteProperty(window, 'api')
})

const supplied = () =>
  PROVIDER_DESCRIPTORS.map((row) => ({
    ...row,
    displayName: row.id === 'claude' ? 'Fern' : 'Birch',
  }))
function picker(
  readCatalogue: () => Promise<ReturnType<typeof supplied>> = async () => supplied(),
  models: (provider: Provider) => ModelList = list,
) {
  const catalogue = vi.fn(readCatalogue)
  const add = vi.fn(async () => [])
  const selected = {
    ...desktopClient(
      (): never => {
        throw new Error('Unexpected provider operation')
      },
      () => undefined,
    ),
    providerCatalogue: catalogue,
    onProvidersChanged: () => () => {},
    providerLaunchChoices: async ({ provider }: { provider: Provider }) => ({
      ...launchFacts(models(provider)),
      ready: true,
    }),
    resolveProviderLaunch: async (input: Parameters<typeof resolveProviderLaunch>[0]) =>
      resolveProviderLaunch(input, null),
    addHandAddedModel: add,
    deleteHandAddedModel: async () => [],
  }
  const ambientCatalogue = vi.fn(async () => PROVIDER_DESCRIPTORS)
  Reflect.set(window, 'api', { runtime: { ...selected, providerCatalogue: ambientCatalogue } })
  const take = vi.fn(async (): Promise<string | null> => null)
  const owner = defineComponent({
    setup() {
      provide(CLIENT_PROVIDERS, selected)
      return () =>
        h(ModelPicker, {
          providers: ['claude', 'codex'],
          readiness: { claude: true, codex: true },
          shown: { provider: 'claude', model: 'listed-model', effort: 'high' },
          takeWords: 'Use this model',
          take,
        })
    },
  })
  const view = mount(owner, {}, { width: 900 })
  return { view, catalogue, ambientCatalogue, add, take }
}

it('uses the ancestor Fern/Birch catalogue for the face and both provider sections', async () => {
  const { view, catalogue, ambientCatalogue } = picker()
  await settle()
  expect(view.q('model-picker-face').textContent).toContain('Fern ·')
  view.q('model-picker-face').click()
  await expect.poll(() => view.all('model-picker-row').length).toBe(1)
  expect(view.q('model-picker-providers').textContent).toContain('Fern')
  expect(view.q('model-picker-providers').textContent).toContain('Birch')
  expect(catalogue).toHaveBeenCalledTimes(1)
  expect(ambientCatalogue).not.toHaveBeenCalled()
})

it('hands an already listed id to main and keeps refusal behavior', async () => {
  const { view, add, take } = picker()
  await settle()
  view.q('model-picker-face').click()
  await expect.poll(() => view.all('model-picker-row').length).toBe(1)
  view.q('model-picker-add-open').click()
  await nextTick()
  const input = view.q('model-picker-add-name') as HTMLInputElement
  input.value = ' LISTED-MODEL '
  input.dispatchEvent(new Event('input', { bubbles: true }))
  await nextTick()
  view.q('model-picker-add').click()
  await expect.poll(() => view.all('model-picker-add-name').length).toBe(0)
  expect(view.all('model-picker-add-said')).toHaveLength(0)
  expect(add).toHaveBeenCalledTimes(1)
  take.mockResolvedValueOnce('The supplied host refused this exact choice.')
  view.q('model-picker-take').click()
  await expect.poll(() => view.all('model-picker-refusal').length).toBe(1)
  expect(view.q('model-picker-refusal').textContent).toBe(
    'The supplied host refused this exact choice.',
  )
  expect(take).toHaveBeenCalledTimes(1)
  expect(take).toHaveBeenLastCalledWith({
    provider: 'claude',
    model: 'listed-model',
    effort: 'high',
  })
})

it('keeps the model and actions available while names are unread, then draws the late catalogue', async () => {
  let answer!: (rows: ReturnType<typeof supplied>) => void
  const waiting = new Promise<ReturnType<typeof supplied>>((resolve) => {
    answer = resolve
  })
  const { view, catalogue, ambientCatalogue } = picker(() => waiting)
  await settle()
  expect(view.q('model-picker-face').textContent).toContain('listed-model')
  expect(view.q('model-picker-face').textContent).not.toMatch(/Claude|Codex|Fern|Birch/)
  view.q('model-picker-face').click()
  await expect.poll(() => view.all('model-picker-row').length).toBe(1)
  expect(view.q('model-picker-providers').textContent).toContain('This provider')
  expect((view.q('model-picker-add-open') as HTMLButtonElement).disabled).toBe(false)
  answer(supplied())
  await settle()
  expect(view.q('model-picker-face').textContent).toContain('Fern ·')
  expect(view.q('model-picker-providers').textContent).toContain('Birch')
  expect(catalogue).toHaveBeenCalledTimes(1)
  expect(ambientCatalogue).not.toHaveBeenCalled()
})

it('keeps generic sections when the selected catalogue has no names', async () => {
  const { view, ambientCatalogue } = picker(async () => [])
  await settle()
  view.q('model-picker-face').click()
  await expect.poll(() => view.all('model-picker-row').length).toBe(1)
  expect(view.q('model-picker-providers').textContent).toContain('This provider')
  expect(view.q('model-picker-providers').textContent).not.toMatch(/Claude|Codex/)
  expect(ambientCatalogue).not.toHaveBeenCalled()
})

it('shows a model that cannot work with why, and does not let it be chosen', async () => {
  const { view } = picker(undefined, (provider) => ({
    ...list(provider),
    models: [
      ...list(provider).models,
      {
        id: 'no-tools-model',
        label: 'no-tools-model',
        unusable: 'No tool support',
        addedBy: 'the-provider',
      },
    ],
  }))
  await settle()
  view.q('model-picker-face').click()
  await expect.poll(() => view.all('model-picker-row').length).toBe(2)
  const refused = view.all('model-picker-row')[1]!
  expect(refused.textContent).toContain('No tool support')
  expect(refused.querySelector('input')!.disabled).toBe(true)
  const faded = getComputedStyle(refused.querySelector('label')!)
  expect([faded.opacity, faded.cursor]).not.toEqual(['1', 'pointer'])
  expect(view.all('model-picker-row')[0]!.querySelector('input')!.disabled).toBe(false)
  expect(view.q('model-picker-add-open').textContent).toContain('+ Add a Fern model')
})
