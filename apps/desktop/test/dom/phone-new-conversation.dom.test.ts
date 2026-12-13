import { expect, it, vi } from 'vitest'
import { defineComponent, h, provide, ref } from 'vue'
import NewConversation from '../../src/renderer/src/components/NewConversation.vue'
import { CLIENT_PROVIDERS } from '../../src/renderer/src/client-provider/injection'
import { NO_LAUNCH_CHOICES, type LaunchChoices } from '../../src/renderer/src/lib/launch-choices'
import { createAttachmentBook } from '../../src/renderer/src/lib/drafts'
import type { ClientSessionApi } from '../../src/shared/client-session-api'
import { createSessionStore } from '../../src/renderer/src/lib/session-store'
import { createModelLists } from '../lib/model-lists-fixture'
import { desktopClient } from '../lib/desktop-client'
import { mount } from './harness'
import { providerLaunchFixture, settleProviderLaunch as settle } from './provider-launch.fixture'

providerLaunchFixture()

it.each([false, true])(
  'uses the shared create path, with a remembered pick: %s',
  async (remembered) => {
    const createSession = vi.fn<ClientSessionApi['createSession']>(async () => ({
      refused: { reason: 'launch', said: 'Try again.' },
    }))
    const base = desktopClient(() => window.api.runtime)
    const read = base.providerLaunchChoices
    const api = {
      ...base,
      providerLaunchChoices: async (input: Parameters<typeof read>[0]) => {
        const answer = await read(input)
        return {
          ...answer,
          ready: true,
          defaultConnectionId: 'codex:sign-in',
          defaultModel: remembered ? { model: 'remembered-model', effort: null } : null,
          list: {
            ...answer.list,
            lastPicked: remembered ? { model: 'remembered-model', effort: null } : null,
          },
        }
      },
    }
    const lists = createModelLists(() => api)
    await lists.read('codex')
    const store = createSessionStore(Object.create(api.sessions, { createSession: { value: createSession } }))
    const choices = ref<LaunchChoices>({ ...NO_LAUNCH_CHOICES })
    const m = mount(
      defineComponent({
        setup() {
          provide(CLIENT_PROVIDERS, api)
          return () =>
            h(NewConversation, {
              touch: true,
              busy: false,
              error: null,
              defaultProvider: 'codex',
              defaultApprovalMode: 'ask',
              capabilities: null,
              draft: 'Make a simple website.',
              handing: createAttachmentBook().handing('phone-new'),
              choices: choices.value,
              lists,
              'onUpdate:choices': (next) => {
                choices.value = next
              },
              submit: async (input) => {
                await store.create(input)
              },
            })
        },
      }),
      {},
      { width: 390, height: 844 },
    )
    await settle()
    const start = m.q('send-prompt') as HTMLButtonElement
    const field = m.host.querySelector('textarea')!
    expect(start.textContent).toBe('Start')
    expect(start.disabled).toBe(!remembered)
    expect(m.q('model-picker-face').textContent).toContain(
      remembered ? 'remembered-model' : 'Choose connection and model',
    )
    const y = field.getBoundingClientRect().top
    if (!remembered) {
      choices.value = {
        provider: 'codex',
        connectionId: 'codex:sign-in',
        model: '',
        reasoningEffort: '',
      }
      await settle()
      expect(start.disabled).toBe(true)
      choices.value = { provider: 'codex', model: 'chosen-model', reasoningEffort: '' }
      await settle()
      expect(start.disabled).toBe(true)
      expect(createSession).not.toHaveBeenCalled()
      choices.value = {
        provider: 'codex',
        connectionId: 'codex:sign-in',
        model: 'chosen-model',
        reasoningEffort: '',
      }
      await settle()
    }
    expect(start.disabled).toBe(false)
    expect(field.getBoundingClientRect().top).toBe(y)
    expect(m.q('model-picker-face').getBoundingClientRect().height).toBeGreaterThanOrEqual(44)
    start.click()
    await settle()
    expect(createSession).toHaveBeenCalledOnce()
    expect(createSession.mock.calls[0]?.[0]).toMatchObject({
      provider: 'codex',
      connectionId: 'codex:sign-in',
      model: remembered ? 'remembered-model' : 'chosen-model',
      approvalMode: 'ask',
    })
    store.dispose()
  },
)
