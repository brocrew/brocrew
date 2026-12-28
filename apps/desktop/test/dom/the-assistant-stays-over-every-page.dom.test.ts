import {
  disposeRuntimeScreenFixture,
  installRuntimeScreenFixture,
  runtime,
  sessions,
} from './runtime-screen-fixture'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import { messageBoxOnScreen } from '../../src/renderer/src/composables/useMessageBoxOnScreen'
import { useOverlays } from '../../src/renderer/src/lib/overlay-store'
import type { ResumedSession } from '../../src/shared/runtime-ipc'
import { waitingCardReaders } from './a-waiting-page-with-every-card'
import { META, mount, permission, windowCleanup, type Mounted } from './harness'
import { settleFrames as settle } from './settle-dom'

const { default: RuntimeScreen } =
  await import('../../src/renderer/src/components/RuntimeScreen.vue')

beforeEach(installRuntimeScreenFixture)
const cleanUp = windowCleanup()
afterEach(async () => {
  disposeRuntimeScreenFixture()
  await cleanUp()
})

const HERE = 'fictional-market'

async function screen(width = 1200, asks = true): Promise<Mounted> {
  await page.viewport(width, 800)
  const readers = waitingCardReaders()
  Object.assign(window.api.runtime, { ...readers })
  runtime.questionsForAPerson.mockImplementation(readers.questionsForAPerson as never)
  runtime.decisionsForAPerson.mockImplementation(readers.decisionsForAPerson as never)
  runtime.attachOpen.mockResolvedValueOnce([
    {
      ...META,
      sessionId: HERE,
      handover: 'attached',
      history: {
        entries: [
          ...Array.from({ length: 30 }, (_, at) => ({
            ordinal: at,
            at: at + 1,
            event: { type: 'assistant_message', text: `Line ${at}` } as never,
          })),
          ...(asks
            ? [
                { ordinal: 30, at: 40, event: permission('req_here') as never },
                {
                  ordinal: 31,
                  at: 41,
                  event: { type: 'status', state: 'waiting_permission' } as never,
                },
              ]
            : []),
        ],
        from: 0,
        hasOlder: false,
        turnAligned: true,
      },
    } as ResumedSession,
  ])
  await sessions.attachOpen()
  const m = mount(RuntimeScreen, {}, { width, height: 800 })
  await expect.poll(() => m.all('assistant-pill').length).toBe(1)
  await settle()
  return m
}

const box = (m: Mounted) =>
  m.q('assistant').querySelector<HTMLTextAreaElement>('[data-cy="prompt-input"]')!
async function ask(m: Mounted, words: string): Promise<void> {
  if (m.all('assistant-pill').length > 0) await userEvent.click(m.q('assistant-pill'))
  await userEvent.fill(box(m), words)
  await userEvent.click(m.q('assistant').querySelector('[data-cy="send-prompt"]')!)
  await settle()
}

it.each([1200, 820])('leaves an approval and the message box free at %i wide', async (width) => {
  const m = await screen(width)
  for (const open of [false, true]) {
    if (open) await ask(m, 'Who needs me?')
    await settle()
    const over = m.q('assistant').getBoundingClientRect()
    const card = m.q('permission-card').getBoundingClientRect()
    // Beside an open panel it stands over the panel, and the messages keep their room.
    const beside = card.right <= over.left
    expect(beside || card.bottom <= over.top, `approval, open: ${open}`).toBe(true)
    const pageBox = m.q('transcript').parentElement!.querySelector('[data-cy="composer-band"]')!
    expect(pageBox.getBoundingClientRect().top).toBeGreaterThanOrEqual(over.bottom)
  }
})

it('stays while pages change, with the keyboard in it after each it opens', async () => {
  const m = await screen(1200, false)
  const pageBox = messageBoxOnScreen.value
  expect(pageBox).not.toBeNull()
  await ask(m, 'Who needs me?')
  expect(messageBoxOnScreen.value, 'the window still goes to the page’s own box').toBe(pageBox)
  expect(m.q('assistant-said').textContent).toContain('waiting')

  await userEvent.click(m.q('rail-files'))
  await settle()
  expect(m.all('assistant-lines')).toHaveLength(1)

  runtime.look.mockClear()
  const second = m.q('assistant-lines').querySelector<HTMLElement>('li:nth-child(2) button')!
  const name = second.textContent!.trim()
  await userEvent.click(second)
  await expect.poll(() => runtime.look.mock.calls.length).toBe(1)
  await expect.poll(() => m.q('assistant-said').textContent).toContain(`Opened ${name}.`)
  await settle()
  expect(document.activeElement).toBe(box(m))
})

it('closes on Escape and leaves the sheet under it open', async () => {
  const m = await screen()
  useOverlays().open({ kind: 'newAgent' })
  await settle()
  await userEvent.click(m.q('assistant-pill'))
  await expect.poll(() => document.activeElement).toBe(box(m))
  await userEvent.keyboard('{Escape}')
  await expect.poll(() => m.all('assistant-pill').length).toBe(1)
  expect(useOverlays().overlay.value).toMatchObject({ kind: 'newAgent' })
})

it('does not stop an agent at work on Escape', async () => {
  const m = await screen()
  await userEvent.click(m.q('assistant-pill'))
  await expect.poll(() => document.activeElement).toBe(box(m))
  vi.mocked(runtime.interrupt).mockClear()
  await userEvent.keyboard('{Escape}')
  await settle()
  expect(runtime.interrupt).not.toHaveBeenCalled()
})
