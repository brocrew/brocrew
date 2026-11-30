import { afterEach, beforeEach, expect, it } from 'vitest'
import type { DroppedPathVerdict } from '../../src/shared/runtime-ipc'
import {
  disposeRuntimeScreenFixture,
  installRuntimeScreenFixture,
  runtime,
} from './runtime-screen-fixture'
import { A, B, held, screen, wentTo } from './two-conversations.fixture'

// Pressing Send is the person's intent: a file still being attached when they leave goes with it,
// and if it can't be attached the words stay, with one line saying they weren't sent.
beforeEach(installRuntimeScreenFixture)
afterEach(disposeRuntimeScreenFixture)

const PICTURE = {
  path: '/fictional/pasted-images/pasted-picture.png',
  kind: 'file' as const,
  outsideCwd: true,
}
const NOT_SENT = "Not sent: the file didn't attach."

/** A with words typed, where each paste is a picture main has not finished writing. */
async function typedInA(words: string) {
  const writing = held()
  const writingNext = held()
  const writes = [writing, writingNext]
  window.api = {
    ...window.api,
    pathForDroppedFile: () => '',
    handDroppedPaths: async () => [],
    pasteImage: () => writes.shift()!.promise as Promise<DroppedPathVerdict>,
  } as unknown as Window['api']
  const sent = runtime.startAndSend.mockReset().mockResolvedValue(wentTo(A.sessionId) as never)
  const s = await screen()
  await s.open(A, '')
  s.type(words)
  const paste = () => {
    const clipboard = new DataTransfer()
    clipboard.items.add(new File(['-'], 'image.png', { type: 'image/png' }))
    s.box()!.dispatchEvent(new ClipboardEvent('paste', { clipboardData: clipboard, bubbles: true }))
  }
  return { s, writing, writingNext, sent, paste }
}

/** Pastes a picture into A that main is still writing, and presses send. */
async function pressWhilePasting(words: string) {
  const a = await typedInA(words)
  a.paste()
  await expect.poll(() => a.s.view.all('composer-acquiring').length).toBe(1)
  await a.s.press()
  return a
}

it('goes once the file is attached, to the conversation it was pressed in', async () => {
  const { s, writing, sent } = await pressWhilePasting('See this picture')
  await s.open(B, '')
  s.type('Words for B')
  writing.resolve({ handed: PICTURE })
  await expect.poll(() => sent.mock.calls.length, { timeout: 5_000 }).toBe(1)
  expect(sent.mock.calls[0]![0]).toMatchObject({
    sessionId: A.sessionId,
    text: 'See this picture',
    attachments: [expect.objectContaining({ path: PICTURE.path })],
  })
  await s.open(A, '')
  await expect.poll(() => s.view.all('attachment-chip').length).toBe(0)
  await s.open(B, 'Words for B')
})

it('goes once when the person comes back and presses send again first', async () => {
  const { s, writing, sent } = await pressWhilePasting('Only once')
  await s.open(B, '')
  await s.open(A, 'Only once')
  await s.press()
  writing.resolve({ handed: PICTURE })
  await expect.poll(() => sent.mock.calls.length, { timeout: 5_000 }).toBe(1)
  await s.open(B, '')
  await s.open(A, '')
  expect(sent.mock.calls.length).toBe(1)
})

const answers = {
  'main refuses the picture': (writing: ReturnType<typeof held>) =>
    writing.resolve({ refusal: 'The clipboard holds no picture.' }),
  'the paste call fails': (writing: ReturnType<typeof held>) =>
    writing.reject(new Error('The fictional bridge went away.')),
}

it.each(Object.entries(answers))(
  'keeps the words and says they were not sent when %s',
  async (_how, answer) => {
    const { s, writing, sent } = await pressWhilePasting('See this picture')
    await s.open(B, '')
    answer(writing)
    await s.open(A, 'See this picture')
    await s.says(NOT_SENT)
    expect(sent.mock.calls.length).toBe(0)
  },
)

it.each(Object.entries(answers))(
  'sends nothing without the file when the person pressed again on coming back and %s',
  async (_how, answer) => {
    const { s, writing, sent } = await pressWhilePasting('See this picture')
    await s.open(B, '')
    await s.open(A, 'See this picture')
    await s.press()
    answer(writing)
    await s.says(NOT_SENT)
    await new Promise((done) => setTimeout(done, 0))
    expect(sent.mock.calls.length).toBe(0)
    expect(s.box()!.value).toBe('See this picture')
  },
)

it('sends nothing without the file when the person stayed, and the next press is theirs', async () => {
  const { s, writing, sent } = await pressWhilePasting('See this picture')
  answers['main refuses the picture'](writing)
  await s.says(NOT_SENT)
  await new Promise((done) => setTimeout(done, 0))
  expect(sent.mock.calls.length).toBe(0)
  expect(s.box()!.value).toBe('See this picture')
  await s.press()
  await expect.poll(() => sent.mock.calls.length, { timeout: 5_000 }).toBe(1)
  expect(sent.mock.calls[0]![0]).toMatchObject({ text: 'See this picture' })
})

const tick = () => new Promise((done) => setTimeout(done, 0))

it.each([false, true])(
  'sends nothing when a file added during the wait fails first (left and came back: %s)',
  async (left) => {
    const { s, writing, writingNext, sent, paste } = await pressWhilePasting('Two pictures')
    if (left) {
      await s.open(B, '')
      await s.open(A, 'Two pictures')
    }
    paste()
    answers['main refuses the picture'](writingNext)
    await tick()
    writing.resolve({ handed: PICTURE })
    await s.says(NOT_SENT)
    await tick()
    expect(sent.mock.calls.length).toBe(0)
    expect(s.box()!.value).toBe('Two pictures')
  },
)

it('does not hold a later press for a file that had already failed', async () => {
  const { s, writing, writingNext, sent, paste } = await typedInA('One good picture')
  paste()
  paste()
  answers['main refuses the picture'](writingNext)
  await s.says('The clipboard holds no picture.')
  await s.press()
  writing.resolve({ handed: PICTURE })
  await expect.poll(() => sent.mock.calls.length, { timeout: 5_000 }).toBe(1)
})
