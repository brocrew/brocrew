import { listsWithLastPick } from './provider-launch.fixture'
import { settleTicks } from '../helpers/test-timing'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { page } from 'vitest/browser'
import { defineComponent, h, nextTick, reactive, ref } from 'vue'
import NewConversation from '../../src/renderer/src/components/NewConversation.vue'
import CardApproval from '../../src/renderer/src/components/CardApproval.vue'
import type { ApprovalControl } from '../../src/renderer/src/composables/useConversationControls'
import { createAttachmentBook, NEW_CONVERSATION } from '../../src/renderer/src/lib/drafts'
import { createLaunchGuard, saveFirstApproval } from '../../src/renderer/src/lib/first-approval'
import { allProviderCapabilities } from '../../../../packages/runtime/src/capabilities'
import type { CreateSessionInput } from '../../src/shared/runtime-ipc'
import { NO_LAUNCH_CHOICES } from '../../src/renderer/src/lib/launch-choices'

import { providersBridge } from '../../look/fixtures/providers'
import { CAPABILITY_FIXTURE } from '../provider-capability-fixture'
import { mount, unmountAll } from './harness'
import { assertDrawn, drawnReady } from './drawn'

const originalViewport = { width: window.innerWidth, height: window.innerHeight }
beforeEach(async () => {
  await page.viewport(1180, 1000)
})
afterEach(async () => {
  unmountAll()
  await page.viewport(originalViewport.width, originalViewport.height)
})
const settle = (): Promise<void> =>
  settleTicks(nextTick, { rounds: 5, timerMs: 0, tickFirst: true })

/** The launcher with a bakery draft; `over` sets the approval default under test. */
const mountLauncher = (start: () => void, over: Record<string, unknown>, width = 1180) =>
  mount(
    NewConversation,
    {
      busy: false,
      error: null,
      draft: 'Write a bakery menu.',
      recent: [],
      defaultProvider: 'claude',
      capabilities: CAPABILITY_FIXTURE,
      choices: NO_LAUNCH_CHOICES,
      lists: listsWithLastPick('claude'),
      handing: createAttachmentBook().handing(NEW_CONVERSATION),
      onStart: start,
      ...over,
    },
    { width, height: 1000 },
  )

it.each(['ask', 'auto'] as const)(
  'blocks button and keyboard until %s is chosen, without saving on selection',
  async (mode) => {
    providersBridge()
    const start = vi.fn()
    const m = mountLauncher(start, { defaultApprovalMode: 'ask', approvalDefaultChosen: false })
    await settle()
    await drawnReady()
    const send = m.q('send-prompt') as HTMLButtonElement
    expect(send.disabled).toBe(true)
    const field = m.host.querySelector('textarea')!
    field.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Enter', metaKey: true, ctrlKey: true, bubbles: true }),
    )
    expect(start).not.toHaveBeenCalled()
    // Each says what it means before either is chosen.
    expect(m.q('choose-ask-says').textContent).toBe('Asks before acting.')
    expect(m.q('choose-auto-says').textContent).toBe('Runs without asking.')
    expect(m.all('first-approval-description')).toHaveLength(0)
    expect(m.q('first-approval-choice').querySelector('.governs')?.textContent?.trim()).toBe(
      'CHOOSE HOW THIS AGENT WORKS',
    )
    expect(m.q('choose-ask').getAttribute('aria-pressed')).toBe('false')
    expect(m.q('choose-auto').getAttribute('aria-pressed')).toBe('false')
    expect(m.host.textContent).toContain('Choose Ask or Auto before sending.')
    m.q('choose-' + mode).click()
    await settle()
    expect(send.disabled).toBe(false)
    assertDrawn(m.q('first-approval-description'), 'where the choice can be changed')
    expect(m.q('first-approval-description').textContent?.trim()).toBe(
      'Your choice stays for new conversations; change it in Settings.',
    )
    send.click()
    await settle()
    expect(start).toHaveBeenCalledTimes(1)
    expect(start.mock.calls[0]![0].approvalMode).toBe(mode)
    expect(m.all('launch-approval')).toHaveLength(0)
  },
)

