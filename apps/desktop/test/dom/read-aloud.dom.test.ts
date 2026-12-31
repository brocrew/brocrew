import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { defineComponent, h, nextTick, ref } from 'vue'
import AssistantMessage from '../../src/renderer/src/components/AssistantMessage.vue'
import ConversationPane from '../../src/renderer/src/components/ConversationPane.vue'
import { provideReadAloud } from '../../src/renderer/src/composables/useReadAloud'
import type { AssistantItem } from '../../src/renderer/src/lib/transcript'
import { applyEvent, createTranscript } from '../../src/renderer/src/lib/transcript'
import type { TranscriptEvent } from '../../src/shared/conversation-events'
import type { SpeakingPhase, SpeakingState, SpokenResult } from '../../src/shared/speaking'
import { useVoiceInput } from '../../src/renderer/src/lib/voice-input'
import type { VoiceBridge, VoiceResult, VoiceState } from '../../src/shared/voice'
import { deferred } from '../helpers/test-timing'
import { mount, paneProps, record, unmountAll } from './harness'

const VOICE = { id: 'fictional-voice', name: 'Fictional Voice', note: 'Text goes to a service.' }
const nobody: SpeakingState = { chosen: null, plugins: [], decided: false }

/** The computer's own voice, which says what it was given and ends when it is told to. */
function ownVoice() {
  const said: {
    text: string
    lang: string
    onstart?(): void
    onend?(): void
    onerror?(event: { error: string }): void
  }[] = []
  vi.stubGlobal(
    'SpeechSynthesisUtterance',
    class {
      lang = ''
      constructor(readonly text: string) {}
    },
  )
  const cancel = vi.fn()
  vi.stubGlobal('speechSynthesis', { speak: (one: (typeof said)[0]) => said.push(one), cancel })
  return { said, cancel }
}
function plugins(state: SpeakingState) {
  const now = { state }
  const readings: { text: string; agent: unknown; id: string; end(result: SpokenResult): void }[] =
    []
  let hear: (id: string, phase: SpeakingPhase) => void = () => {}
  let changed = (): void => {}
  const client = {
    read: vi.fn(async () => now.state),
    choose: vi.fn(async (id: string | null) => {
      now.state = { ...now.state, chosen: id ? VOICE : null, decided: true }
      return now.state
    }),
    onChanged: (listener: () => void) => {
      changed = listener
      return () => {}
    },
    speak: vi.fn(
      (id: string, _plugin: string, text: string, agent: unknown) =>
        new Promise<SpokenResult>((end) => readings.push({ id, text, agent, end })),
    ),
    onPhase: (listener: typeof hear) => {
      hear = listener
      return () => {}
    },
    stop: vi.fn(async (id: string) => {
      readings.find((one) => one.id === id)?.end({ ok: false, error: null })
    }),
  }
  vi.stubGlobal('api', { ...window.api, speaking: client })
  return {
    client,
    readings,
    phase: (id: string, phase: SpeakingPhase) => hear(id, phase),
    quietlyTo(state: SpeakingState) {
      now.state = state
    },
    async turnsTo(state: SpeakingState) {
      now.state = state
      changed()
      await settled()
    },
  }
}
const settled = async () => {
  for (let i = 0; i < 16; i++) await nextTick()
}
function conversation(...items: AssistantItem[]) {
  const Pane = defineComponent(() => {
    provideReadAloud(
      () => ({ sessionId: 'fictional-session', meta: { profileId: 'Baker' } }),
      ref('Mira'),
    )
    return () => items.map((item) => h(AssistantMessage, { item: { ...item, at: 1000 } as never }))
  })
  return mount(Pane, {}, { width: 900, height: 700 })
}
const words = (text: string, more: Partial<AssistantItem> = {}): AssistantItem => ({
  kind: 'assistant',
  id: `fictional-${text}`,
  text,
  streaming: false,
  endsTurn: true,
  ...more,
})
const buttons = () => [...document.querySelectorAll<HTMLButtonElement>('[data-cy="read-aloud"]')]
const says = () => buttons().map((one) => one.textContent!.trim())

