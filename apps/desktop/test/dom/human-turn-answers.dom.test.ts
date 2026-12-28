import type { TranscriptEvent } from '../../src/shared/conversation-events'
import { afterEach, describe, expect, it } from 'vitest'
import { defineComponent, h, nextTick, reactive, ref, shallowRef, type Component } from 'vue'
import AgentInputPopup from '../../src/renderer/src/components/AgentInputPopup.vue'
import AgentCard from '../../src/renderer/src/components/AgentCard.vue'
import UserMessage from '../../src/renderer/src/components/UserMessage.vue'
import AssistantMessage from '../../src/renderer/src/components/AssistantMessage.vue'
import HumanAnswerDialog from '../../src/renderer/src/components/HumanAnswerDialog.vue'
import { applyTheme } from '../../src/renderer/src/lib/apply-theme'
import { resolveTheme, type Theme } from '../../src/shared/themes/theme'
import { validateTheme } from '../../src/shared/themes/validate'
import DEFINED from '../../resources/themes/defined/theme.json'
import CREW_NIGHT from '../../resources/themes/crew-night/theme.json'
import BROCREW from '../../resources/themes/brocrew/theme.json'
import SYNTHWAVE from '../../resources/themes/synthwave/theme.json'
import { facetsOfState } from '../../src/renderer/src/lib/agent-state'
import { sessionPanel } from '../../src/renderer/src/lib/session-panel'
import { applyEvent, createTranscript } from '../../src/renderer/src/lib/transcript'

import { mount, unmountAll, contrast, type Rgba } from './harness'
import { givenAnswer } from './what-this-agent-was-given.fixture'

const canvas = document.createElement('canvas')
canvas.width = 1
canvas.height = 1
const pixels = canvas.getContext('2d', { willReadFrequently: true })!

function color(value: string): Rgba {
  expect(CSS.supports('color', value), value).toBe(true)
  pixels.clearRect(0, 0, 1, 1)
  pixels.fillStyle = value
  pixels.fillRect(0, 0, 1, 1)
  const rgba = pixels.getImageData(0, 0, 1, 1).data
  return [rgba[0]!, rgba[1]!, rgba[2]!, rgba[3]! / 255]
}

/** Composite the flat surfaces; canvas resolves derived oklab tokens too. */
function paintedBackground(element: Element): Rgba {
  const layers: string[] = []
  for (let node: Element | null = element; node !== null; node = node.parentElement) {
    const style = getComputedStyle(node)
    for (const image of style.backgroundImage.split(',')) expect(image.trim()).toBe('none')
    layers.push(style.backgroundColor)
    if (color(style.backgroundColor)[3] === 1) break
  }
  pixels.clearRect(0, 0, 1, 1)
  pixels.fillStyle = '#fff'
  pixels.fillRect(0, 0, 1, 1)
  for (const layer of layers.reverse()) {
    pixels.fillStyle = layer
    pixels.fillRect(0, 0, 1, 1)
  }
  const paper = pixels.getImageData(0, 0, 1, 1).data
  return [paper[0]!, paper[1]!, paper[2]!, paper[3]! / 255]
}

function readableContrast(element: Element): number {
  return contrast(color(getComputedStyle(element).color), paintedBackground(element))
}

afterEach(() => {
  unmountAll()
  applyTheme(null)
  delete (window as { api?: unknown }).api
})
function stateOf(events: TranscriptEvent[]) {
  const state = reactive(createTranscript())
  events.forEach((event, ordinal) => applyEvent(state, event, 1000 + ordinal, ordinal))
  return state
}
const first: TranscriptEvent[] = [
  { type: 'user_turn', text: 'My **human prompt**\n\n`detail`', humanInitiated: true },
  { type: 'assistant_message', text: 'Working', phase: 'commentary' },
  {
    type: 'assistant_message',
    text: '## Human answer\n\n- Item\n\n[Recipe notes](https://example.org/recipes)\n\n```js\nconst ok = true\n```\n\n<script>bad()</script>',
    phase: 'final',
  },
  { type: 'turn', state: 'completed' },
  {
    type: 'user_turn',
    text: 'Agent update',
    attribution: 'app_authored',
    relayedFrom: 'sess_other',
  },
  { type: 'assistant_message', text: 'Later app answer', phase: 'final' },
  { type: 'turn', state: 'completed' },
]

