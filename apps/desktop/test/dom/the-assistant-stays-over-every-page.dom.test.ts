import {
  agentBookAnswers,
  disposeRuntimeScreenFixture,
  installRuntimeScreenFixture,
  runtime,
  sessions,
  walk,
} from './runtime-screen-fixture'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import { messageBoxOnScreen } from '../../src/renderer/src/composables/useMessageBoxOnScreen'
import { useOverlays } from '../../src/renderer/src/lib/overlay-store'
import type { ResumedSession } from '../../src/shared/runtime-ipc'
import { waitingCardReaders } from './a-waiting-page-with-every-card'
import { META, mount, permission, windowCleanup, type Mounted } from './harness'
import { standInForMainsCount } from './mains-waiting-count'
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

async function screen(
  width = 1200,
  asks = true,
  readers: Partial<ReturnType<typeof waitingCardReaders>> = waitingCardReaders(),
): Promise<Mounted> {
  await page.viewport(width, 800)
  Object.assign(window.api.runtime, { ...readers })
  const none = async () => walk()
  runtime.questionsForAPerson.mockImplementation((readers.questionsForAPerson ?? none) as never)
  runtime.decisionsForAPerson.mockImplementation((readers.decisionsForAPerson ?? none) as never)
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

it('says that nothing waits only once the page of Waiting on you would', async () => {
  const main = standInForMainsCount(0)
  runtime.decisionsForAPerson.mockResolvedValue(walk())
  let answer!: (read: ReturnType<typeof walk>) => void
  runtime.questionsForAPerson.mockReturnValue(new Promise((done) => (answer = done)))
  const m = mount(RuntimeScreen, {}, { width: 1200, height: 800 })
  await expect.poll(() => m.all('assistant-pill').length).toBe(1)
  await ask(m, 'Who needs me?')
  expect(m.q('assistant-said').textContent).toContain('Still reading')

  answer(walk())
  main.push(1)
  await settle()
  await ask(m, 'Who needs me?')
  expect(m.q('assistant-said').textContent).toContain('Still reading')
  main.push(0)
  await settle()
  await ask(m, 'Who needs me?')
  expect(m.q('assistant-said').textContent).toContain('Nothing needs you.')
})

it('keeps a notice in sight above it, also under the pointer and moved by hand', async () => {
  const m = await screen()
  await userEvent.hover(m.q('assistant-pill'))
  await settle()
  useOverlays().notify('Couldn’t reach that question.')
  await settle()
  const [over] = m.all('toast')
  expect(over!.getBoundingClientRect().bottom).toBeLessThanOrEqual(
    m.q('assistant').getBoundingClientRect().top,
  )
  localStorage.setItem('brobot2.assistantPlace', '1 1')
  m.unmount()
  const again = await screen()
  const toast = again.all('toast')[0]!.getBoundingClientRect()
  const hit = document.elementFromPoint(toast.right - 20, toast.top + toast.height / 2)
  expect(hit?.closest('[data-cy="toast"]')).not.toBeNull()
})

it('does not say that it opened a card it could not reach', async () => {
  const { questionsForAPerson } = waitingCardReaders()
  const m = await screen(1200, false, { questionsForAPerson })
  await ask(m, 'Who needs me?')
  await ask(m, 'Open the first')
  await expect.poll(() => m.all('toast')[0]?.textContent).toContain('Couldn')
  expect(m.q('assistant-said').textContent).not.toContain('Opened')
})

it('closes a sheet before it opens something behind it', async () => {
  const m = await screen()
  await ask(m, 'Who needs me?')
  useOverlays().open({ kind: 'newAgent' })
  await settle()
  await ask(m, 'Open the first')
  await expect.poll(() => m.q('assistant-said').textContent).toContain('Opened')
  expect(useOverlays().overlay.value).toBeNull()
  await settle()
  expect(document.activeElement).toBe(box(m))
})

it('leaves a sheet with half-written rules open, and opens nothing behind it', async () => {
  const m = await screen()
  Object.assign(window.api.runtime, agentBookAnswers().book)
  useOverlays().open({ kind: 'agentProfile', profileSlug: 'editor', section: 'rules' })
  await expect.poll(() => m.all('own-instructions-edit').length).toBe(1)
  await userEvent.click(m.q('own-instructions-edit'))
  await userEvent.type(m.q('own-instructions-text'), 'Always say')
  await ask(m, 'Who needs me?')
  runtime.look.mockClear()
  await ask(m, 'Open the first')
  expect(m.q('assistant-said').textContent).toContain('Close what is open in front first.')
  expect((m.q('own-instructions-text') as HTMLTextAreaElement).value).toBe('Always say')
  expect(runtime.look).not.toHaveBeenCalled()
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
