import { afterEach, expect, it, vi } from 'vitest'
import type { TranscriptEvent } from '../../src/shared/conversation-events'
import { markPathsIn } from '../../src/renderer/src/lib/the-paths-a-message-names'
import { unmountAll } from './harness'
import { controls, installMain, said, transcript } from './message-path-world'

vi.mock('../../src/renderer/src/lib/the-paths-a-message-names', { spy: true })

afterEach(unmountAll)

const MESSAGES = 40
const GONE = 'notes/gone.md'

/** How often a message was searched for paths while `doing` ran. */
async function searchesWhile(doing: () => Promise<void>): Promise<number> {
  const before = vi.mocked(markPathsIn).mock.calls.length
  await doing()
  return vi.mocked(markPathsIn).mock.calls.length - before
}

const each = (words: string): TranscriptEvent[] =>
  Array.from({ length: MESSAGES }, (_, n) => said(`${String(n)}: ${words}`))

it.each([
  ['names no file', 'Done with this step.'],
  ['names a file that is there', 'Written to notes/a.md.'],
  ['names a file that is not there', `Next comes ${GONE}.`],
])('one more message that %s searches no other again', async (_, words) => {
  installMain({ missing: [GONE] })
  const { add } = await transcript(each(words))
  const searched = await searchesWhile(() => add(said(`One more. ${words}`)))
  expect(searched).toBeGreaterThan(0)
  expect(searched).toBeLessThan(5)
})

it('one more command searches no message again', async () => {
  installMain()
  const { add } = await transcript(each('Written to notes/a.md.'))
  const command = { type: 'tool_call', id: 'call_1', name: 'Read', summary: 'The map' } as const
  expect(await searchesWhile(() => add(command as never))).toBe(0)
})

it('a file made later opens from every message that named it', async () => {
  const missing = [GONE]
  installMain({ missing })
  const { view, add } = await transcript(each(`Next comes ${GONE}.`))
  await add(said(`Still waiting for ${GONE}.`))
  expect(controls(view)).toHaveLength(0)
  missing.pop()
  await add(said(`Made ${GONE}.`))
  expect(controls(view)).toHaveLength(MESSAGES + 2)
})