describe('human final answer surfaces', () => {
  it('opens the matching full prompt and final Markdown, keeps the popup paired, and closes with Escape', async () => {
    const state = stateOf(first)
    const navigated: string[] = []
    const host = defineComponent({
      setup: () => () =>
        h(AgentCard as Component, {
          state,
          fromPane: { shown: state },
          panel: sessionPanel(state),
          canOpen: true,
          facets: facetsOfState({ is: 'idle' }),

          conversation: 's',
          who: 'Fictional agent',
          onNavigate: (id: string) => navigated.push(id),
        }),
    })
    const m = mount(host, {}, { width: 360, height: 900 })
    expect(m.q('card-human-answer').textContent?.trim()).toBe('Answer to you')
    m.q('card-human-answer').focus()
    m.q('card-human-answer').click()
    await nextTick()
    await nextTick()
    expect(m.q('human-answer-dialog').contains(document.activeElement)).toBe(true)
    expect(m.q('human-answer-prompt').querySelector('strong')?.textContent).toBe('human prompt')
    expect(m.q('human-answer-final').querySelector('h2')?.textContent).toBe('Human answer')
    expect(m.q('human-answer-final').querySelector('pre code')?.textContent).toContain(
      'const ok = true',
    )
    expect(m.q('human-answer-final').querySelector('script')).toBeNull()
    expect(m.q('human-answer-final').textContent).not.toContain('Later app answer')
    applyEvent(state, { type: 'user_turn', text: 'Second question', humanInitiated: true }, 2000, 7)
    applyEvent(state, { type: 'assistant_message', text: 'Second answer', phase: 'final' }, 2001, 8)
    await nextTick()
    expect(m.q('human-answer-prompt').textContent).toContain('human prompt')
    expect(m.q('human-answer-final').textContent).not.toContain('Second answer')
    expect(navigated).toEqual([])
    document.activeElement?.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }),
    )
    await nextTick()
    expect(m.all('human-answer-dialog')).toHaveLength(0)
    expect(document.activeElement).toBe(m.q('card-human-answer'))
  })

  it('has the whole answer to read without a press, a long one in its own few lines', async () => {
    const state = stateOf(first)
    const m = mount(
      AgentCard,
      {
        state,
        fromPane: { shown: state },
        panel: sessionPanel(state),
        canOpen: true,
        facets: facetsOfState({ is: 'idle' }),
        conversation: 's',
      },
      { width: 360, height: 900 },
    )
    const words = () => m.q('card-latest-words')
    expect(words().querySelector('h2')?.textContent).toBe('Human answer')
    expect(words().textContent).toContain('const ok = true')
    expect(words().querySelector('script')).toBeNull()
    expect(m.all('human-answer-dialog')).toHaveLength(0)
    const strip = m.q('card-run').getBoundingClientRect().top

    applyEvent(state, { type: 'user_turn', text: 'And in full?', humanInitiated: true }, 3000, 9)
    applyEvent(
      state,
      { type: 'assistant_message', text: 'One more line.\n\n'.repeat(60), phase: 'final' },
      3001,
      10,
    )
    await nextTick()
    expect(words().scrollHeight).toBeGreaterThan(words().clientHeight)
    expect(words().clientHeight).toBeLessThanOrEqual(150)
    expect(m.q('card-run').getBoundingClientRect().top - strip).toBeLessThanOrEqual(40)
    words().scrollTop = words().scrollHeight
    expect(words().scrollTop).toBeGreaterThan(0)
  })

  it('keeps the answer until the next one is there, also with the panel shut meanwhile', async () => {
    const state = shallowRef(stateOf(first))
    const open = ref(true)
    const conversation = ref('s')
    const host = defineComponent({
      setup: () => () =>
        open.value
          ? h(AgentCard as Component, {
              state: state.value,
              fromPane: { shown: state.value },
              panel: sessionPanel(state.value),
              canOpen: true,
              facets: facetsOfState({ is: 'idle' }),
              conversation: conversation.value,
            })
          : null,
    })
    const m = mount(host, {}, { width: 360, height: 900 })
    const words = () => m.q('card-latest-words').textContent
    const says = (event: TranscriptEvent, ordinal: number) =>
      applyEvent(state.value, event, 2000 + ordinal, ordinal)
    says({ type: 'user_turn', text: 'Second question', humanInitiated: true }, 7)
    await nextTick()
    expect(words()).toContain('Human answer')
    open.value = false
    await nextTick()
    open.value = true
    await nextTick()
    expect(words()).toContain('Human answer')

    // The answer and the next question come together: that answer is the one to read.
    says({ type: 'assistant_message', text: 'Second answer.\n\n'.repeat(60), phase: 'final' }, 8)
    says({ type: 'user_turn', text: 'Third question', humanInitiated: true }, 9)
    await nextTick()
    expect(words()).toContain('Second answer')
    expect(words()).not.toContain('Human answer')
    m.q('card-human-answer').click()
    await nextTick()
    expect(m.q('human-answer-prompt').textContent).toContain('Second question')

    m.q('card-latest-words').scrollTop = 400
    says({ type: 'assistant_message', text: 'Third answer.\n\n'.repeat(60), phase: 'final' }, 10)
    await nextTick()
    expect(words()).toContain('Third answer')
    expect(m.q('card-latest-words').scrollTop).toBe(0)

    // Another conversation's answer at the very same place in its history is read from its start too.
    m.q('card-latest-words').scrollTop = 400
    expect(m.q('card-latest-words').scrollTop).toBeGreaterThan(0)
    const elsewhere = stateOf([{ type: 'user_turn', text: 'Elsewhere', humanInitiated: true }])
    const same = {
      type: 'assistant_message',
      text: 'There.\n\n'.repeat(60),
      phase: 'final',
    } as const
    applyEvent(elsewhere, same, 3000, 10)
    state.value = elsewhere
    conversation.value = 'another'
    await nextTick()
    expect(words()).toContain('There.')
    expect(m.q('card-latest-words').scrollTop).toBe(0)

    state.value = stateOf([{ type: 'user_turn', text: 'And a third', humanInitiated: true }])
    conversation.value = 'a third'
    await nextTick()
    expect(m.all('card-latest')).toHaveLength(0)
  })

  it.each([
    [
      'its close button',
      (dialog: HTMLElement) =>
        dialog.querySelector<HTMLButtonElement>('.list-head button')!.click(),
    ],
    [
      'a press outside it',
      (dialog: HTMLElement) =>
        dialog
          .closest('[data-cy="overlay-host"]')!
          .dispatchEvent(new MouseEvent('mousedown', { bubbles: true })),
    ],
  ])('closes the answer with %s and gives the focus back', async (_, close) => {
    const state = stateOf([
      { type: 'user_turn', text: 'Question', humanInitiated: true },
      { type: 'assistant_message', text: 'Answer', phase: 'final' },
    ])
    const m = mount(
      AgentCard,
      {
        state,
        fromPane: { shown: state },
        panel: sessionPanel(state),
        canOpen: true,
        facets: facetsOfState({ is: 'idle' }),
        conversation: 's',
      },
      { width: 360, height: 800 },
    )
    m.q('card-human-answer').focus()
    m.q('card-human-answer').click()
    await nextTick()
    await nextTick()
    close(m.q('human-answer-dialog'))
    await nextTick()
    expect(m.all('human-answer-dialog')).toHaveLength(0)
    expect(document.activeElement).toBe(m.q('card-human-answer'))
  })

  it.each(['no human', 'pending', 'interrupted'] as const)(
    'preserves the existing click for %s',
    async (which) => {
      const events: TranscriptEvent[] = [{ type: 'assistant_message', text: 'Current response' }]
      if (which !== 'no human')
        events.push({ type: 'user_turn', text: 'Question', humanInitiated: true })
      if (which === 'interrupted') events.push({ type: 'turn', state: 'interrupted' })
      const state = stateOf(events)
      const navigated: string[] = []
      const m = mount(
        AgentCard,
        {
          state,
          fromPane: { shown: state },
          panel: sessionPanel(state),
          canOpen: true,
          facets: facetsOfState({ is: 'idle' }),

          conversation: 's',
          onNavigate: (id: string) => navigated.push(id),
        },
        { width: 360, height: 800 },
      )
      expect(m.all('card-human-answer')).toHaveLength(0)
      expect(navigated).toEqual([])
      expect(m.all('human-answer-dialog')).toHaveLength(0)
    },
  )

  it.each([
    'Classic dark',
    'Classic light',
    'Defined',
    'BroCrew',
    'Crew Night',
    'Synthwave',
  ] as const)(
    'reads history, the paired popup and the input reader using the actual %s theme cascade',
    async (theme) => {
      const base = validateTheme(DEFINED, { assets: new Map(), builtIns: new Map(), builtIn: true })
      if (!base.ok) throw new Error(JSON.stringify(base.problems))
      if (theme === 'Defined') applyTheme(base.theme)
      else if (theme === 'Crew Night') applyTheme(resolveTheme(CREW_NIGHT as Theme, base.theme))
      else if (theme === 'BroCrew') applyTheme(resolveTheme(BROCREW as Theme, base.theme))
      else if (theme === 'Synthwave') applyTheme(resolveTheme(SYNTHWAVE as Theme, base.theme))
      else applyTheme(null)
      const given = givenAnswer()
      ;(window as { api?: unknown }).api = {
        runtime: {
          whatThisAgentWasGiven: async () => ({
            ...given,
            tools: {
              ...given.tools,
              namespace: {
                text: 'Tools for this agent.',
                textIs: 'as-launched',
                size: { characters: 21, words: 4, tokens: 5 },
              },
            },
          }),
        },
      }
      const state = stateOf(first)
      const assistants = state.items.filter((item) => item.kind === 'assistant')
      const person = state.items.find((item) => item.kind === 'user')!
      const host = defineComponent({
        setup: () => () =>
          h(
            'div',
            {
              'data-chat-theme': theme === 'Classic dark' ? undefined : 'light',
            },
            [
              h(UserMessage as Component, { item: person }),
              ...assistants.map((item) => h(AssistantMessage as Component, { item })),
              h(HumanAnswerDialog, { answer: state.humanAnswers.latest! }),
              h(AgentInputPopup, {
                sessionId: 'sess_1',
                provider: 'claude',
                who: 'Ada',
                profile: 'designer',
                state,
                startLoaded: true,
              }),
            ],
          ),
      })
      const m = mount(host, {}, { width: 900, height: 900 })
      await nextTick()
      const highlighted = m.host.querySelectorAll('[data-human-final="true"]')
      expect(highlighted).toHaveLength(1)
      expect(highlighted[0]!.textContent).toContain('Answer to you')
      const column = highlighted[0]!.querySelector('.msg-column')!
      expect(getComputedStyle(column).borderInlineStartWidth).toBe('0px')
      const bubble = m.q('user-message')
      const bubbleStyle = getComputedStyle(bubble)
      expect(bubbleStyle.borderInlineStartWidth).toBe('3px')
      expect(bubbleStyle.borderInlineStartStyle).toBe('solid')
      expect(color(bubbleStyle.borderInlineStartColor)).toEqual(
        color(bubbleStyle.getPropertyValue('--accent').trim()),
      )
      expect(paintedBackground(column), `${theme} distinct message backgrounds`).not.toEqual(
        paintedBackground(bubble),
      )
      expect(readableContrast(bubble), `${theme} person text`).toBeGreaterThanOrEqual(4.5)
      expect(getComputedStyle(column).backgroundColor).not.toBe('rgba(0, 0, 0, 0)')
      for (const selector of [
        '.final-label',
        '.msg-body p',
        '.msg-body a',
        '.msg-body pre code',
        '.time',
      ]) {
        const element = highlighted[0]!.querySelector(selector)!
        expect(element, selector).not.toBeNull()
        expect(readableContrast(element), `${theme} history ${selector}`).toBeGreaterThanOrEqual(
          4.5,
        )
      }
      await expect.poll(() => m.all('input-tab-2')).toHaveLength(1)
      m.q('input-tab-2').click()
      await nextTick()
      m.q('input-open-all').click()
      await nextTick()
      const reader = m.q('input-tools-namespace')
      expect(readableContrast(reader), `${theme} input reader text`).toBeGreaterThanOrEqual(4.5)

      const dialog = m.q('human-answer-dialog')
      expect(getComputedStyle(dialog).borderTopWidth).toBe('1px')
      for (const selector of [
        'h2',
        'h3',
        '[data-cy="human-answer-prompt"] p',
        '[data-cy="human-answer-final"] p',
        '[data-cy="human-answer-final"] a',
        'pre code',
      ]) {
        const element = dialog.querySelector(selector)!
        expect(element, selector).not.toBeNull()
        expect(readableContrast(element), `${theme} popup ${selector}`).toBeGreaterThanOrEqual(4.5)
      }
    },
  )
})
