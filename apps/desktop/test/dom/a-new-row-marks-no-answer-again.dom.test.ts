import { afterEach, expect, it, vi } from 'vitest'
import { nextTick, reactive } from 'vue'
import TranscriptView from '../../src/renderer/src/components/TranscriptView.vue'
import type { PathsHere } from '../../src/renderer/src/composables/useMessagePaths'
import { markPathsIn } from '../../src/renderer/src/lib/the-paths-a-message-names'
import { applyEvent, createTranscript } from '../../src/renderer/src/lib/transcript'
import { mount, unmountAll } from './harness'

vi.mock('../../src/renderer/src/lib/the-paths-a-message-names', { spy: true })
afterEach(unmountAll)

const paths: PathsHere = {
  sessionId: 'sess_fictional',
  words: { canOpen: true, fileManager: 'Finder' },
  known: () => undefined,
  ask: () => {},
  press: async () => null,
}

it('a new row in a conversation searches only itself for paths, not every answer above it', async () => {
  const state = reactive(createTranscript())
  for (let one = 0; one < 10; one += 1) {
    applyEvent(state, { type: 'user_turn', text: `Question ${one}` })
    applyEvent(state, { type: 'assistant_message', text: `Answer ${one} is in notes/${one}.md` })
  }
  const m = mount(TranscriptView, { items: state.items, paths, canOpenDocument: true })
  await nextTick()
  const marked = vi.mocked(markPathsIn)
  const answers = () => marked.mock.calls.filter(([html]) => /Answer \d+ is in/.test(html)).length
  expect(answers()).toBe(10)
  for (let one = 0; one < 20; one += 1) {
    applyEvent(state, { type: 'tool_call', id: `call_${one}`, name: 'Read', summary: 'The map' })
    await nextTick()
  }
  expect(state.items).toHaveLength(40)
  expect(answers()).toBe(10)
})
