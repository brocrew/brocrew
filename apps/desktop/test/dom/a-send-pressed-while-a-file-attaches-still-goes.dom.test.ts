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

/** Pastes a picture into A that main is still writing, presses send, and leaves for B. */
async function pressWhilePasting(words: string) {
  const writing = held()
  window.api = {
    ...window.api,
    pathForDroppedFile: () => '',
    handDroppedPaths: async () => [],
    pasteImage: () => writing.promise as Promise<DroppedPathVerdict>,
  } as unknown as Window['api']
  const sent = runtime.startAndSend.mockReset().mockResolvedValue(wentTo(A.sessionId) as never)
  const s = await screen()
  await s.open(A, '')
  s.type(words)
  const clipboard = new DataTransfer()
  clipboard.items.add(new File(['-'], 'image.png', { type: 'image/png' }))
  s.box()!.dispatchEvent(new ClipboardEvent('paste', { clipboardData: clipboard, bubbles: true }))
  await expect.poll(() => s.view.all('composer-acquiring').length).toBe(1)
  await s.press()
  return { s, writing, sent }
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

it.each([
  { how: 'main refuses the picture', answer: 'refused' },
  { how: 'the paste call fails', answer: 'failed' },
])('keeps the words and says they were not sent when $how', async ({ answer }) => {
  const { s, writing, sent } = await pressWhilePasting('See this picture')
  await s.open(B, '')
  if (answer === 'refused') writing.resolve({ refusal: 'The clipboard holds no picture.' })
  else writing.reject(new Error('The fictional bridge went away.'))
  await s.open(A, 'See this picture')
  await s.says(NOT_SENT)
  expect(sent.mock.calls.length).toBe(0)
})
