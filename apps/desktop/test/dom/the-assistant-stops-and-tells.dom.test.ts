import {
  disposeRuntimeScreenFixture,
  installRuntimeScreenFixture,
  runtime,
  sessions,
  walk,
} from './runtime-screen-fixture'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import type { ResumedSession } from '../../src/shared/runtime-ipc'
import { waitingCardReaders } from './a-waiting-page-with-every-card'
import { META, mount, permission, windowCleanup, type Mounted } from './harness'
import { settleFrames as settle } from './settle-dom'

const { default: RuntimeScreen } =
  await import('../../src/renderer/src/components/RuntimeScreen.vue')

const queueMessage = vi.fn()
const respondUserInput = vi.fn()
beforeEach(() => {
  installRuntimeScreenFixture()
  queueMessage.mockReset().mockResolvedValue({ outcome: 'queued', messageId: 'held' })
  respondUserInput.mockReset().mockResolvedValue({ outcome: 'taken' })
  runtime.send.mockReset().mockResolvedValue(undefined)
  Object.assign(window.api.runtime, { queueMessage, respondUserInput })
})
const cleanUp = windowCleanup()
afterEach(async () => {
  runtime.listResumable.mockReset().mockResolvedValue([])
  disposeRuntimeScreenFixture()
  await cleanUp()
})

/** The conversation of the editor, which the window starts on. */
const EDITOR = 'sess_ada'
type Doing = 'idle' | 'working' | 'waiting_permission'

async function screen(
  doing: Doing,
  question?: readonly { label: string }[],
  drawn: 'attached' | 'recorded' = 'attached',
): Promise<Mounted> {
  await page.viewport(1200, 800)
  const [asked] = (await waitingCardReaders().questionsForAPerson()).rows
  const words = structuredClone(asked!) as unknown as {
    asked: { parts: { options: readonly { label: string }[] }[] }
  }
  if (question) words.asked.parts[0]!.options = question
  runtime.questionsForAPerson.mockResolvedValue({
    ...walk(),
    rows: question ? [words as never] : [],
  })
  runtime.decisionsForAPerson.mockResolvedValue(walk())
  runtime.listResumable.mockResolvedValue([
    {
      sessionId: EDITOR,
      provider: META.provider,
      connectionId: `${META.provider}:sign-in`,
      state: {
        is: doing === 'waiting_permission' ? 'needs-you' : doing === 'idle' ? 'idle' : 'active',
      },
      running: drawn === 'recorded' ? 'unwatched' : 'in-a-window',
      cwd: '/fictional/work',
      status: doing,
      named: null,
      profileId: 'editor',
      approvalMode: 'ask',
      model: 'fern-large',
      reasoningEffort: 'high',
      planMode: null,
      adoptedAt: null,
      hasTranscript: true,
      child: null,
      lastEnding: 'completed',
      updatedAt: 1_800_000_000_000,
      ref: { provider: META.provider, sessionId: 'thread', cwd: '/fictional/work', rotation: 0 },
      resumeRefusal: null,
    },
  ] as never)
  const events = [
    ...(doing === 'waiting_permission' ? [permission('req_here')] : []),
    { type: 'status', state: doing },
  ]
  const here = {
    ...META,
    sessionId: EDITOR,
    profileId: 'editor',
    status: doing,
    handover: drawn,
    history: {
      entries: events.map((event, at) => ({ ordinal: at, at: at + 1, event: event as never })),
      from: 0,
      hasOlder: false,
      turnAligned: true,
    },
  } as ResumedSession
  if (drawn === 'attached') runtime.attachOpen.mockResolvedValueOnce([here])
  else runtime.look.mockResolvedValue(here)
  await sessions.attachOpen()
  const m = mount(RuntimeScreen, {}, { width: 1200, height: 800 })
  await expect.poll(() => m.all('assistant-pill').length).toBe(1)
  await settle()
  return m
}

const box = (m: Mounted) =>
  m.q('assistant').querySelector<HTMLTextAreaElement>('[data-cy="prompt-input"]')!
const pageBox = (m: Mounted) =>
  m.host.querySelector<HTMLTextAreaElement>('main [data-cy="prompt-input"]')!
