import { expect, it, vi } from 'vitest'
import { defineComponent, h, provide, ref } from 'vue'
import NewConversation from '../../src/renderer/src/components/NewConversation.vue'
import { CLIENT_PROVIDERS } from '../../src/renderer/src/client-provider/injection'
import { NO_LAUNCH_CHOICES, type LaunchChoices } from '../../src/renderer/src/lib/launch-choices'
import { createAttachmentBook } from '../../src/renderer/src/lib/drafts'
import type { NewConversationProps } from '../../src/renderer/src/lib/new-conversation-props'
import { createModelLists } from '../lib/model-lists-fixture'
import { desktopClient } from '../lib/desktop-client'
import { mount } from './harness'
import { providerLaunchFixture, settleProviderLaunch as settle } from './provider-launch.fixture'

providerLaunchFixture()

it.each([
  { remembered: false, explicit: false, touch: true },
  { remembered: false, explicit: true, touch: true },
  { remembered: true, explicit: false, touch: true },
  { remembered: true, explicit: false, touch: false },
])(
  'uses the shared launch contract with phone sizing only where requested: %j',
  async ({ remembered, explicit, touch }) => {
    const createSession = vi.fn<NonNullable<NewConversationProps['submit']>>(async () => {})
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
    const choices = ref<LaunchChoices>({ ...NO_LAUNCH_CHOICES })
    const handing = createAttachmentBook().handing('phone-new')
    const m = mount(
      defineComponent({
        setup() {
          provide(CLIENT_PROVIDERS, api)
          return () =>
            h(NewConversation, {
              touch,
              busy: false,
              error: null,
              defaultProvider: 'codex',
              defaultApprovalMode: 'ask',
              capabilities: null,
              draft: 'Make a simple website.',
              handing,
              choices: choices.value,
              lists,
              'onUpdate:choices': (next) => {
                choices.value = next
              },
              submit: createSession,
            })
        },
      }),
      {},
      { width: 390, height: 844 },
    )
    await settle()
    const start = m.q('send-prompt') as HTMLButtonElement
    const field = m.host.querySelector('textarea')!
    expect(start.getBoundingClientRect().top).toBeGreaterThanOrEqual(
      field.getBoundingClientRect().bottom,
    )
    expect(start.textContent).toBe(touch ? 'Start' : '')
    if (!touch) expect(start.title).toContain('Send')
    expect(start.disabled).toBe(!remembered)
    expect(m.q('model-picker-face').textContent).toContain(
      remembered ? 'remembered-model' : 'Choose connection and model',
    )
    const y = field.getBoundingClientRect().top
    if (explicit) {
      choices.value = {
        provider: 'codex',
        connectionId: 'codex:sign-in',
        model: 'chosen-model',
        reasoningEffort: '',
      }
      await settle()
    }
    expect(start.disabled).toBe(!remembered && !explicit)
    expect(field.getBoundingClientRect().top).toBe(y)
    const face = m.q('model-picker-face')
    if (touch) expect(face.getBoundingClientRect().height).toBeGreaterThanOrEqual(44)
    face.click()
    await settle()
    const panel = m.q('model-picker-panel')
    const targets = [...panel.querySelectorAll<HTMLElement>('label.pick, button')]
    expect(targets.length).toBeGreaterThan(0)
    if (touch) {
      for (const target of targets)
        expect(target.getBoundingClientRect().height).toBeGreaterThanOrEqual(44)
    } else {
      expect(targets[0]!.getBoundingClientRect().height).toBeLessThan(44)
    }
    // The phone has no Agent tab to change it in later.
    const changeLater = panel.querySelector('[data-cy="model-picker-reaches"]')?.textContent ?? null
    expect(changeLater).toBe(remembered && !touch ? 'Change it later in the Agent tab.' : null)
    m.q('model-picker-cancel').click()
    await settle()
    const attachment = { path: '/fixture/sketch.png', kind: 'file' as const, outsideCwd: false }
    handing.stage([attachment])
    await settle()
    start.click()
    await settle()
    if (!remembered && !explicit) {
      expect(createSession).not.toHaveBeenCalled()
      expect(field.value).toBe('Make a simple website.')
      return
    }
    expect(createSession).toHaveBeenCalledOnce()
    expect(createSession.mock.calls[0]?.[1]).toBe('Make a simple website.')
    expect(createSession.mock.calls[0]?.[2]).toEqual([attachment])
    const sent = createSession.mock.calls[0]?.[0]
    expect(sent).toMatchObject({ provider: 'codex', approvalMode: 'ask' })
    expect(sent).toMatchObject({
      connectionId: 'codex:sign-in',
      model: explicit ? 'chosen-model' : 'remembered-model',
    })
  },
)
