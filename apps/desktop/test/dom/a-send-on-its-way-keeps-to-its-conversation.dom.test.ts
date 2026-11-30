import { afterEach, beforeEach, expect, it } from 'vitest'
import type { ResumableSessionInfo } from '../../src/shared/runtime-ipc'
import { META, mount } from './harness'
import { openableRow } from './ordinary-rail-rows.fixture'
import {
  disposeRuntimeScreenFixture,
  installRuntimeScreenFixture,
  runtime,
} from './runtime-screen-fixture'

const { default: RuntimeScreen } =
  await import('../../src/renderer/src/components/RuntimeScreen.vue')
// A message still on its way keeps to the conversation it was typed in, however the person moves
// between conversations before the host answers. Fictional conversations and a held bridge answer.
beforeEach(installRuntimeScreenFixture)
afterEach(disposeRuntimeScreenFixture)

const A: ResumableSessionInfo = openableRow('/work/notes', 2)
const B: ResumableSessionInfo = {
  ...openableRow('/work/other', 1),
  sessionId: 'sess_other',
  ref: { provider: 'claude', sessionId: 'thread-2', cwd: '/work/other', rotation: 0 },
}

async function screen() {
  window.api.runtime.listResumable = async () => [A, B]
  const view = mount(RuntimeScreen, {}, { width: 1300, height: 850 })
  await expect.poll(() => view.all(`open-session-${A.sessionId}`).length).toBe(1)
  const box = () => view.all('prompt-input')[0] as HTMLTextAreaElement | undefined
  const open = async (row: ResumableSessionInfo, expected: string) => {
    view.q(`open-session-${row.sessionId}`).click()
    await expect
      .poll(() => view.all('prompt-input').length === 1 && box()?.value, { timeout: 5_000 })
      .toBe(expected)
  }
  const type = (text: string) => {
    box()!.value = text
    box()!.dispatchEvent(new Event('input', { bubbles: true }))
  }
  const press = async (shift = false) => {
    await expect
      .poll(() => (view.all('send-prompt')[0] as HTMLButtonElement | undefined)?.disabled)
      .toBe(false)
    box()!.dispatchEvent(
      new KeyboardEvent('keydown', {
        key: 'Enter',
        metaKey: true,
        ctrlKey: true,
        shiftKey: shift,
        bubbles: true,
      }),
    )
  }
  /** The composer on screen has its answer: it no longer says it is sending. */
  const answered = () =>
    expect
      .poll(() => view.all('composer-hint')[0]?.textContent?.trim(), { timeout: 5_000 })
      .not.toBe('Sending…')
  const says = (words: string) =>
    expect.poll(() => view.host.textContent, { timeout: 5_000 }).toContain(words)
  return { view, box, open, type, press, answered, says }
}

const notSent = {
  notSent: {
    refusedBy: 'before-the-start',
    said: 'The fictional provider refused.',
    launch: null,
    running: null,
  },
}
const wentTo = (sessionId: string) => ({
  sent: {
    ...META,
    sessionId,
    handover: 'recorded',
    history: { entries: [], from: 0, hasOlder: false, turnAligned: true },
  },
})

/** Types `words` in A, presses send, and holds the host's answer to it. */
async function sendingFromA(words: string, stopAndSend = false) {
  const gate = held()
  const asked = runtime.startAndSend.mockReset().mockImplementation(() => gate.promise as never)
  const s = await screen()
  await s.open(A, '')
  s.type(words)
  await s.press(stopAndSend)
  await expect.poll(() => asked.mock.calls.length, { timeout: 5_000 }).toBe(1)
  return { s, gate, asked }
}

function held() {
  let resolve!: (value: unknown) => void
  let reject!: (error: unknown) => void
  const promise = new Promise((yes, no) => {
    resolve = yes
    reject = no
  })
  return { promise, resolve, reject }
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
  s.type('typed after coming back')
  await s.open(B, '')
  await s.open(A, 'typed after coming back')
})