const said = (m: Mounted) => m.q('assistant-said').textContent?.trim()
async function ask(m: Mounted, words: string): Promise<void> {
  if (m.all('assistant-pill').length > 0) await userEvent.click(m.q('assistant-pill'))
  await userEvent.fill(box(m), words)
  await userEvent.click(m.q('assistant').querySelector('[data-cy="send-prompt"]')!)
  await settle()
}

it('stops an agent at work from another page, and goes there', async () => {
  const m = await screen('working')
  await userEvent.click(m.q('rail-files'))
  await settle()
  await ask(m, 'Stop Editor')
  await expect.poll(() => said(m)).toBe('Stopping Editor.')
  expect(runtime.interrupt).toHaveBeenCalledExactlyOnceWith({ sessionId: EDITOR })
  expect(m.all('transcript')).toHaveLength(1)
  expect(document.activeElement).toBe(box(m))
})

it('sends the words, marked, and leaves what is half written there', async () => {
  const m = await screen('idle')
  await userEvent.fill(pageBox(m), 'Half a sent')
  await ask(m, 'Tell Editor we take the canal one')
  await expect.poll(() => said(m)).toBe('Sent to Editor.')
  expect(runtime.send.mock.calls.map(([input]) => input)).toEqual([
    expect.objectContaining({
      sessionId: EDITOR,
      text: 'we take the canal one\n\nvia assistant',
    }),
  ])
  expect(pageBox(m).value).toBe('Half a sent')
})

it('lets them wait behind an agent at work, as Send does', async () => {
  const m = await screen('working')
  await ask(m, 'Tell Editor to stop ordering')
  await expect.poll(() => said(m)).toBe('Editor gets it next.')
  expect(queueMessage).toHaveBeenCalledOnce()
  expect(runtime.interrupt).not.toHaveBeenCalled()
})

it.each(['Tell Editor yes', 'Stop Editor', 'Answer: yes'])(
  'does nothing to an open approval for “%s”',
  async (words) => {
    const m = await screen('waiting_permission')
    await ask(m, words)
    await expect.poll(() => said(m)).not.toBe('')
    for (const done of [runtime.send, queueMessage, runtime.interrupt, respondUserInput])
      expect(done).not.toHaveBeenCalled()
    expect(m.all('permission-card')).toHaveLength(1)
  },
)

it.each(['Tell Editor yes', 'Stop Editor'])(
  'does nothing to one on a page drawn from its record for “%s”',
  async (words) => {
    // The list still says that it works.
    const m = await screen('waiting_permission', undefined, 'recorded')
    const [row] = await window.api.runtime.listResumable()
    runtime.listResumable.mockResolvedValue([{ ...row, state: { is: 'active' } }] as never)
    m.unmount()
    const again = mount(RuntimeScreen, {}, { width: 1200, height: 800 })
    await expect.poll(() => again.all('assistant-pill').length).toBe(1)
    await settle()
    await ask(again, words)
    await expect.poll(() => said(again)).toBe('Editor waits for your answer first.')
    for (const done of [runtime.send, runtime.startAndSend, queueMessage, runtime.interrupt])
      expect(done).not.toHaveBeenCalled()
  },
)

it('answers the question on the screen where it takes only words', async () => {
  const m = await screen('idle', [])
  await ask(m, 'Answer: yes, take Martin')
  await expect.poll(() => said(m)).toBe('Answered Ada.')
  expect(respondUserInput).toHaveBeenCalledOnce()
  expect(JSON.stringify(respondUserInput.mock.calls[0])).toContain(
    'yes, take Martin\\n\\nvia assistant',
  )

  // The list holds it until it is next read.
  await ask(m, 'Answer: once more')
  await expect.poll(() => said(m)).toBe('No question is open here.')
  expect(respondUserInput).toHaveBeenCalledOnce()
  expect(box(m).value).toBe('Answer: once more')
})

it('never makes a choice', async () => {
  const m = await screen('idle', [{ label: 'The bread' }, { label: 'The tart' }])
  await ask(m, 'Answer: The tart')
  await expect.poll(() => said(m)).toBe('Choose on the card.')
  expect(respondUserInput).not.toHaveBeenCalled()
  expect(box(m).value).toBe('Answer: The tart')
})
