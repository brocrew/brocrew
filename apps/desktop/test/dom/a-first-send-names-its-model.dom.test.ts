import { expect, it, vi } from 'vitest'
import { defineComponent, h, provide, ref } from 'vue'
import ConversationPane from '../../src/renderer/src/components/ConversationPane.vue'
import { useFirstConversationChoice } from '../../src/renderer/src/composables/useFirstConversationChoice'
import { CLIENT_PROVIDERS } from '../../src/renderer/src/client-provider/injection'
import type { ClientProviderApi } from '../../src/shared/client-provider-api'
import type { ModelAndEffort } from '../../src/shared/model-choice-contracts'
import { theList } from '../../src/shared/model-choice'
import { desktopClient, asClient } from '../lib/desktop-client'
import { createModelLists } from '../lib/model-lists-fixture'
import { META, mount, paneProps, record } from './harness'
import { providerLaunchFixture, settleProviderLaunch } from './provider-launch.fixture'

providerLaunchFixture()

const provider = 'claude'
const connectionId = 'claude:sign-in'
const listedDefault = 'fictional-new-model'
const chosen = 'fictional-earlier-model'

function stoppedWithNoModel(
  lastPicked: ModelAndEffort | null,
  cannotWork = new Set<string>(),
  touch = false,
) {
  const prior = record([])
  prior.phase = 'recorded'
  prior.meta = {
    ...META,
    sessionId: prior.sessionId,
    provider,
    connectionId,
    settings: { ...META.settings, model: null, reasoningEffort: null },
  }
  const local = desktopClient(
    () => window.api.runtime,
    () => undefined,
  )
  const api: ClientProviderApi = {
    ...local,
    providerLaunchChoices: async () => ({
      auth: { state: 'usable', login: 'account', expiresAt: null },
      ready: true,
      defaultConnectionId: connectionId,
      defaultModel: { model: listedDefault, effort: null },
      defaultModelToSend: null,
      list: {
        provider,
        notAsked: null,
        standIn: null,
        lastPicked,
        startsOn: null,
        models: theList(
          [
            { id: listedDefault, label: listedDefault, isDefault: true },
            {
              id: chosen,
              label: chosen,
              ...(cannotWork.has(chosen) && { unusable: 'No tool support' }),
            },
          ],
          [],
        ),
      },
    }),
  }
  const lists = createModelLists(() => api)
  const send = vi.fn()
  const view = mount(
    defineComponent({
      setup() {
        provide(CLIENT_PROVIDERS, asClient(api))
        const active = ref(prior)
        const selection = useFirstConversationChoice(active, lists)
        return () =>
          h(ConversationPane, {
            ...paneProps({ record: active.value, draft: 'Continue the fictional conversation.' }),
            firstModelPicker: selection.picker.value,
            touch,
            onSend: (text: string) => send(text, selection.choiceFor(active.value)),
          })
      },
    }),
    {},
    { width: 1200 },
  )
  return { view, send, lists }
}

it('greys out the first send until a connection and model show in the existing picker', async () => {
  const { view, send } = stoppedWithNoModel(null)
  await settleProviderLaunch()
  expect(view.q('model-picker-face').textContent).toContain('Choose a model')
  expect((view.q('send-prompt') as HTMLButtonElement).disabled).toBe(true)
  view.q('model-picker-face').click()
  await settleProviderLaunch()
  expect((view.q('model-picker-take') as HTMLButtonElement).disabled).toBe(true)
  const row = view.all('model-picker-row').find((entry) => entry.textContent?.includes(chosen))
  row?.querySelector<HTMLInputElement>('input')?.click()
  await settleProviderLaunch()
  view.q('model-picker-take').click()
  await settleProviderLaunch()
  expect(view.q('model-picker-face').textContent).toContain(chosen)
  expect((view.q('send-prompt') as HTMLButtonElement).disabled).toBe(false)
  view.q('send-prompt').click()
  expect(send).toHaveBeenCalledWith('Continue the fictional conversation.', {
    connectionId,
    model: chosen,
  })
})

it('preselects the last model for the recorded connection', async () => {
  const { view, send } = stoppedWithNoModel({ model: chosen, effort: null })
  await settleProviderLaunch()
  expect(view.q('model-picker-face').textContent).toContain(chosen)
  view.q('send-prompt').click()
  expect(send).toHaveBeenCalledWith('Continue the fictional conversation.', {
    connectionId,
    model: chosen,
  })
})

it('drops a held pick once the list says its model cannot work', async () => {
  const cannotWork = new Set<string>()
  const { view, lists } = stoppedWithNoModel(null, cannotWork)
  await settleProviderLaunch()
  view.q('model-picker-face').click()
  await settleProviderLaunch()
  const row = view.all('model-picker-row').find((entry) => entry.textContent?.includes(chosen))
  row?.querySelector<HTMLInputElement>('input')?.click()
  await settleProviderLaunch()
  view.q('model-picker-take').click()
  await settleProviderLaunch()
  cannotWork.add(chosen)
  await lists.reread(provider)
  await settleProviderLaunch()
  expect(view.q('model-picker-face').textContent).toContain('Choose a model')
  expect((view.q('send-prompt') as HTMLButtonElement).disabled).toBe(true)
})

it.each([
  { width: 700, touch: false, from: 24 },
  { width: 1200, touch: false, from: 220 },
  { width: 390, touch: true, from: 8 },
])(
  'starts the model button where the message box starts, $width px wide (touch: $touch)',
  async ({ width, touch, from }) => {
    const { view } = stoppedWithNoModel(null, undefined, touch)
    view.host.style.width = `${width}px`
    await settleProviderLaunch()
    const left = (el: Element) =>
      el.getBoundingClientRect().left - view.host.getBoundingClientRect().left
    expect(left(view.host.querySelector('.composer')!)).toBe(from)
    expect(left(view.q('model-picker-face'))).toBe(from)
  },
)
