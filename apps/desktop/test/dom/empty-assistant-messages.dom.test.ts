import type { TranscriptEvent } from '../../src/shared/conversation-events'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { nextTick, reactive } from 'vue'
import TranscriptView from '../../src/renderer/src/components/TranscriptView.vue'
import AgentCard from '../../src/renderer/src/components/AgentCard.vue'
import { facetsOfState } from '../../src/renderer/src/lib/agent-state'
import { sessionPanel } from '../../src/renderer/src/lib/session-panel'
import { applyEvent, createTranscript } from '../../src/renderer/src/lib/transcript'

import { mount, unmountAll } from './harness'

afterEach(() => {
  unmountAll()
  vi.unstubAllGlobals()
})
function stateOf(events: TranscriptEvent[]) {
  const state = reactive(createTranscript())
  events.forEach((event, ordinal) => applyEvent(state, event, 1000 + ordinal, ordinal))
  return state
}

describe('empty Codex messages in the conversation', () => {
  it.each(['normal', 'debug'] as const)(
    'shows actual final prose once and keeps malformed diagnostics in %s',
    async (mode) => {
      vi.stubGlobal('api', {
        ...window.api,
        logging: {
          getLogging: async () => ({ debug: true, path: '/fictional/log', servicePath: null }),
        },
      })
      const state = stateOf([
        { type: 'user_turn', text: 'Fictional question', humanInitiated: true },
        { type: 'assistant_message', text: 'Actual **answer**', phase: 'final' },
        { type: 'assistant_message', text: '', phase: 'final' },
        { type: 'assistant_message', text: '\n\t ', phase: 'final' },
        {
          type: 'unknown',
          provider: 'codex',
          category: 'activity',
          label: 'agentMessage',
          raw: {
            type: 'agentMessage',
            text: '',
            phase: 'final_answer',
            memoryCitation: null,
            delivery: null,
            questions: null,
          },
        },
        {
          type: 'unknown',
          provider: 'codex',
          category: 'unrecognized',
          label: 'agentMessage',
          raw: { type: 'agentMessage', text: null },
        },
        { type: 'turn', state: 'completed' },
      ])
      const m = mount(TranscriptView, { items: state.items, mode }, { width: 900, height: 700 })
      await vi.waitFor(() => expect(m.all('unknown-entry')).toHaveLength(1))
      expect(m.all('assistant-message')).toHaveLength(1)
      expect(m.q('assistant-message').querySelector('strong')?.textContent).toBe('answer')
      expect(m.host.querySelectorAll('[data-human-final="true"]')).toHaveLength(1)
      expect(m.all('unknown-entry')).toHaveLength(1)
      const raw = m.q('unknown-entry').querySelector<HTMLElement>('.unknown-body')!
      expect(getComputedStyle(raw).display).toBe('none')
      m.q('unknown-entry').querySelector<HTMLButtonElement>('button')!.click()
      await nextTick()
      expect(getComputedStyle(raw).display).not.toBe('none')
      expect(raw.getBoundingClientRect().height).toBeGreaterThan(0)
      expect(m.q('unknown-entry').textContent).toContain('Unmodeled event')
      expect(m.q('unknown-entry').textContent).toContain('"text": null')
    },
  )

  it.each([
    [true, true],
    [true, false],
    [false, true],
    [false, false],
  ] as const)(
    'shows structured-only question text with action eligibility %s and choices %s',
    async (canSendAnswers, withChoices) => {
      const state = stateOf([
        { type: 'user_turn', text: 'Fictional question', humanInitiated: true },
        {
          type: 'assistant_message',
          text: '',
          phase: 'final',
          questions: [
            { title: 'Which recipe?', ...(withChoices ? { options: ['Bread', 'Cake'] } : {}) },
          ],
        },
        {
          type: 'memory_recall',
          source: 'memoryCitation',
          entries: [{ path: 'fictional.md', note: 'Fictional recipe context' }],
        },
      ])
      const answered: string[] = []
      const m = mount(
        TranscriptView,
        {
          items: state.items,

          canSendAnswers,
          onSendAnswer: (text: string) => answered.push(text),
        },
        { width: 900, height: 700 },
      )
      expect(m.all('asked-choice').map((one) => one.textContent?.trim())).toEqual(
        canSendAnswers && withChoices ? ['Bread', 'Cake'] : [],
      )
      expect(m.q('structured-question-text').textContent?.trim()).toBe('Which recipe?')
      expect(m.q('structured-question-text').getBoundingClientRect().height).toBeGreaterThan(0)
      expect(m.host.querySelectorAll('.asked-title')).toHaveLength(0)
      expect(m.q('memory-recall').textContent).toContain('fictional.md')
      expect(m.host.querySelectorAll('[data-human-final="true"]')).toHaveLength(0)
      if (canSendAnswers && withChoices) {
        m.q('asked-choice').click()
        await nextTick()
        expect(answered).toEqual(['Bread'])
      } else expect(answered).toEqual([])
    },
  )

  it('keeps the earlier answer, with its own question, until the next one turned out empty', async () => {
    const state = stateOf([
      { type: 'user_turn', text: 'Earlier question', humanInitiated: true },
      { type: 'assistant_message', text: 'Earlier answer', phase: 'final' },
      { type: 'turn', state: 'completed' },
      { type: 'user_turn', text: 'New question', humanInitiated: true },
      { type: 'assistant_message', text: '', phase: 'final' },
    ])
    const navigated: string[] = []
    const m = mount(
      AgentCard,
      {
        state,
        fromPane: { shown: state },
        panel: sessionPanel(state),
        canOpen: true,
        facets: facetsOfState({ is: 'idle' }),

        conversation: 'fictional',
        onNavigate: (id: string) => navigated.push(id),
      },
      { width: 360, height: 800 },
    )
    expect(m.q('card-latest-words').textContent?.trim()).toBe('Earlier answer')
    m.q('card-human-answer').click()
    await nextTick()
    expect(m.q('human-answer-prompt').textContent?.trim()).toBe('Earlier question')
    expect(m.q('human-answer-final').textContent?.trim()).toBe('Earlier answer')
    expect(navigated).toEqual([])
    applyEvent(state, { type: 'turn', state: 'completed' })
    await nextTick()
    expect(m.all('card-latest')).toHaveLength(0)
  })

  it('does not repeat a structured title when nonempty prose already supplies it', () => {
    const state = stateOf([
      {
        type: 'assistant_message',
        text: 'Which recipe?',
        questions: [{ title: 'Which recipe?', options: ['Bread', 'Cake'] }],
      },
    ])
    const m = mount(
      TranscriptView,
      { items: state.items, canSendAnswers: true },
      { width: 900, height: 700 },
    )
    expect(m.q('assistant-message').textContent?.trim()).toBe('Which recipe?')
    expect(m.all('structured-question-text')).toHaveLength(0)
    expect(m.host.querySelectorAll('.asked-title')).toHaveLength(0)
    expect(m.all('asked-choice')).toHaveLength(2)
  })
})
