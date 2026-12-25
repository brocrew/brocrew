import { afterEach, expect, it, vi } from 'vitest'
import { defineComponent, h, nextTick, ref } from 'vue'
import ConversationPane from '../../src/renderer/src/components/ConversationPane.vue'
import PromptComposer from '../../src/renderer/src/components/PromptComposer.vue'
import { drawnReady } from './drawn'
import { expandAgentCards, mount, paneProps, record, unmountAll, visible } from './harness'
import { scrollLines } from './scroll-lines'

afterEach(unmountAll)

it('draws readable touch messages without an avatar column', async () => {
  await drawnReady()
  const held = record([
    { type: 'user_turn', text: 'Check the layout.' },
    ...scrollLines(1, 1).map(({ event }) => event),
    { type: 'message_queued', messageId: 'queued', kind: 'work', text: 'Check the footer too.' },
  ])
  held.transcript.items.push({
    kind: 'appNotice',
    id: 'notice',
    text: 'A person approved the plan.',
    notice: 'a-decision-a-person-made',
  })
  const pane = mount(ConversationPane, paneProps({ record: held, touch: true }), { width: 390 })
  await expandAgentCards(pane)
  const stream = getComputedStyle(pane.q('transcript'))
  expect(stream.paddingInlineStart).toBe('8px')
  expect(stream.paddingInlineEnd).toBe('8px')

  // The app notice opens flat in its card, with no avatar column to hide.
  expect(getComputedStyle(pane.q('app-notice-message')).fontSize).toBe('15px')
  const hooks = ['user-message', 'assistant-message', 'queued-message']
  for (const hook of hooks) {
    const body = pane.q(hook)
    const message = body.closest('.msg')!
    expect(getComputedStyle(body).fontSize).toBe('15px')
    expect(getComputedStyle(message).display).toBe('block')
    expect(getComputedStyle(message.querySelector('.msg-avatar')!).display).toBe('none')
  }
  const bubble = getComputedStyle(pane.q('assistant-message'))
  expect(bubble.paddingBlockStart).toBe('10px')
  expect(bubble.paddingInlineStart).toBe('12px')
  expect(bubble.borderTopWidth).toBe('1px')
})

it.each([true, false])('jumps to latest with touch density %s', async (touch) => {
  await drawnReady()
  const onJumpToLatest = vi.fn(async () => {})
  const held = record(scrollLines(1, 60).map(({ event }) => event))
  const pane = mount(ConversationPane, paneProps({ record: held, touch, onJumpToLatest }), {
    width: touch ? 390 : 1000,
    height: 500,
  })
  const transcript = pane.q('transcript')
  await nextTick()
  expect(transcript.scrollHeight).toBeGreaterThan(transcript.clientHeight)
  expect(pane.all('jump-to-latest')).toHaveLength(0)

  transcript.scrollTop = 0
  transcript.dispatchEvent(new Event('scroll'))
  await nextTick()
  expect(pane.all('jump-to-latest')).toHaveLength(1)
  const jump = pane.q('jump-to-latest')
  expect(transcript.contains(jump)).toBe(true)
  const composer = pane.q('composer-band')
  expect(jump.getBoundingClientRect().bottom).toBeLessThanOrEqual(
    transcript.getBoundingClientRect().bottom,
  )
  expect(jump.getBoundingClientRect().bottom).toBeLessThanOrEqual(
    composer.getBoundingClientRect().top,
  )
  jump.click()
  expect(onJumpToLatest).toHaveBeenCalledTimes(1)
  await onJumpToLatest.mock.results[0]?.value
  await nextTick()
  await nextTick()
  const remaining = transcript.scrollHeight - transcript.scrollTop - transcript.clientHeight
  expect(pane.all('jump-to-latest')).toHaveLength(0)
  expect(remaining).toBeLessThanOrEqual(1)
})

function composer(props: Record<string, unknown>) {
  return mount(
    PromptComposer,
    { draft: '', touch: true, compact: true, who: 'Ada', ...props },
    { width: 390 },
  )
}

it('offers one short queue hint and keeps the input and actions on one row', () => {
  const working = composer({ state: 'busy', interruptible: true, canAttach: true })
  const input = working.q('prompt-input') as HTMLTextAreaElement
  expect(input.placeholder).toBe('Queue a message…')
  expect(working.all('composer-hint')).toHaveLength(0)
  expect(working.all('queue-prompt').filter(visible)).toHaveLength(0)
  expect(visible(working.q('attach-path'))).toBe(true)
  const stop = working.q('interrupt-session').getBoundingClientRect()
  expect(stop.top).toBeLessThan(input.getBoundingClientRect().bottom)
})

it.each([680, 844])('keeps room to type while running at 390 × %i', async (height) => {
  await drawnReady()
  const send = vi.fn()
  const view = mount(
    defineComponent({
      setup() {
        const draft = ref('')
        return () =>
          h('div', { style: 'width: 100%' }, [
            h(PromptComposer, {
              state: 'busy',
              draft: draft.value,
              'onUpdate:draft': (words: string) => (draft.value = words),
              onSend: send,
              touch: true,
              compact: true,
              canAttach: true,
              interruptible: true,
            }),
          ])
      },
    }),
    {},
    { width: 390, height },
  )
  const input = view.q('prompt-input') as HTMLTextAreaElement
  input.value = 'Please also check'
  input.dispatchEvent(new Event('input', { bubbles: true }))
  await nextTick()
  const field = input.getBoundingClientRect()
  expect(field.width).toBeGreaterThanOrEqual(160)
  expect(field.height).toBeLessThan(100)
  for (const hook of [
    'attach-path',
    'queue-prompt',
    'interrupt-send-prompt',
    'interrupt-session',
  ]) {
    const button = view.q(hook)
    expect(visible(button)).toBe(true)
    expect(button.getBoundingClientRect().right).toBeLessThanOrEqual(
      view.host.getBoundingClientRect().right,
    )
  }
  view.q('queue-prompt').click()
  await nextTick()
  expect(send).toHaveBeenCalledWith('Please also check', 'queue', [])
})

it.each([
  [{ state: 'starting' }, 'Ada is starting this conversation'],
  [{ state: 'busy', awaitingSend: true }, 'Sending…'],
  [{ state: 'busy', draft: 'Try another way' }, 'Not sent yet'],
])('keeps the send feedback for %j', (props, words) => {
  const view = composer(props)
  expect(view.q('composer-hint').textContent).toContain(words)
  if (props.state === 'starting') expect(visible(view.q('cancel-launch'))).toBe(true)
  if ('draft' in props) expect(visible(view.q('queue-prompt'))).toBe(true)
})

it('says to answer above while a question waits', () => {
  expect(composer({ state: 'frozen' }).q('prompt-input').getAttribute('placeholder')).toBe(
    'Answer above to go on.',
  )
})

it('keeps the pending Stop message and one queue instruction', () => {
  const view = composer({
    state: 'busy',
    interruptible: true,
    stopUnanswered: 'Stop is still pending',
  })
  const input = view.q('prompt-input') as HTMLTextAreaElement
  expect(input.placeholder).toBe('Queue a message…')
  expect(view.q('composer-hint').textContent?.trim()).toBe('Stop is still pending.')
})
