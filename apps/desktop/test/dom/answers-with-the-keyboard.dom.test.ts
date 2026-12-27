import { afterEach, expect, it } from 'vitest'
import { userEvent } from 'vitest/browser'
import { defineComponent, h, nextTick, ref } from 'vue'
import QuestionCard from '../../src/renderer/src/components/QuestionCard.vue'
import type { UserInputItem } from '../../src/renderer/src/lib/transcript'
import { mount, unmountAll } from './harness'

afterEach(unmountAll)

function question(request: UserInputItem['request']) {
  const answered = ref<UserInputItem['answered']>(null)
  const replies: unknown[] = []
  const host = defineComponent({
    setup: () => () => {
      const item: UserInputItem = {
        kind: 'userInput',
        id: 'item',
        request,
        answered: answered.value,
        note: null,
        refused: null,
      }
      return h(QuestionCard, {
        item,
        ownAgent: 'Baker',
        onRespond: (_id, answer) => replies.push(answer),
      })
    },
  })
  return { m: mount(host, {}), replies, answered }
}

it('a plan identifies its asker and keeps the keyboard on its result', async () => {
  const { m, replies, answered } = question({
    type: 'user_input_request',
    id: 'plan',
    consent: 'stop-planning',
    prompt: 'Bake tomorrow?',
    questions: [],
  })
  expect
    .soft(m.q('user-input-card').getAttribute('aria-label'))
    .toBe('Plan · Baker · Needs your answer')
  m.q('user-input-reject').focus()
  await userEvent.keyboard('{Enter}')
  expect(replies).toEqual([{ kind: 'reject' }])
  answered.value = 'rejected'
  await nextTick()
  await expect.poll(() => document.activeElement).toBe(m.q('user-input-card'))
  expect.soft(m.q('user-input-card').getAttribute('aria-label')).toBe('Plan · Baker · Rejected')
  await userEvent.keyboard('{Enter}')
  expect(replies).toHaveLength(1)
})

it('a question settled elsewhere while typing leaves a readable answer', async () => {
  const { m, replies, answered } = question({
    type: 'user_input_request',
    id: 'order',
    prompt: 'Your order',
    questions: [
      { id: 'day', prompt: 'Which day?', options: [{ label: 'Friday' }] },
      { id: 'note', prompt: 'Any allergies?', options: [] },
    ],
  })
  const day = m.q('user-input-question-day')
  expect.soft(day.getAttribute('role')).toBe('group')
  expect.soft(day.querySelector('.ask')?.id).toBe(day.getAttribute('aria-labelledby'))
  m.q('user-input-choice-day').focus()
  await userEvent.keyboard('{Space}')
  m.q('user-input-answer-note').focus()
  await userEvent.keyboard('Milk{Enter}')
  expect(replies).toEqual([])
  answered.value = 'answered'
  await nextTick()
  await expect.poll(() => document.activeElement).toBe(m.q('user-input-card'))
})