it.each([
  ['read', 'ask'],
  ['unread', null],
] as const)(
  'says in one line all that is still to choose, and then only what is left, the default %s',
  async (_, defaultApprovalMode) => {
    providersBridge()
    const m = mountLauncher(vi.fn(), {
      defaultApprovalMode,
      approvalDefaultChosen: false,
      lists: listsWithLastPick('claude', undefined, false),
    })
    await settle()
    const says = () => m.q('send-blocked').querySelector('.notice-words')?.textContent?.trim()
    expect(says()).toBe('Choose Ask or Auto and a model before sending.')
    m.q('choose-auto').click()
    await settle()
    expect(says()).toBe('Choose a model before sending.')
    expect((m.q('send-prompt') as HTMLButtonElement).disabled).toBe(true)
  },
)

it.each([
  ['codex', 'MacIntel', 'Edits this folder without asking. Asks before most other changes.'],
  ['codex', 'Win32', 'Asks when needed. May edit files or run commands without asking.'],
  ['claude', 'MacIntel', 'Asks before acting.'],
] as const)('says what Ask does for %s on %s', async (provider, platform, said) => {
  const own = Object.getOwnPropertyDescriptor(navigator, 'platform')
  Object.defineProperty(navigator, 'platform', { value: platform, configurable: true })
  try {
    providersBridge()
    const m = mountLauncher(vi.fn(), {
      defaultApprovalMode: 'ask',
      defaultProvider: provider,
      lists: listsWithLastPick(provider),
      capabilities: allProviderCapabilities(),
    })
    await settle()
    expect(m.q('choose-ask-says').textContent).toBe(said)
    expect(m.q('choose-auto-says').textContent).toBe('Runs without asking.')
  } finally {
    if (own) Object.defineProperty(navigator, 'platform', own)
    else Reflect.deleteProperty(navigator, 'platform')
  }
})

// 548 px is what an 800 px window leaves beside the wide menu, 1068 px a 1320 px one.
it.each([
  [548, 'MacIntel'],
  [1068, 'MacIntel'],
  [548, 'Win32'],
  [1068, 'Win32'],
] as const)(
  'at %i px on %s both choices stand beside each other, whole, and another provider moves nothing',
  async (width, platform) => {
    const own = Object.getOwnPropertyDescriptor(navigator, 'platform')
    Object.defineProperty(navigator, 'platform', { value: platform, configurable: true })
    try {
      const sizes: number[][] = []
      for (const provider of ['claude', 'codex'] as const) {
        providersBridge()
        const m = mountLauncher(
          vi.fn(),
          {
            approvalDefaultChosen: false,
            defaultApprovalMode: 'ask',
            defaultProvider: provider,
            lists: listsWithLastPick(provider),
            capabilities: allProviderCapabilities(),
          },
          width,
        )
        await settle()
        await drawnReady()
        const box = (cy: string) => m.q(cy).getBoundingClientRect()
        const [ask, auto] = [box('choose-ask'), box('choose-auto')]
        expect([auto.top, auto.height, box('choose-auto-says').top]).toEqual([
          ask.top,
          ask.height,
          box('choose-ask-says').top,
        ])
        expect(auto.width).toBeCloseTo(ask.width, 0)
        expect(auto.left).toBeGreaterThan(ask.right)
        expect(auto.right).toBeLessThanOrEqual(box('launcher-column').right)
        for (const mode of ['ask', 'auto'])
          assertDrawn(m.q(`choose-${mode}-says`), `what ${mode} means`)
        sizes.push([ask.width, ask.height])
        m.unmount()
      }
      expect(sizes[1]).toEqual(sizes[0])
    } finally {
      if (own) Object.defineProperty(navigator, 'platform', own)
      else Reflect.deleteProperty(navigator, 'platform')
    }
  },
)

it.each([null, 'ask', 'auto'] as const)(
  'an unread default sends nothing by button or keyboard, with %s chosen',
  async (mode) => {
    providersBridge()
    const start = vi.fn()
    const m = mountLauncher(start, { defaultApprovalMode: null })
    await settle()
    if (mode !== null) {
      m.q('choose-' + mode).click()
      await settle()
    }
    // Once chosen, only the reading is waited for: no line for it, its reason is on the button.
    expect(m.all('send-blocked').map((one) => one.textContent?.trim())).toEqual(
      mode === null ? ['Choose Ask or Auto before sending.'] : [],
    )
    const send = m.q('send-prompt') as HTMLButtonElement
    expect(send.title).toBe(
      mode === null ? 'Choose Ask or Auto before sending.' : 'Checking your settings…',
    )
    expect(send.disabled).toBe(true)
    send.click()
    m.host
      .querySelector('textarea')!
      .dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Enter', metaKey: true, ctrlKey: true, bubbles: true }),
      )
    await settle()
    expect(start).not.toHaveBeenCalled()
  },
)

