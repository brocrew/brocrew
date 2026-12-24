import { afterEach, beforeEach, expect, it } from 'vitest'
import {
  disposeRuntimeScreenFixture,
  installRuntimeScreenFixture,
  runtime,
} from './runtime-screen-fixture'
import { A, B, held, notSent, sendingFromA, wentTo } from './two-conversations.fixture'

// A message still on its way keeps to the conversation it was typed in, however the person moves
// between conversations before the host answers. Fictional conversations and a held bridge answer.
beforeEach(installRuntimeScreenFixture)
afterEach(disposeRuntimeScreenFixture)

it('a refused send gives A its words back once and leaves B alone', async () => {
  const { s, gate } = await sendingFromA('Words meant for A')
  await s.open(B, '')
  s.type('Words for B')
  gate.resolve(notSent)
  await s.open(A, 'Words meant for A')
  await s.says(notSent.notSent.said)
  await s.open(B, 'Words for B')
})

it('an accepted send clears only A', async () => {
  const { s, gate } = await sendingFromA('Words meant for A')
  await s.open(B, '')
  s.type('Words for B')
  gate.resolve(wentTo(A.sessionId))
  await s.open(A, '')
  await s.open(B, 'Words for B')
})

it('words added in A while its send is pending survive the send being accepted', async () => {
  const { s, gate } = await sendingFromA('First message')
  await s.open(B, '')
  await s.open(A, 'First message')
  s.type('First message, and an afterthought')
  gate.resolve(wentTo(A.sessionId))
  await s.answered()
  expect(s.box()!.value).toBe('First message, and an afterthought')
})

it('pressing send again after switching away and back sends the message once', async () => {
  const { s, gate, asked } = await sendingFromA('Only once')
  await s.open(B, '')
  await s.open(A, 'Only once')
  s.box()!.dispatchEvent(
    new KeyboardEvent('keydown', { key: 'Enter', metaKey: true, ctrlKey: true, bubbles: true }),
  )
  gate.resolve(wentTo(A.sessionId))
  await s.answered()
  expect(asked.mock.calls.length).toBe(1)
})

it('a refused Stop and send gives its words back to A, not to B', async () => {
  const { s, gate } = await sendingFromA('Stop and send meant for A', true)
  await s.open(B, '')
  gate.resolve(notSent)
  await s.open(A, 'Stop and send meant for A')
  await s.says(notSent.notSent.said)
  await s.open(B, '')
})

it('a send whose call fails keeps the words in A and leaves B alone', async () => {
  const { s, gate } = await sendingFromA('Words meant for A')
  await s.open(B, '')
  s.type('Words for B')
  gate.reject(new Error('The fictional bridge went away.'))
  await s.open(A, 'Words meant for A')
  await s.answered()
  expect(s.box()!.value).toBe('Words meant for A')
  await s.open(B, 'Words for B')
})

it('switching back as a refused send answers shows that conversation, with its words', async () => {
  const { s, gate } = await sendingFromA('Words meant for A')
  await s.open(B, '')
  // A is still being read when its send is answered, as a long history's read can be.
  const read = held()
  const normal = runtime.look.getMockImplementation()!
  runtime.look.mockImplementation(async (input) => {
    if (input.sessionId === A.sessionId) await read.promise
    return normal(input)
  })
  s.view.q(`open-session-${A.sessionId}`).click()
  gate.resolve(notSent)
  // The refusal is answered in the window before the read arrives.
  await gate.promise
  await new Promise((done) => setTimeout(done, 0))
  read.resolve(undefined)
  await expect.poll(() => s.box()?.value, { timeout: 5_000 }).toBe('Words meant for A')
  await s.says(notSent.notSent.said)
  s.type('typed after coming back')
  await s.open(B, '')
  await s.open(A, 'typed after coming back')
})

it('a send refused while the person is elsewhere says why when they come back', async () => {
  const { s, gate } = await sendingFromA('Words meant for A')
  await s.open(B, '')
  gate.resolve(notSent)
  // The refusal is handled in full while B is on screen.
  await gate.promise
  await new Promise((done) => setTimeout(done, 0))
  await s.open(A, 'Words meant for A')
  await s.says(notSent.notSent.said)
  // Said once, where it happened: the next send's answer is its own.
  expect(s.view.all('session-error').map((one) => one.textContent?.trim())).toEqual([
    notSent.notSent.said,
  ])
})

it('what a program printed as it failed is behind Details, also after coming back', async () => {
  const { s, gate } = await sendingFromA('Words meant for A')
  await s.open(B, '')
  const detail = 'ENOSPC: no space left on device'
  gate.resolve({ notSent: { ...notSent.notSent, detail } })
  await s.open(A, 'Words meant for A')
  await s.says(notSent.notSent.said)
  expect((s.view.q('error-details') as HTMLDetailsElement).open).toBe(false)
  expect(s.view.q('error-details-text').textContent).toBe(detail)
})

it('a cancelled send does not come back with the other conversation’s refusal', async () => {
  const { s, gate, asked } = await sendingFromA('Words meant for A')
  await expect.poll(() => s.view.all('interrupt-session').length).toBe(1)
  s.view.q('interrupt-session').click()
  await expect.poll(() => runtime.cancelLaunch.mock.calls.length).toBe(1)
  await s.open(B, '')
  asked.mockImplementationOnce(() => Promise.reject(new Error('The fictional refusal for B.')))
  s.type('Words for B')
  await s.press()
  await s.says('The fictional refusal for B.')
  // A's cancelled start ends after B's refusal was said.
  gate.reject(new Error('The fictional start was aborted.'))
  await new Promise((done) => setTimeout(done, 0))
  await s.open(A, 'Words meant for A')
  await s.answered()
  expect(s.view.all('session-error')).toHaveLength(0)
})
