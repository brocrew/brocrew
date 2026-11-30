import { settleTicks } from '../helpers/test-timing'
import { memoryStorage } from './memory-storage'
import type { TranscriptEvent } from '../../src/shared/conversation-events'
import { expect, vi } from 'vitest'
import { nextTick } from 'vue'
import QuestionCard from '../../src/renderer/src/components/QuestionCard.vue'
import { usePersonsQueue } from '../../src/renderer/src/lib/persons-queue'
import {
  questionInTheConversation,
  type QuestionCardReading,
} from '../../src/renderer/src/lib/question-card'
import {
  applyEvent,
  createTranscript,
  type ToolItem,
  type TranscriptState,
} from '../../src/renderer/src/lib/transcript'
import type { UserInputResponse } from '../../src/shared/runtime-ipc'
import { mount, unmountAll, type Mounted } from './harness'

/** A text with its runs of whitespace folded. */
export const said = (el: Element): string => (el.textContent ?? '').replace(/\s+/g, ' ').trim()

export const settle = (): Promise<void> => settleTicks(nextTick, { timerMs: 0 })

/** ⚑ The answer a press sent, as plain data — the map is null-prototype. */
export const flat = (response: UserInputResponse | undefined): unknown =>
  response?.kind === 'answer' ? { ...response.answers } : response

/** The text a person types into a box, the way the engine delivers it. */
export const typeInto = async (box: HTMLElement, text: string): Promise<void> => {
  ;(box as HTMLInputElement | HTMLTextAreaElement).value = text
  box.dispatchEvent(new Event('input', { bubbles: true }))
  await nextTick()
}

export const press = async (el: HTMLElement): Promise<void> => {
  el.click()
  await nextTick()
}

const CLAUDE = { prefix: 'mcp__', separator: '__' }

export const ASK = 'mcp__brobot__ask_question'

export const PROMPT = 'Test from Ayo: tea or coffee?'

export const inventory = (): TranscriptEvent =>
  ({
    type: 'tool_inventory',
    naming: CLAUDE,
    declared: {
      server: 'brobot',
      tools: ['ask_question', 'pass_question_up'].map((name) => ({
        name,
        description: '',
        parameters: [],
      })),
    },
    published: null,
  }) as unknown as TranscriptEvent

export const call = (
  id: string,
  name: string,
  args: Record<string, unknown> = {},
): TranscriptEvent =>
  ({ type: 'tool_call', id, name, summary: JSON.stringify(args) }) as TranscriptEvent

export const result = (id: string, summary = 'recorded', ok = true): TranscriptEvent =>
  ({ type: 'tool_result', id, summary, ok }) as TranscriptEvent

export const askedRow = (requestId: string, over: Record<string, unknown> = {}): TranscriptEvent =>
  ({
    type: 'question_asked',
    requestId,
    piece: 'work_64',
    label: 'W1.64',
    prompt: PROMPT,
    questions: [{ id: 'q1', prompt: PROMPT, options: [{ label: 'Tea' }, { label: 'Coffee' }] }],
    ...over,
  }) as TranscriptEvent

export const routed = (
  requestId: string,
  to: 'the-parent' | 'a-person' | 'an-agent',
  parent?: string,
): TranscriptEvent =>
  ({
    type: 'request_routed',
    requestId,
    to,
    ...(parent === undefined ? {} : { parent }),
  }) as TranscriptEvent

export const choices = (...labels: string[]): { label: string }[] =>
  labels.map((label) => ({ label }))

export const change = 'Change something'

export const note = 'Align the example block with the heading.'

export const changePart = {
  id: 'answer',
  prompt: 'Does this example look right?',
  options: choices(change, 'Keep it'),
  allowOther: true,
}

export const fold = (events: readonly TranscriptEvent[]): TranscriptState => {
  const state = createTranscript()
  for (const event of events) applyEvent(state, event)
  return state
}

export const tool = (state: TranscriptState, callId: string): ToolItem => {
  const found = state.items.find(
    (item): item is ToolItem & (typeof state.items)[number] =>
      item.kind === 'tool' && item.callId === callId,
  )
  expect(found, `no tool row for ${callId}`).toBeDefined()
  return found as ToolItem
}

export const readingIn = (
  state: TranscriptState,
  callId = 'c1',
  canAnswer = true,
): QuestionCardReading => {
  const item = tool(state, callId)
  const words = item.outgoing
  expect(words, `${callId} is not a card`).toBeDefined()
  if (words?.tool !== 'ask_question' && words?.tool !== 'pass_question_up') {
    throw new Error(`${callId} is not a question`)
  }
  return questionInTheConversation(item, words.tool, words.asked, {
    ownAgent: null,
    identities: null,
    held: null,
    canAnswer,
  })
}

/** The card, mounted on its own at the width a page gives it, with every answer it emits. */
export function card(
  reading: QuestionCardReading,
  props: Record<string, unknown> = {},
  width = 420,
): Mounted & { answers: UserInputResponse[] } {
  const answers: UserInputResponse[] = []
  const m = mount(
    QuestionCard,
    { reading, onAnswer: (response: UserInputResponse) => answers.push(response), ...props },
    { width, height: 600 },
  )
  return Object.assign(m, { answers })
}

export const optionIn = (scope: ParentNode, label: string): HTMLElement => {
  const found = scope.querySelector<HTMLElement>(
    `[data-cy="question-option"][data-option="${label}"]`,
  )
  expect(found, `no option ${label}`).not.toBeNull()
  return found!
}

export function stubQuestionStorage() {
  const storage = memoryStorage()
  vi.stubGlobal('localStorage', storage)
  return storage
}

export function cleanupQuestionCard() {
  usePersonsQueue().forget()
  unmountAll()
  delete (window as unknown as { api?: unknown }).api
  vi.unstubAllGlobals()
}
