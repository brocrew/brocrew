import { afterEach, expect, it, vi } from 'vitest'
import { markPathsIn } from '../../src/renderer/src/lib/the-paths-a-message-names'
import { unmountAll } from './harness'
import { installMain, said, transcript } from './message-path-world'

vi.mock('../../src/renderer/src/lib/the-paths-a-message-names', async (original) => {
  const actual =
    await original<typeof import('../../src/renderer/src/lib/the-paths-a-message-names')>()
  return { ...actual, markPathsIn: vi.fn(actual.markPathsIn) }
})

afterEach(unmountAll)

const MESSAGES = 40

/** How often a message was searched for paths while `doing` ran. */
async function searchesWhile(doing: () => Promise<void>): Promise<number> {
  const before = vi.mocked(markPathsIn).mock.calls.length
  await doing()
  return vi.mocked(markPathsIn).mock.calls.length - before
}

it.each([
  ['names no file', () => 'Done with this step.', []],
  ['names a file that is there', () => 'Written to notes/a.md.', []],
  ['names a file that is not there', () => 'Next comes notes/gone.md.', ['notes/gone.md']],
])('one more message that %s searches no other again', async (_, words, missing) => {
  installMain({ missing })
  const { add } = await transcript(
    Array.from({ length: MESSAGES }, (_, n) => said(`${String(n)}: ${words()}`)),
  )
  const searched = await searchesWhile(() => add(said(`One more. ${words()}`)))
  expect(searched).toBeGreaterThan(0)
  expect(searched).toBeLessThan(5)
})
