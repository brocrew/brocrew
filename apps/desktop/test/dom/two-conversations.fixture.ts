import { expect, onTestFinished } from 'vitest'
import { page } from 'vitest/browser'
import type { ResumableSessionInfo } from '../../src/shared/runtime-ipc'
import { META, mount } from './harness'
import { openableRow } from './ordinary-rail-rows.fixture'
import { runtime } from './runtime-screen-fixture'

const { default: RuntimeScreen } =
  await import('../../src/renderer/src/components/RuntimeScreen.vue')

/** Two conversations nothing runs, on the real screen, and the bridge's answers to a send. */
export const A: ResumableSessionInfo = openableRow('/work/notes', 2)
export const B: ResumableSessionInfo = {
  ...openableRow('/work/other', 1),
  sessionId: 'sess_other',
  ref: { provider: 'claude', sessionId: 'thread-2', cwd: '/work/other', rotation: 0 },
}

export async function screen() {
  window.api.runtime.listResumable = async () => [A, B]
  // RuntimeScreen takes the viewport width. Keep the panel beside the composer we send from.
  const original = { width: window.innerWidth, height: window.innerHeight }
  onTestFinished(() => page.viewport(original.width, original.height))
  const size = { width: 1300, height: 850 }
  await page.viewport(size.width, size.height)
  const view = mount(RuntimeScreen, {}, size)
  await expect.poll(() => view.all(`open-session-${A.sessionId}`).length).toBe(1)
  const box = () => view.all('prompt-input')[0] as HTMLTextAreaElement | undefined
  const open = async (row: ResumableSessionInfo, expected: string) => {
    view.q(`open-session-${row.sessionId}`).click()
    await expect
      .poll(() => view.all('prompt-input').length === 1 && box()?.value, { timeout: 5_000 })
      .toBe(expected)
    expect(view.all('session-drawer')[0]?.dataset.fit).not.toBe('overlay')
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

export const notSent = {
  notSent: {
    refusedBy: 'before-the-start',
    said: 'The fictional provider refused.',
    launch: null,
    running: null,
  },
}
export const wentTo = (sessionId: string) => ({
  sent: {
    ...META,
    sessionId,
    handover: 'recorded',
    history: { entries: [], from: 0, hasOlder: false, turnAligned: true },
  },
})

/** Types `words` in A, presses send, and holds the host's answer to it. */
export async function sendingFromA(words: string, stopAndSend = false) {
  const gate = held()
  const asked = runtime.startAndSend.mockReset().mockImplementation(() => gate.promise as never)
  const s = await screen()
  await s.open(A, '')
  s.type(words)
  await s.press(stopAndSend)
  await expect.poll(() => asked.mock.calls.length, { timeout: 5_000 }).toBe(1)
  return { s, gate, asked }
}

export function held() {
  let resolve!: (value: unknown) => void
  let reject!: (error: unknown) => void
  const promise = new Promise((yes, no) => {
    resolve = yes
    reject = no
  })
  return { promise, resolve, reject }
}