it.each(['ask', 'auto'] as const)(
  'preselects saved %s and changes only this launch, leaving its default alone',
  async (mode) => {
    providersBridge()
    const savedDefault = ref(mode)
    const save = vi.fn(async (next: 'ask' | 'auto') => {
      savedDefault.value = next
      return null
    })
    const start = vi.fn(async (input: CreateSessionInput) => {
      await saveFirstApproval('fictional-new', input.approvalMode, true, save)
    })
    const m = mount(NewConversation, {
      busy: false,
      error: null,

      draft: 'Write a menu.',
      recent: [],
      defaultProvider: 'claude',
      defaultApprovalMode: savedDefault.value,
      approvalDefaultChosen: true,
      capabilities: CAPABILITY_FIXTURE,
      choices: NO_LAUNCH_CHOICES,
      lists: listsWithLastPick('claude'),
      handing: createAttachmentBook().handing(NEW_CONVERSATION),
      onStart: start,
    })
    await settle()
    await drawnReady()
    assertDrawn(m.q('first-approval-choice'), 'per-conversation approval choice')
    expect(m.q('first-approval-choice').querySelector('.governs')?.textContent?.trim()).toBe(
      'HOW THIS AGENT WORKS',
    )
    expect(m.q('choose-' + mode).getAttribute('aria-pressed')).toBe('true')
    // The buttons say it all, so nothing stands below them.
    expect(m.q('choose-ask-says').textContent).toBe('Asks before acting.')
    expect(m.q('choose-auto-says').textContent).toBe('Runs without asking.')
    expect(m.all('first-approval-description')).toHaveLength(0)
    expect((m.q('send-prompt') as HTMLButtonElement).disabled).toBe(false)
    const next = mode === 'ask' ? 'auto' : 'ask'
    m.q('choose-' + next).click()
    await settle()
    expect(m.q('choose-' + next).getAttribute('aria-pressed')).toBe('true')
    expect(m.q('choose-' + mode).getAttribute('aria-pressed')).toBe('false')
    expect(m.all('first-approval-description')).toHaveLength(0)
    expect(save).not.toHaveBeenCalled()
    m.q('send-prompt').click()
    await settle()
    expect(start).toHaveBeenCalledTimes(1)
    expect(start.mock.calls[0]![0].approvalMode).toBe(next)
    expect(save).not.toHaveBeenCalled()
    expect(savedDefault.value).toBe(mode)
  },
)

// The switch now moves immediately; a refused request restores its previous side.
it('a switch moves at once and returns to the saved state on refusal', async () => {
  const approval = reactive<{ -readonly [K in keyof ApprovalControl]: ApprovalControl[K] }>({
    mode: 'ask',
    pending: null,
    word: 'Ask',
    pendingLine: null,
    changeable: true,
    label: 'Approval mode',
    now: 'Asks before acting.',
    note: '',
    reach: '',
    next: 'auto',
    confirmWords: 'Auto',
    saving: false,
  })
  let finish: () => void = () => {}
  const save = vi.fn(async () => {
    approval.pending = 'auto'
    approval.saving = true
    await new Promise<void>((resolve) => {
      finish = resolve
    })
    approval.pending = null
    approval.saving = false
  })
  const m = mount(
    defineComponent({ setup: () => () => h(CardApproval, { approval, onChoose: save }) }),
    {},
    { width: 350, height: 80 },
  )
  const input = m.q('card-approval') as HTMLInputElement
  input.click()
  await settle()
  expect(input.disabled).toBe(true)
  expect(input.checked).toBe(true)
  finish()
  await settle()
  expect(input.disabled).toBe(false)
  expect(input.checked).toBe(false)
  approval.mode = 'auto'
  await settle()
  expect(input.checked).toBe(true)
  approval.changeable = false
  await settle()
  expect(input.disabled).toBe(true)
})

