import { afterEach, expect, it, vi } from 'vitest'
import { nextTick } from 'vue'
import ConversationPane from '../../src/renderer/src/components/ConversationPane.vue'
import PromptComposer from '../../src/renderer/src/components/PromptComposer.vue'
import { mount, paneProps, record, unmountAll, visible } from './harness'
import { scrollLines } from './scroll-lines'

afterEach(unmountAll)

it.each([true, false])('jumps to latest with touch density %s', async (touch) => {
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
  expect(transcript.contains(jump)).toBe(!touch)
  if (touch) {
    const composer = pane.q('composer-band')
    expect(jump.getBoundingClientRect().top).toBeGreaterThanOrEqual(
      transcript.getBoundingClientRect().bottom,
    )
    expect(jump.getBoundingClientRect().bottom).toBeLessThanOrEqual(
      composer.getBoundingClientRect().top,
    )
  }
  jump.click()
  expect(onJumpToLatest).toHaveBeenCalledTimes(1)
  await onJumpToLatest.mock.results[0]?.value
  await nextTick()
  await nextTick()
  const distanceFromLatest = () =>
    transcript.scrollHeight - transcript.scrollTop - transcript.clientHeight
  expect(pane.all('jump-to-latest')).toHaveLength(0)
  expect(distanceFromLatest()).toBeLessThanOrEqual(1)

  pane.host.style.height = '450px'
  await vi.waitFor(() => expect(distanceFromLatest()).toBeLessThanOrEqual(1))
  expect(pane.all('jump-to-latest')).toHaveLength(0)
})

function composer(props: Record<string, unknown>) {
  return mount(PromptComposer, { draft: '', touch: true, who: 'Ada', ...props }, { width: 390 })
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

it.each([
  [{ state: 'starting' }, 'Ada is starting this conversation'],
  [{ state: 'busy', awaitingSend: true }, 'Sending…'],
  [{ state: 'frozen' }, 'Answer the request above to continue'],
  [{ state: 'busy', draft: 'Try another way' }, 'Not sent yet'],
  [
    { state: 'busy', interruptible: true, stopUnanswered: 'Stop is still pending' },
    'Stop is still pending',
  ],
])('keeps the send feedback for %j', (props, words) => {
  const view = composer(props)
  expect(view.q('composer-hint').textContent).toContain(words)
  if (props.state === 'starting') expect(visible(view.q('cancel-launch'))).toBe(true)
  if ('draft' in props) expect(visible(view.q('queue-prompt'))).toBe(true)
})
