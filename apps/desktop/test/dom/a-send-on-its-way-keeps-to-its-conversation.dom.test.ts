import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { AuthState, ProvidersChangedMessage } from '../../src/shared/runtime-ipc'
import { forgetProfileSignIns } from '../../src/renderer/src/composables/useProfileSignIn'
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
afterEach(forgetProfileSignIns)

/** Tells the window what the app says when something of a provider changed. */
function providersMoved(): (message: ProvidersChangedMessage) => void {
  const listeners: ((message: ProvidersChangedMessage) => void)[] = []
  window.api.runtime.onProvidersChanged = (listener) => {
    listeners.push(listener)
    return () => undefined
  }
  return (message) => listeners.forEach((listener) => listener(message))
}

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

it('words added in A while its send is pending stay, and the sent ones leave', async () => {
  const { s, gate } = await sendingFromA('First message')
  await s.open(B, '')
  await s.open(A, 'First message')
  s.type('First message, and an afterthought')
  await expect.poll(() => s.box()!.value).toBe(', and an afterthought')
  gate.resolve(wentTo(A.sessionId))
  await s.answered()
  expect(s.box()!.value).toBe(', and an afterthought')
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

it('the reason a message did not go is there as long as its words are', async () => {
  const { s, gate, asked } = await sendingFromA('Words meant for A')
  gate.resolve(notSent)
  await s.says(notSent.notSent.said)
  const reasons = () => s.view.all('session-error').map((one) => one.textContent?.trim())
  for (let visit = 0; visit < 2; visit += 1) {
    await s.open(B, '')
    expect(reasons()).toEqual([])
    await s.open(A, 'Words meant for A')
    expect(reasons()).toEqual([notSent.notSent.said])
  }
  // Without the words there is nothing left to explain.
  s.type('')
  await s.open(B, '')
  await s.open(A, '')
  expect(reasons()).toEqual([])
  // Nor after a message that went.
  asked.mockImplementationOnce(async () => notSent as never)
  s.type('Refused once more')
  await s.press()
  await s.says(notSent.notSent.said)
  asked.mockImplementationOnce(async () => wentTo(A.sessionId) as never)
  await s.press()
  await s.answered()
  s.type('Typed afterwards')
  await s.open(B, '')
  await s.open(A, 'Typed afterwards')
  expect(reasons()).toEqual([])
})

it.each([
  { found: 'still missing', auth: { state: 'absent', reason: 'Fictional.' }, boxes: 1, said: 0 },
  { found: 'unreadable', auth: { state: 'unknown', reason: 'Fictional.' }, boxes: 0, said: 1 },
  {
    found: 'working',
    auth: { state: 'usable', login: 'account', expiresAt: null },
    boxes: 0,
    said: 0,
  },
] as const)('a refused sign-in found $found on coming back', async ({ auth, boxes, said }) => {
  const check = vi.fn(async (): Promise<AuthState> => ({ state: 'absent', reason: 'Fictional.' }))
  const tell = providersMoved()
  Object.assign(window.api.runtime, { checkProviderAuth: check })
  const { s, gate } = await sendingFromA('Words meant for A')
  gate.resolve({ notSent: { ...notSent.notSent, launch: 'sign-in' } })
  await expect.poll(() => s.view.all('pane-sign-in').length).toBe(1)
  expect(s.view.all('session-error')).toHaveLength(0)
  await s.open(B, '')
  tell({ what: 'connections', provider: 'claude', metadataOnly: true })
  let answer!: () => void
  check.mockImplementation(() => new Promise((done) => (answer = () => done(auth))))
  await s.open(A, 'Words meant for A')
  await expect.poll(() => answer).toBeDefined()
  answer()
  await expect.poll(() => s.view.all('pane-sign-in').length).toBe(boxes)
  expect(s.view.all('session-error')).toHaveLength(said)
})

it('the reason goes to the conversation that took its place, and with its next message', async () => {
  const { s, gate, asked } = await sendingFromA('Words meant for A')
  gate.resolve(notSent)
  await s.says(notSent.notSent.said)
  await s.open(B, '')
  const normal = runtime.look.getMockImplementation()!
  runtime.look.mockImplementation(async (input) =>
    input.sessionId === A.sessionId
      ? { ...(await normal(input)), sessionId: 'sess_after' }
      : normal(input),
  )
  const again = async () => {
    s.view.q(`open-session-${A.sessionId}`).click()
    await expect.poll(() => s.box()?.value).toBe('')
  }
  await again()
  await s.says(notSent.notSent.said)
  asked.mockImplementationOnce(async () => wentTo('sess_after') as never)
  s.type('A newer message')
  await s.press()
  await s.answered()
  await s.open(B, '')
  await again()
  expect(s.view.all('session-error')).toHaveLength(0)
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

it.each([
  { moved: { what: 'connections', provider: 'claude' }, stays: 0 },
  { moved: { what: 'connections', provider: 'codex' }, stays: 1 },
  { moved: { what: 'models', provider: 'claude' }, stays: 1 },
] as const)(
  'after a change of $moved.what for $moved.provider, a kept reason of Claude shows $stays times',
  async ({ moved, stays }) => {
    const tell = providersMoved()
    const { s, gate } = await sendingFromA('Words meant for A')
    gate.resolve(notSent)
    await s.says(notSent.notSent.said)
    await s.open(B, '')
    tell({ ...moved, metadataOnly: true })
    await s.open(A, 'Words meant for A')
    await expect.poll(() => s.view.all('session-error').length).toBe(stays)
  },
)