it.each([null, 'Could not save the default.'])(
  'holds through save, releases at navigation and retains a refused choice (%s)',
  async (refusal) => {
    providersBridge()
    const guard = createLaunchGuard()
    const draft = ref('Write a bakery menu.')
    const error = ref<string | null>(null)
    const chosen = ref(false)
    const navigated = ref(false)
    const creating = ref(false)
    const create = vi.fn(async (input: CreateSessionInput) => {
      creating.value = true
      await nextTick()
      creating.value = false
      return `fictional-${input.approvalMode}`
    })
    let finishSave: (result: string | null) => void = () => {}
    const save = vi.fn(async (mode: 'ask' | 'auto') => {
      expect(mode).toBe('auto')
      const result = await new Promise<string | null>((resolve) => {
        finishSave = resolve
      })
      if (result === null) chosen.value = true
      return result
    })
    let finishNavigation: () => void = () => {}
    const navigate = vi.fn(async () => {
      await new Promise<void>((resolve) => {
        finishNavigation = resolve
      })
      navigated.value = true
    })
    const finishSends: (() => void)[] = []
    const sendMessage = vi.fn(async () => {
      await new Promise<void>((resolve) => {
        finishSends.push(resolve)
      })
    })
    const start = (input: CreateSessionInput, message: string) =>
      guard.run(async (release) => {
        error.value = null
        const opened = await create(input)
        const said = await saveFirstApproval(opened, input.approvalMode, chosen.value, save)
        if (said !== null) {
          error.value = said
          draft.value = message
          return
        }
        await navigate()
        release()
        await sendMessage()
      })
    const lists = listsWithLastPick('claude')
    const handing = createAttachmentBook().handing(NEW_CONVERSATION)
    const m = mount(
      defineComponent({
        setup: () => () =>
          h(NewConversation, {
            busy: guard.busy.value || creating.value,
            error: error.value,

            draft: draft.value,
            recent: [],
            defaultProvider: 'claude',
            defaultApprovalMode: chosen.value ? 'auto' : 'ask',
            approvalDefaultChosen: chosen.value,
            capabilities: CAPABILITY_FIXTURE,
            choices: NO_LAUNCH_CHOICES,
            lists,
            handing,
            onStart: start,
            'onUpdate:draft': (text: string) => {
              draft.value = text
            },
          }),
      }),
      {},
      { width: 1180, height: 1000 },
    )
    await settle()
    m.q('choose-auto').click()
    await settle()
    const send = m.q('send-prompt') as HTMLButtonElement
    const field = m.host.querySelector('textarea')!
    send.click()
    await settle()
    expect(creating.value).toBe(false)
    expect(guard.busy.value).toBe(true)
    expect(send.disabled).toBe(true)
    expect((m.q('choose-ask') as HTMLButtonElement).disabled).toBe(true)
    send.click()
    field.dispatchEvent(
      new KeyboardEvent('keydown', {
        key: 'Enter',
        metaKey: true,
        ctrlKey: true,
        bubbles: true,
      }),
    )
    // Also reject a second event before Vue has propagated a busy prop.
    await start({ provider: 'claude', profileId: 'default', approvalMode: 'ask' }, 'Second send')
    await settle()
    expect(create).toHaveBeenCalledTimes(1)
    expect(save).toHaveBeenCalledExactlyOnceWith('auto')
    expect(navigate).not.toHaveBeenCalled()
    finishSave(refusal)
    await settle()
    if (refusal !== null) {
      expect(guard.busy.value).toBe(false)
      expect(navigated.value).toBe(false)
      expect(field.value).toBe('Write a bakery menu.')
      expect(m.q('choose-auto').getAttribute('aria-pressed')).toBe('true')
      expect(send.disabled).toBe(false)
      expect(sendMessage).not.toHaveBeenCalled()
      assertDrawn(m.q('first-approval-description'), 'retained Auto choice')
    } else {
      expect(guard.busy.value).toBe(true)
      expect(send.disabled).toBe(true)
      expect(navigate).toHaveBeenCalledTimes(1)
      finishNavigation()
      await settle()
      expect(navigated.value).toBe(true)
      expect(guard.busy.value).toBe(false)
      expect(sendMessage).toHaveBeenCalledTimes(1)
      // The first message acknowledgment is still unresolved when another launch starts.
      draft.value = 'Write a second menu.'
      await settle()
      expect(send.disabled).toBe(false)
      send.click()
      await settle()
      expect(create).toHaveBeenCalledTimes(2)
      expect(navigate).toHaveBeenCalledTimes(2)
      expect(guard.busy.value).toBe(true)
      finishSends[0]!()
      await settle()
      expect(guard.busy.value).toBe(true)
      expect(send.disabled).toBe(true)
      finishNavigation()
      await settle()
      expect(guard.busy.value).toBe(false)
      expect(sendMessage).toHaveBeenCalledTimes(2)
      finishSends[1]!()
      await settle()
    }
    expect(save).toHaveBeenCalledTimes(1)
  },
)
