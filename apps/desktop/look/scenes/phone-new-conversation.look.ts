import { defineComponent, h, nextTick, ref } from 'vue'
import { expect } from 'vitest'
import PhoneCompanion from '../../src/renderer/src/phone/PhoneCompanion.vue'
import NewConversation from '../../src/renderer/src/components/NewConversation.vue'
import { createAttachmentBook } from '../../src/renderer/src/lib/drafts'
import { NO_LAUNCH_CHOICES, type LaunchChoices } from '../../src/renderer/src/lib/launch-choices'
import { createModelLists } from '../../test/lib/model-lists-fixture'
import { desktopProviderApi } from '../../src/renderer/src/client-provider/window'
import { throughTheClient } from '../../test/dom/through-the-client'
import { providersBridge } from '../fixtures/providers'
import { scene, crop, boxOf } from '../capture'
import { wearTheme } from '../fixtures/themes'

scene('phone-new-conversation', async (stage) => {
  wearTheme('crew-night')
  providersBridge()
  const runtime = window.api.runtime
  const read = runtime.providerLaunchChoices
  runtime.providerLaunchChoices = async (input) => {
    const answer = await read(input)
    return {
      ...answer,
      ready: true,
      defaultConnectionId: 'codex:sign-in',
      defaultModel: null,
      list: {
        ...answer.list,
        lastPicked: null,
        models: [
          { id: 'sample-model', label: 'Sample model', efforts: [], addedBy: 'the-provider' },
        ],
      },
    }
  }
  const lists = createModelLists(() => desktopProviderApi)
  await lists.read('codex')
  const choices = ref<LaunchChoices>({ ...NO_LAUNCH_CHOICES })
  const handing = createAttachmentBook().handing('phone-capture')
  const surface = defineComponent({
    setup: () => () =>
      h(
        PhoneCompanion,
        {
          mac: 'Mac',
          connected: true,
          coverageComplete: true,
          minute: 0,
          waitingCount: 0,
          conversations: [],
          running: [],
          conversation: null,
        },
        {
          new: () =>
            h(NewConversation, {
              touch: true,
              busy: false,
              error: null,
              draft: 'Plan a simple website.',
              handing,
              defaultProvider: 'codex',
              defaultApprovalMode: 'ask',
              capabilities: null,
              choices: choices.value,
              lists,
              'onUpdate:choices': (pick) => {
                choices.value = pick
              },
            }),
        },
      ),
  })
  const mounted = stage.mount(throughTheClient(surface, { processMemory: async () => null }), {})
  mounted.host.querySelector<HTMLElement>('nav button:last-child')!.click()
  await nextTick()
  mounted.host
    .querySelector<HTMLElement>('[data-screen="conversations"] .phone-title button')!
    .click()
  for (let i = 0; i < 5; i++) {
    await nextTick()
    await new Promise((done) => setTimeout(done, 0))
  }
  const start = mounted.host.querySelector<HTMLButtonElement>('[data-cy="send-prompt"]')!
  expect(start.disabled).toBe(true)
  await crop('phone-new-built-empty', boxOf(mounted.host))
  choices.value = {
    provider: 'codex',
    connectionId: 'codex:sign-in',
    model: 'sample-model',
    reasoningEffort: '',
  }
  await nextTick()
  expect(start.disabled).toBe(false)
  await crop('phone-new-built-picked', boxOf(mounted.host))
})