beforeEach(() => vi.spyOn(console, 'warn').mockImplementation(() => {}))
afterEach(() => {
  unmountAll()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

it('knows the words a turn ended with, whoever they are for', () => {
  const state = createTranscript()
  const events: TranscriptEvent[] = [
    { type: 'user_turn', text: 'Fictional question', humanInitiated: false },
    { type: 'assistant_message', text: 'I look first.' },
    { type: 'tool_call', callId: 'one', name: 'Read', input: {} } as never,
    { type: 'tool_result', callId: 'one', output: 'fictional', isError: false } as never,
    { type: 'assistant_message', text: 'It opens at eight.' },
    { type: 'turn', state: 'completed' },
    { type: 'user_turn', text: 'Once more', humanInitiated: false },
    { type: 'assistant_message', text: 'I look again.' },
    { type: 'tool_call', callId: 'two', name: 'Read', input: {} } as never,
    { type: 'turn', state: 'interrupted' },
    { type: 'user_turn', text: 'And tomorrow?', humanInitiated: false },
    { type: 'assistant_message', text: 'I look there too.', messageId: 'm-1' },
    { type: 'tool_call', callId: 'three', name: 'Read', input: {} } as never,
    { type: 'assistant_message', text: 'It opens at nine.', messageId: 'm-2' },
    { type: 'tool_call', callId: 'four', name: 'Note', input: {} } as never,
    { type: 'tool_result', callId: 'four', output: 'fictional', isError: false } as never,
    // The answer is marked once the turn has ended without another word.
    { type: 'assistant_message', text: 'It opens at nine.', messageId: 'm-2', phase: 'final' },
    { type: 'turn', state: 'completed' },
  ]
  events.forEach((event, ordinal) => applyEvent(state, event, 1000 + ordinal, ordinal))
  const ends = state.items.flatMap((one) =>
    one.kind === 'assistant' && one.endsTurn ? [one.text] : [],
  )
  expect(ends).toEqual(['It opens at eight.', 'It opens at nine.'])
})

it('is there on the text that ends a turn, and nowhere else', async () => {
  ownVoice()
  plugins(nobody)
  conversation(
    words('The middle.', { endsTurn: undefined }),
    words('The end.'),
    words('```\nonly code\n```'),
  )
  await settled()
  expect(says()).toEqual(['Read aloud'])
})

it('asks main again with each conversation that is opened', async () => {
  const p = plugins(nobody)
  conversation(words('One.'))
  await settled()
  p.quietlyTo({ chosen: VOICE, plugins: [VOICE], decided: true })
  conversation(words('Two.'))
  await settled()
  expect(p.client.read).toHaveBeenCalledTimes(2)
})

it('is not there where the window has no way to the sound', async () => {
  ownVoice()
  conversation(words('The end.'))
  await settled()
  expect(says()).toEqual([])
})

it('reads with the computer’s own voice, without code and tables, and stops', async () => {
  const { said, cancel } = ownVoice()
  plugins(nobody)
  conversation(
    words(
      '# Bread\n\nIt **rises** in `one` hour.\n\n```\nbake()\n```\n\n| a | b |\n|---|---|\n| 1 | 2 |\n\n- خبز طازج\n',
    ),
  )
  await settled()
  buttons()[0]!.click()
  await settled()
  // The newest text ends whatever another window reads, and hands over one part at a time.
  expect(cancel).toHaveBeenCalledOnce()
  const handed = () => said.map(({ text, lang }) => [text, lang])
  expect(handed()).toEqual([['Bread', '']])
  expect(says()).toEqual(['Stop'])
  said[0]!.onstart!()
  await settled()
  expect(buttons()[0]!.className).toContain('sounding')
  said[0]!.onend!()
  await settled()
  expect(handed().slice(1)).toEqual([['It rises in one hour.', '']])
  said[1]!.onend!()
  await settled()
  expect(handed().slice(2)).toEqual([['خبز طازج', '']])
  buttons()[0]!.click()
  await settled()
  expect(cancel).toHaveBeenCalledTimes(2)
  expect(says()).toEqual(['Read aloud'])
  buttons()[0]!.click()
  await settled()
  // The ended voice reports itself late: it must not end the next text.
  said[2]!.onerror!({ error: 'interrupted' })
  await settled()
  expect(says()).toEqual(['Stop'])
  // Another window's text ends this one, quietly.
  said[3]!.onerror!({ error: 'interrupted' })
  await settled()
  expect(says()).toEqual(['Read aloud'])
  expect(document.querySelector('[data-cy="read-aloud-why"]')).toBeNull()
  expect(cancel).toHaveBeenCalledTimes(3)
  buttons()[0]!.click()
  await settled()
  said[4]!.onerror!({ error: 'audio-hardware' })
  await settled()
  expect(document.querySelector('[data-cy="read-aloud-why"]')?.textContent).toContain(
    'sound settings',
  )
})

it('reads through the chosen plugin in the agent’s name, and says whom it waits for', async () => {
  const p = plugins({ chosen: VOICE, plugins: [VOICE], decided: true })
  conversation(words('First.\n\nThen more.'))
  await settled()
  buttons()[0]!.click()
  await settled()
  const [reading] = p.readings
  expect(reading).toMatchObject({
    text: 'First.\n\nThen more.',
    agent: { slug: 'baker', name: 'Mira' },
  })
  const waits = () => document.querySelector('[data-cy="read-aloud-waits"]')?.textContent
  expect(waits()).toBeUndefined()
  p.phase(reading!.id, 'waiting')
  await settled()
  expect(waits()).toBe('Waiting for an agent to finish speaking')
  p.phase(reading!.id, 'playing')
  await settled()
  expect(waits()).toBeUndefined()
  reading!.end({ ok: true })
  await settled()
  expect(says()).toEqual(['Read aloud'])
})

it.each([
  [{ ok: false, error: 'Add your fictional key.' }, 'Add your fictional key.'],
  [{ ok: false, error: null }, 'Fictional Voice didn’t answer. Try again.'],
  [{ ok: false, error: null, off: true }, 'Fictional Voice isn’t running. See Settings → Plugins.'],
] as const)('says why it did not work, and reads with no other voice', async (result, why) => {
  const { said } = ownVoice()
  const p = plugins({ chosen: VOICE, plugins: [VOICE], decided: true })
  conversation(words('The end.'))
  await settled()
  buttons()[0]!.click()
  await settled()
  p.readings[0]!.end(result)
  await settled()
  const shown = () => document.querySelector('[data-cy="read-aloud-why"]')?.textContent?.trim()
  expect(shown()).toBe(why)
  expect(said).toEqual([])
  buttons()[0]!.click()
  await settled()
  expect(shown()).toBeUndefined()
  expect(p.readings).toHaveLength(2)
  p.readings[1]!.end({ ok: true })
  await settled()
})

it('reads with whom another BroCrew on this computer has chosen meanwhile', async () => {
  const { said } = ownVoice()
  const p = plugins({ chosen: VOICE, plugins: [VOICE], decided: true })
  conversation(words('The end.'))
  await settled()
  // Nobody tells this window of it.
  p.quietlyTo({ chosen: null, plugins: [VOICE], decided: true })
  buttons()[0]!.click()
  await settled()
  expect(p.client.speak).not.toHaveBeenCalled()
  expect(said.map(({ text }) => text)).toEqual(['The end.'])
  said[0]!.onend!()
  await settled()
})

it('waits for the newest choice when main tells of a change before it has answered', async () => {
  const { said } = ownVoice()
  const chosen: SpeakingState = { chosen: VOICE, plugins: [VOICE], decided: true }
  const p = plugins(chosen)
  conversation(words('The end.'))
  await settled()
  const answers: ((state: SpeakingState) => void)[] = []
  p.client.read.mockImplementation(() => new Promise((resolve) => answers.push(resolve)))
  buttons()[0]!.click()
  await settled()
  await p.turnsTo(nobody)
  answers[0]!(chosen)
  await settled()
  expect(p.client.speak).not.toHaveBeenCalled()
  answers[1]!({ ...chosen, chosen: null })
  await settled()
  expect(p.client.speak).not.toHaveBeenCalled()
  expect(said.map(({ text }) => text)).toEqual(['The end.'])
  said[0]!.onend!()
  await settled()
})

it('ends the first text when another one is pressed, before the second begins', async () => {
  const p = plugins({ chosen: VOICE, plugins: [VOICE], decided: true })
  let ended = (): void => {}
  p.client.stop.mockImplementation(async (id) => {
    ended = () => p.readings.find((one) => one.id === id)!.end({ ok: false, error: null })
  })
  conversation(words('One.'), words('Two.'))
  await settled()
  buttons()[0]!.click()
  await settled()
  buttons()[1]!.click()
  await settled()
  expect(says()).toEqual(['Read aloud', 'Stop'])
  expect(p.readings.map(({ text }) => text)).toEqual(['One.'])
  ended()
  await settled()
  expect(p.readings.map(({ text }) => text)).toEqual(['One.', 'Two.'])
  expect(says()).toEqual(['Read aloud', 'Stop'])
  expect(document.querySelector('[data-cy="read-aloud-why"]')).toBeNull()
  p.readings[1]!.end({ ok: true })
  await settled()
  expect(says()).toEqual(['Read aloud', 'Read aloud'])
})

/** A message box's microphone; `before` runs as it is about to open. */
function microphone(before: () => void) {
  let end!: (result: VoiceResult) => void
  let news!: (state: VoiceState) => void
  let id = ''
  const bridge: VoiceBridge = {
    supported: true,
    start: (token) => {
      id = token
      before()
      return new Promise((resolve) => (end = resolve))
    },
    stop: async () => {},
    cancel: async () => {},
    openSettings: async () => {},
    onState(next) {
      news = next
      return () => {}
    },
  }
  let voice!: ReturnType<typeof useVoiceInput>
  const box = {}
  mount(
    defineComponent(() => {
      voice = useVoiceInput({
        bridge: () => bridge,
        draft: ref(''),
        identity: () => box,
        allowed: () => true,
      })
      return () => null
    }),
    {},
  )
  return {
    voice,
    listens: () => news({ id, phase: 'listening' }),
    end: () => end({ ok: true, text: 'x' }),
  }
}

it.each(['the computer’s own voice', 'a plugin'])(
  'is quiet before a microphone of this window opens, and as long as that is open: %s',
  async (who) => {
    const own = ownVoice()
    const isPlugin = who === 'a plugin'
    const p = plugins(isPlugin ? { chosen: VOICE, plugins: [VOICE], decided: true } : nobody)
    const ends = isPlugin ? p.client.stop : own.cancel
    conversation(words('One.'), words('Two.'))
    let endedBefore = 0
    const mic = microphone(() => (endedBefore = ends.mock.calls.length))
    await settled()
    buttons()[0]!.click()
    await settled()
    expect(says()).toEqual(['Stop', 'Read aloud'])
    const already = ends.mock.calls.length
    void mic.voice.start()
    expect(endedBefore).toBe(already + 1)
    await settled()
    mic.listens()
    await settled()
    expect(says()).toEqual(['Read aloud', 'Read aloud'])
    expect(buttons().map((one) => one.disabled)).toEqual([true, true])
    mic.voice.stop()
    await settled()
    expect(buttons().map((one) => one.disabled)).toEqual([false, false])
    mic.end()
    await settled()
    expect(document.querySelector('[data-cy="read-aloud-why"]')).toBeNull()
  },
)

const menu = () => document.querySelector<HTMLElement>('[data-cy="speaking-menu"]')
const arrows = () => [...document.querySelectorAll<HTMLElement>('[data-cy="speaking-who"]')]
const marked = () =>
  [...document.querySelectorAll('[data-cy^="speaking-choose-"]')]
    .filter((one) => one.ariaPressed === 'true')
    .map((one) => (one as HTMLElement).dataset.cy!.replace('speaking-choose-', ''))
const TWO_ANSWERS = [
  { type: 'user_turn', text: 'Fictional question', humanInitiated: true },
  { type: 'assistant_message', text: 'First fictional answer.' },
  { type: 'turn', state: 'completed' },
  { type: 'user_turn', text: 'Another fictional question', humanInitiated: true },
  { type: 'assistant_message', text: 'Second fictional answer.' },
  { type: 'turn', state: 'completed' },
  { type: 'status', state: 'idle' },
] as TranscriptEvent[]
function wholeConversation(events = TWO_ANSWERS, box = { width: 900, height: 700 }) {
  const props = paneProps({ record: record(events), drawerOpen: false })
  return mount(ConversationPane, props, box)
}

it('offers who reads aloud beside the newest answer, only while there is a choice', async () => {
  const p = plugins(nobody)
  const m = wholeConversation()
  await expect.poll(says).toEqual(['Read aloud', 'Read aloud'])
  expect(arrows()).toHaveLength(0)
  await p.turnsTo({ chosen: null, plugins: [VOICE], decided: false })
  expect(arrows()).toHaveLength(1)
  const answers = m.all('assistant-markdown').map((one) => one.closest('article')!)
  expect(answers.at(-1)!.contains(arrows()[0]!)).toBe(true)
  expect(arrows()[0]!.ariaLabel).toBe('Who reads aloud: nothing chosen yet')

  const reads = p.client.read.mock.calls.length
  arrows()[0]!.click()
  await expect.poll(() => menu()!.matches(':popover-open')).toBe(true)
  // Opening it asks again who there is.
  await expect.poll(() => p.client.read.mock.calls.length).toBe(reads + 1)
  expect(marked()).toEqual([])
  expect(menu()!.textContent).toContain('for agents that speak to you')
  expect(menu()!.textContent).toContain(
    'Agents can’t speak. In every workspace, the assistant too.',
  )
  expect(menu()!.textContent).toContain(VOICE.note)

  document.querySelector<HTMLElement>(`[data-cy="speaking-choose-${VOICE.id}"]`)!.click()
  await settled()
  expect(p.client.choose).toHaveBeenLastCalledWith(VOICE.id)
  expect(marked()).toEqual([VOICE.id])
  expect(menu()!.matches(':popover-open')).toBe(false)
  document.querySelector<HTMLElement>('[data-cy="speaking-choose-own"]')!.click()
  await settled()
  expect(p.client.choose).toHaveBeenLastCalledWith(null)
  expect(marked()).toEqual(['own'])

  await p.turnsTo({ chosen: null, plugins: [], decided: true })
  expect(arrows()).toHaveLength(0)
})

it('lets the saved plugin read or return its own reason even when the picker says it needs setup', async () => {
  const { said } = ownVoice()
  const reason = 'Choose a fictional voice first.'
  const p = plugins({
    chosen: { ...VOICE, unavailable: reason },
    plugins: [{ ...VOICE, unavailable: reason }],
    decided: true,
  })
  wholeConversation()
  await expect.poll(() => arrows().length).toBe(1)
  arrows()[0]!.click()
  await expect.poll(isOpen).toBe(true)
  await expect.poll(() => menu()?.textContent).toContain(reason)
  expect(menu()!.querySelector(`[data-cy="speaking-choose-${VOICE.id}"]`)).toBeNull()
  expect(marked()).toEqual([])
  buttons().at(-1)!.click()
  await expect.poll(() => p.readings.length).toBe(1)
  expect(p.client.speak.mock.calls[0]?.[1]).toBe(VOICE.id)
  p.readings[0]!.end({ ok: true })
  await settled()
  expect(document.querySelector('[data-cy="read-aloud-why"]')).toBeNull()

  const actionReason = 'Set up the fictional voice for this agent.'
  buttons().at(-1)!.click()
  await expect.poll(() => p.readings.length).toBe(2)
  p.readings[1]!.end({ ok: false, error: actionReason })
  await expect
    .poll(() => document.querySelector('[data-cy="read-aloud-why"]')?.textContent)
    .toContain(actionReason)
  expect(said).toEqual([])
  expect(p.client.choose).not.toHaveBeenCalled()
})

it('can check again beside Read aloud when every plugin needs setup and there is no own voice', async () => {
  vi.stubGlobal('speechSynthesis', undefined)
  const p = plugins({
    ...nobody,
    plugins: [{ ...VOICE, unavailable: 'Finish the fictional setup.' }],
  })
  wholeConversation()
  await expect.poll(arrows).toHaveLength(1)
  arrows()[0]!.click()
  await expect.poll(isOpen).toBe(true)
  await expect.poll(() => menu()?.textContent).toContain('Open Plugins')
  expect(menu()?.querySelector('[data-cy="speaking-choose-own"]')).toBeNull()
  expect(p.client.choose).not.toHaveBeenCalled()

  menu()?.hidePopover()
  p.quietlyTo({ ...nobody, plugins: [VOICE] })
  arrows()[0]!.click()
  await expect.poll(isOpen).toBe(true)
  await expect.poll(() => menu()?.textContent).toContain(VOICE.name)
  expect(menu()?.querySelector('[data-cy="speaking-choose-own"]')).toBeNull()
})

const isOpen = () => menu()?.matches(':popover-open') === true
const chooses = async (one: string) => {
  const option = () => document.querySelector<HTMLElement>(`[data-cy="speaking-choose-${one}"]`)
  await expect.poll(option).not.toBeNull()
  option()!.click()
  await settled()
}

it.each(['a plugin', 'only the computer'] as const)(
  'waits for the first plugin list when it has %s',
  async (who) => {
    const { said } = ownVoice()
    let state: SpeakingState = { ...nobody, plugins: null }
    const p = plugins(state)
    const { readings } = p
    const discovery = deferred<SpeakingState>()
    const read = p.client.read.getMockImplementation()!
    p.client.read.mockImplementation(async (fresh?: true) => (fresh ? discovery.promise : state))
    wholeConversation()
    await settled()

    buttons().at(-1)!.click()
    await settled()
    expect(said, 'the native voice must wait for the first list').toEqual([])
    expect(p.client.speak).not.toHaveBeenCalled()
    expect(p.client.read).toHaveBeenCalledWith(true)
    expect(isOpen()).toBe(false)

    state = { ...nobody, plugins: who === 'a plugin' ? [VOICE] : [] }
    p.quietlyTo(state)
    p.client.read.mockImplementation(read)
    discovery.resolve(state)
    if (who === 'only the computer') {
      await expect.poll(() => said.map(({ text }) => text)).toEqual(['Second fictional answer.'])
      expect(isOpen()).toBe(false)
      expect(p.client.choose).not.toHaveBeenCalled()
      said[0]!.onend!()
      await settled()
      return
    }

    await expect.poll(isOpen).toBe(true)
    expect(said).toEqual([])
    await chooses(VOICE.id)
    await expect.poll(() => readings.map(({ text }) => text)).toEqual(['Second fictional answer.'])
    readings[0]!.end({ ok: true })
    await settled()

    buttons()[0]!.click()
    await expect.poll(() => readings[1]?.text).toBe('First fictional answer.')
    expect(isOpen()).toBe(false)
    expect(said).toEqual([])
    readings[1]!.end({ ok: true })
    await settled()
  },
)

it.each([
  ['the newest answer', 1, 'Second fictional answer.'],
  ['an older one, which has no arrow', 0, 'First fictional answer.'],
])('has a person choose at the first press beside %s, and then reads it', async (_, at, text) => {
  const { said } = ownVoice()
  const p = plugins({ chosen: null, plugins: [VOICE], decided: false })
  wholeConversation()
  await expect.poll(arrows).toHaveLength(1)
  buttons()[at]!.click()
  await expect.poll(isOpen).toBe(true)
  expect(says(), 'nothing is read yet').toEqual(['Read aloud', 'Read aloud'])
  expect(p.client.speak).not.toHaveBeenCalled()
  const [button, there] = [buttons()[at]!, menu()!].map((one) => one.getBoundingClientRect())
  expect(Math.abs(there!.right - button!.right), 'it hangs from that button').toBeLessThan(60)

  await chooses(VOICE.id)
  expect(isOpen()).toBe(false)
  expect(p.client.choose.mock.calls).toEqual([[VOICE.id]])
  expect(p.readings.map((one) => one.text)).toEqual([text])
  expect(says()[at]).toBe('Stop')
  p.readings[0]!.end({ ok: true })
  await settled()

  // From then on the choice counts.
  buttons()[1 - at]!.click()
  await settled()
  expect(isOpen()).toBe(false)
  expect(p.readings).toHaveLength(2)
  p.readings[1]!.end({ ok: true })
  await settled()
  expect(said).toEqual([])
})

it('reads with the computer’s own voice once that is chosen at the first press', async () => {
  const { said } = ownVoice()
  const p = plugins({ chosen: null, plugins: [VOICE], decided: false })
  wholeConversation()
  await expect.poll(arrows).toHaveLength(1)
  buttons().at(-1)!.click()
  await expect.poll(isOpen).toBe(true)
  await chooses('own')
  expect(p.client.choose.mock.calls).toEqual([[null]])
  expect(said.map((one) => one.text)).toEqual(['Second fictional answer.'])
  said[0]!.onend!()
  await settled()
})

it('reads nothing where the menu was left, or opened with the arrow', async () => {
  ownVoice()
  const p = plugins({ chosen: null, plugins: [VOICE], decided: false })
  wholeConversation()
  await expect.poll(arrows).toHaveLength(1)
  buttons().at(-1)!.click()
  await expect.poll(isOpen).toBe(true)
  menu()!.hidePopover()
  await settled()
  expect(p.client.choose).not.toHaveBeenCalled()
  arrows()[0]!.click()
  await expect.poll(isOpen).toBe(true)
  await chooses(VOICE.id)
  expect(p.client.choose).toHaveBeenCalledOnce()
  expect(p.client.speak).not.toHaveBeenCalled()
})

it('has a person choose also where a plugin that speaks came just before the press', async () => {
  const { said } = ownVoice()
  const p = plugins(nobody)
  wholeConversation()
  await expect.poll(says).toHaveLength(2)
  // Nobody tells this window of it.
  p.quietlyTo({ chosen: null, plugins: [VOICE], decided: false })
  buttons()[0]!.click()
  await expect.poll(isOpen).toBe(true)
  expect(says()).toEqual(['Read aloud', 'Read aloud'])
  expect(said).toEqual([])
})

it('lets a person leave a plugin that does not answer, while no plugin is known', async () => {
  const own = ownVoice()
  plugins({ chosen: VOICE, plugins: null, decided: true })
  wholeConversation()
  await expect.poll(arrows).toHaveLength(1)
  expect(marked()).toEqual([])
  await chooses('own')
  await settled()
  buttons().at(-1)!.click()
  await settled()
  expect(own.said.map(({ text }) => text)).toEqual(['Second fictional answer.'])
  own.said[0]!.onend!()
  await settled()
})

it('only offers the plugin when a saved computer voice cannot play', async () => {
  vi.stubGlobal('speechSynthesis', undefined)
  const p = plugins(nobody)
  wholeConversation()
  await settled()
  expect(buttons()).toHaveLength(0)
  await p.turnsTo({ chosen: null, plugins: [VOICE], decided: true })
  expect(arrows()).toHaveLength(1)
  buttons().at(-1)!.click()
  await expect.poll(isOpen).toBe(true)
  expect(menu()?.querySelector('[data-cy="speaking-choose-own"]')).toBeNull()
  expect(p.client.choose).not.toHaveBeenCalled()
  expect(p.readings).toEqual([])
  await chooses(VOICE.id)
  expect(p.readings.map(({ text }) => text)).toEqual(['Second fictional answer.'])
  p.readings[0]!.end({ ok: true })
  await settled()
})

it('keeps the arrow at the last finished answer while the next one is written', async () => {
  plugins({ chosen: VOICE, plugins: [VOICE], decided: true })
  const events = [
    ...TWO_ANSWERS.slice(0, 4),
    { type: 'text_delta', text: 'Half a fictional' },
  ] as TranscriptEvent[]
  const m = wholeConversation(events)
  await expect.poll(arrows).toHaveLength(1)
  expect(m.all('assistant-markdown')[0]!.closest('article')!.contains(arrows()[0]!)).toBe(true)
})

it('opens the menu whole also at the head of a long answer near the top', async () => {
  const wordy = { ...VOICE, note: VOICE.note.repeat(6) }
  plugins({ chosen: wordy, plugins: [wordy], decided: true })
  const long = { type: 'assistant_message', text: 'A fictional line.\n\n'.repeat(60) }
  const events = [TWO_ANSWERS[0]!, long, TWO_ANSWERS[2]!] as TranscriptEvent[]
  const m = wholeConversation(events, { width: 400, height: 700 })
  await expect.poll(arrows).toHaveLength(1)
  m.all('assistant-markdown')[0]!.closest('article')!.scrollIntoView({ block: 'start' })
  await settled()
  arrows()[0]!.click()
  await expect.poll(() => menu()!.matches(':popover-open')).toBe(true)
  const at = menu()!.getBoundingClientRect(),
    button = arrows()[0]!.getBoundingClientRect()
  expect(button.top, 'the case: no room for it above').toBeLessThan(menu()!.scrollHeight)
  expect(menu()!.scrollHeight, 'it is squeezed').toBeLessThanOrEqual(menu()!.clientHeight)
  expect(at.top).toBeGreaterThanOrEqual(button.bottom)
  expect(at.bottom).toBeLessThanOrEqual(window.innerHeight)
  expect(at.left).toBeGreaterThanOrEqual(0)
  expect(at.right).toBeLessThanOrEqual(window.innerWidth)
})
