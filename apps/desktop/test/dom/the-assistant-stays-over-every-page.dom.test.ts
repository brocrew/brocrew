import {
  anAssistant,
  disposeRuntimeScreenFixture,
  installRuntimeScreenFixture,
  runtime,
  sessions,
} from './runtime-screen-fixture'
import { afterEach, beforeEach, expect, it, onTestFinished, vi } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import { messageBoxOnScreen } from '../../src/renderer/src/composables/useMessageBoxOnScreen'
import { useOverlays } from '../../src/renderer/src/lib/overlay-store'
import type { AsksWindow } from '../../src/shared/asked-of-window'
import type { PermissionDecision, ResumedSession } from '../../src/shared/runtime-ipc'
import { META, mount, permission, visible, windowCleanup, type Mounted } from './harness'
import { settleFrames as settle } from './settle-dom'
import { inertVoice } from '../lib/inert-window-api'

const { default: RuntimeScreen } =
  await import('../../src/renderer/src/components/RuntimeScreen.vue')

beforeEach(installRuntimeScreenFixture)
const cleanUp = windowCleanup()
afterEach(async () => {
  disposeRuntimeScreenFixture()
  await cleanUp()
})

const HERE = 'fictional-market'
const DESK = 'fictional-desk'
const YESTERDAY = [
  { type: 'user_turn', text: 'Yesterday’s question' },
  { type: 'assistant_message', text: 'Yesterday’s answer.' },
] as const

/** The window over a conversation with an approval, and the assistant's events. */
async function screen(width = 1200, asks = true, starts = true) {
  await page.viewport(width, 800)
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
  const tells = anAssistant(DESK, YESTERDAY)
  if (!starts) {
    runtime.resume.mockReset().mockRejectedValueOnce(new Error('signed out'))
    runtime.look.mockImplementationOnce(async ({ sessionId }) => ({
      ...META,
      sessionId,
      handover: 'recorded',
      history: {
        entries: YESTERDAY.map((event, at) => ({ ordinal: at + 1, at: at + 1, event })),
        from: 0,
        hasOlder: false,
        turnAligned: true,
      },
    }))
  }
  await sessions.attachOpen()
  const m = mount(RuntimeScreen, {}, { width, height: 800 })
  await expect.poll(() => m.all('assistant-button').length).toBe(1)
  if (starts) await expect.poll(() => sessions.isLive(DESK)).toBe(true)
  await settle()
  return { m, tells }
}

const box = (m: Mounted) =>
  m.q('assistant').querySelector<HTMLTextAreaElement>('[data-cy="prompt-input"]')!
const isOpen = (m: Mounted) => m.q('assistant-button').ariaExpanded === 'true'
async function openIt(m: Mounted): Promise<void> {
  await userEvent.click(m.q('assistant-button'))
  await expect.poll(() => document.activeElement).toBe(box(m))
  // It grows out of its button first.
  await expect.poll(() => m.q('assistant').className).not.toContain('out-of-it')
  await expect.poll(() => m.q('assistant').getAnimations()).toHaveLength(0)
}
async function ask(m: Mounted, words: string): Promise<void> {
  await userEvent.fill(box(m), words)
  await userEvent.click(m.q('assistant').querySelector('[data-cy="send-prompt"]')!)
  await settle()
}

it('shows no button while it is switched off, and starts nothing', async () => {
  const m = mount(RuntimeScreen, {}, { width: 1200, height: 800 })
  await expect.poll(() => runtime.assistant.mock.calls.length).toBe(1)
  await settle()
  expect(m.all('assistant-button')).toHaveLength(0)
  expect(runtime.resume).not.toHaveBeenCalled()
})

it('starts its program with the window, and leaves the page as it was', async () => {
  const { m } = await screen()
  expect(runtime.resume).toHaveBeenCalledOnce()
  expect(runtime.resume.mock.lastCall![0]).toMatchObject({ sessionId: DESK })
  expect(m.q('conversation-pane').dataset.sessionId).toBe(HERE)
  expect(isOpen(m)).toBe(false)
})

it.each([1200, 820])('leaves an approval and the message box free at %i wide', async (width) => {
  const { m } = await screen(width)
  const over = m.q('assistant-button').getBoundingClientRect()
  const card = m.q('permission-card').getBoundingClientRect()
  expect(card.right <= over.left || card.bottom <= over.top).toBe(true)
  const pageBox = m.q('transcript').parentElement!.querySelector('[data-cy="composer-band"]')!
  expect(pageBox.getBoundingClientRect().top).toBeGreaterThanOrEqual(over.bottom)
  await openIt(m)
  const popup = m.q('assistant').getBoundingClientRect()
  expect(popup.bottom).toBeLessThanOrEqual(over.top)
  expect(popup.right).toBeCloseTo(over.right, 0)
  expect(popup.top).toBeGreaterThanOrEqual(0)
})

it('sends every sentence as it is said, with what is on the screen beside it', async () => {
  const { m } = await screen()
  await openIt(m)
  await ask(m, 'Stop everyone')
  await expect.poll(() => runtime.send.mock.calls.length).toBe(1)
  expect(runtime.interrupt).not.toHaveBeenCalled()
  const [sent] = runtime.send.mock.lastCall as [{ onScreen: string }]
  expect(sent).toMatchObject({ sessionId: DESK, text: 'Stop everyone' })
  expect(sent.onScreen).toContain(`conversation ${HERE}`)
  expect(sent.onScreen).toContain('(request req_here)')
  expect(sent.onScreen, 'not its own window').not.toContain('Stop everyone')
  expect(box(m).value).toBe('')
  expect(document.activeElement, 'ready for the next sentence').toBe(box(m))
})

it('shows the words, the work and the answer, and nothing from before the window started', async () => {
  const { m, tells } = await screen()
  await openIt(m)
  expect(m.all('assistant-answer')).toHaveLength(0)
  expect(m.all('assistant-heard')).toHaveLength(0)
  await ask(m, 'What is on the menu?')
  expect(m.q('assistant-heard').textContent).toContain('What is on the menu?')
  expect(m.all('assistant-answer')).toHaveLength(0)

  tells({ type: 'user_turn', text: 'What is on the menu?' }, { type: 'status', state: 'working' })
  await expect.poll(() => m.q('assistant-doing').textContent).toMatch(/…$/)
  expect(m.q('assistant-button').dataset.look).toBe('working')

  tells(
    { type: 'assistant_message', text: 'Soup:\n\n1. Leek\n2. Onion' },
    { type: 'status', state: 'idle' },
  )
  await expect.poll(() => m.all('assistant-answer').length).toBe(1)
  expect(m.q('assistant-answer').querySelectorAll('ol > li')).toHaveLength(2)
  expect(m.q('assistant-answer').clientWidth).toBeGreaterThan(300)
  expect(m.q('assistant').querySelector('.msg-body')!.clientWidth, 'as wide as its window').toBe(
    m.q('assistant-answer').clientWidth,
  )
  expect(m.q('assistant-doing').textContent).toBe('')
  expect(m.q('assistant-button').dataset.look).toBe('rest')
})

it('keeps closed while it answers someone else, and shows what it wrote once it is opened', async () => {
  const { m, tells } = await screen(1200, false)
  await openIt(m)
  await ask(m, 'What is on the menu?')
  tells(
    { type: 'user_turn', text: 'What is on the menu?' },
    { type: 'assistant_message', text: 'Soup.' },
  )
  await expect.poll(() => m.all('assistant-answer').length).toBe(1)
  expect(m.q('assistant-heard').textContent).toContain('What is on the menu?')
  await userEvent.keyboard('{Escape}')
  const pageBox = m.q('composer-band').querySelector<HTMLElement>('[data-cy="prompt-input"]')!
  pageBox.focus()

  const from = { attribution: 'app_authored', relayedFrom: 'sess_ada' } as const
  tells(
    { type: 'user_turn', text: 'The oven is broken.', ...from },
    { type: 'status', state: 'working' },
  )
  await expect.poll(() => m.q('assistant-button').dataset.look).toBe('working')
  tells(
    { type: 'assistant_message', text: 'Ada says the oven is broken.' },
    { type: 'status', state: 'idle' },
  )
  await expect.poll(() => m.q('assistant-button').dataset.look).toBe('rest')
  expect(isOpen(m)).toBe(false)
  expect(document.activeElement).toBe(pageBox)

  await openIt(m)
  expect(m.q('assistant-answer').textContent).toContain('Ada says the oven is broken.')
  expect(m.all('assistant-heard'), 'it does not answer the person’s words').toHaveLength(0)
})

it('leaves both buttons in its corner free where nothing the person said stands above', async () => {
  const { m, tells } = await screen(1024)
  await openIt(m)
  const from = { attribution: 'app_authored', relayedFrom: 'sess_ada' } as const
  const free = (what: string): void => {
    expect(m.all('assistant-heard'), what).toHaveLength(0)
    for (const cy of ['assistant-close', 'assistant-whole']) {
      const { left, top, width, height } = m.q(cy).getBoundingClientRect()
      // Inside its round corners.
      for (const x of [6, width / 2, width - 6])
        for (const y of [6, height / 2, height - 6])
          expect(
            document.elementFromPoint(left + x, top + y)?.closest('button'),
            `${what}, ${cy} at ${x}, ${y}`,
          ).toBe(m.q(cy))
    }
  }
  tells(
    { type: 'user_turn', text: 'The oven is broken.', ...from },
    { type: 'assistant_message', text: 'Noted.' },
    { type: 'status', state: 'idle' },
  )
  await expect.poll(() => m.all('assistant-answer').length).toBe(1)
  free('a short answer')
  tells(
    { type: 'user_turn', text: 'It is repaired.', ...from },
    { type: 'status', state: 'working' },
    { type: 'turn', state: 'failed', nextStep: 'The kitchen is closed until the evening.' },
    { type: 'status', state: 'idle' },
  )
  await expect.poll(() => m.all('assistant-trouble').length).toBe(1)
  free('a fault')
  tells({ type: 'user_turn', text: 'May I?', ...from }, permission('req_desk'), {
    type: 'status',
    state: 'waiting_permission',
  })
  await expect
    .poll(() => m.q('assistant').querySelectorAll('[data-cy="permission-card"]').length)
    .toBe(1)
  free('a card')

  await userEvent.click(m.q('assistant-whole'))
  await expect.poll(() => m.q('conversation-pane').dataset.sessionId).toBe(DESK)
  await userEvent.click(m.q('assistant-close'))
  await expect.poll(() => isOpen(m)).toBe(false)
})

/**
 * What the assistant asks of the window, as main hands it over; an agent it writes to is busy.
 * `leadsTo`: the conversation that what it names opens.
 */
function askedByTheAssistant(leadsTo = 'fictional-harbour') {
  let askWindow: AsksWindow | undefined
  const queueMessage = vi.fn(async () => ({ outcome: 'queued', messageId: 'held' }))
  window.api = {
    ...window.api,
    onAskedOfWindow: (listener) => {
      askWindow = listener
      return () => {}
    },
  }
  Object.assign(window.api.runtime, { queueMessage })
  runtime.resolveLink.mockResolvedValue({
    state: 'available',
    kind: 'conversation',
    title: 'Harbour log',
    status: 'Idle',
    opens: { sessionId: leadsTo },
  })
  const asks = (asked: Record<string, string>) =>
    askWindow!({ target: 'W3', by: DESK, ...asked } as unknown as Parameters<AsksWindow>[0])
  return { queueMessage, asks, write: (words: string) => asks({ kind: 'write', words }) }
}
const wentIn = (m: Mounted) => m.all('assistant-went').map((line) => line.textContent!.trim())
/** Its window with its button at `place`, once eight long messages went at the person's word. */
async function afterEightMessages(place: string) {
  localStorage.setItem('brobot2.assistantPlace', place)
  const { write } = askedByTheAssistant()
  const made = await screen()
  await openIt(made.m)
  await ask(made.m, 'Tell everybody')
  made.tells({ type: 'user_turn', text: 'Tell everybody' })
  await settle()
  for (let at = 0; at < 8; at++) await write('word '.repeat(60))
  return made
}

it('shows the exact words it passed on, until the person speaks again', async () => {
  const { queueMessage, write } = askedByTheAssistant()
  const { m, tells } = await screen()
  await openIt(m)
  const words = () => wentIn(m)
  await ask(m, 'Tell the harbour that the boat is late')
  tells({ type: 'user_turn', text: 'Tell the harbour that the boat is late' })
  await settle()
  await write('The boat is late.')
  tells({ type: 'assistant_message', text: 'Told the harbour.' }, { type: 'status', state: 'idle' })
  await expect.poll(words).toEqual(['To Harbour log: “The boat is late.”'])
  const gap =
    m.q('assistant-went').getBoundingClientRect().top -
    m.q('assistant-answer').querySelector('.msg')!.getBoundingClientRect().bottom
  expect(gap).toBeCloseTo(8, 0)
  queueMessage.mockRejectedValueOnce(new Error('This is open in another window. Write there.'))
  await write('And the crew is hungry.')
  expect(words(), 'nothing that did not go').toHaveLength(1)

  await ask(m, 'Thank you')
  expect(words()).toEqual([])
  tells({ type: 'user_turn', text: 'Thank you' })
  await write('word '.repeat(200))
  await expect.poll(() => words().length).toBe(1)
  expect(m.q('assistant-went').clientHeight, 'three lines of many words').toBeLessThan(70)
  // Said on its own page instead of in the window.
  tells({ type: 'user_turn', text: 'And now?' })
  await expect.poll(words).toEqual([])
})

it.each(['1 1', '1 0.5'])(
  'keeps the answer and the message box in sight however many messages went, from %s',
  async (place) => {
    const { m, tells } = await afterEightMessages(place)
    tells(
      { type: 'assistant_message', text: 'I told everybody. '.repeat(8) },
      { type: 'status', state: 'idle' },
    )
    await expect.poll(() => m.all('assistant-went').length).toBe(8)
    await expect.poll(() => m.q('assistant-answer').querySelector('.msg')).not.toBeNull()
    await settle()
    const part = m.q('assistant-answer')
    const answer = part.querySelector('.msg-body')!.getBoundingClientRect()
    const seen = part.getBoundingClientRect()
    expect(answer.top).toBeGreaterThanOrEqual(seen.top - 1)
    expect(seen.bottom - answer.top, 'the answer is there to read').toBeGreaterThan(60)
    const { left, top, width, height } = box(m).getBoundingClientRect()
    expect(document.elementFromPoint(left + width / 2, top + height / 2)).toBe(box(m))
    part.scrollTop = part.scrollHeight
    const last = m.all('assistant-went').at(-1)!.getBoundingClientRect()
    expect(last.bottom, 'the last message can be scrolled to').toBeLessThanOrEqual(seen.bottom + 1)
  },
)

it.each(['1 1', '1 0.5'])(
  'makes room for an approval that opens after several messages, from %s',
  async (place) => {
    const { m, tells } = await afterEightMessages(place)
    tells({ type: 'assistant_message', text: 'I told everybody.' })
    await expect.poll(() => wentIn(m).length).toBe(8)
    tells(permission('req_desk'), { type: 'status', state: 'waiting_permission' })
    const card = () => m.q('assistant').querySelector('[data-cy="permission-card"]')
    await expect.poll(card).not.toBeNull()
    await settle()
    const [seen, over] = [card()!, m.q('assistant')].map((one) => one.getBoundingClientRect())
    const inView = Math.min(seen!.bottom, over!.bottom) - seen!.top
    expect(inView, 'the card is there to see').toBeGreaterThan(Math.min(150, seen!.height - 1))
    tells({ type: 'request_resolved', id: 'req_desk' }, { type: 'status', state: 'working' })
    // Once it is answered, they come back.
    await expect.poll(() => wentIn(m).length).toBe(8)
  },
)

it('shows what went from a message box as the person had changed it', async () => {
  const { queueMessage, asks } = askedByTheAssistant(HERE)
  const { m } = await screen(1200, false)
  await expect(asks({ kind: 'draft', words: 'read the menu' })).resolves.toMatchObject({
    done: true,
  })
  expect(wentIn(m), 'it is not sent yet').toEqual([])
  const pageBox = m.q('composer-band').querySelector<HTMLElement>('[data-cy="prompt-input"]')!
  await userEvent.fill(pageBox, 'read the menu twice')
  await expect(asks({ kind: 'send-draft' })).resolves.toMatchObject({ done: true })
  expect(queueMessage).toHaveBeenCalledOnce()
  await expect
    .poll(() => wentIn(m))
    .toEqual([expect.stringMatching(/^To .+: “read the menu twice”$/)])
})

it('shows what began a new conversation, and nothing where it did not go', async () => {
  const { asks } = askedByTheAssistant()
  const { m } = await screen()
  const starts = async (words: string) => {
    const meta = { ...META, sessionId: words, profileId: 'editor' }
    runtime.createSession.mockResolvedValueOnce(meta as never)
    return asks({ kind: 'start', target: 'Editor', words })
  }
  runtime.send.mockRejectedValueOnce(new Error('a fictional reason'))
  await expect(starts('hello')).resolves.toMatchObject({ done: false })
  expect(wentIn(m)).toEqual([])
  runtime.send.mockResolvedValue(undefined as never)
  await expect(starts('read the menu')).resolves.toMatchObject({ done: true })
  await expect.poll(() => wentIn(m)).toEqual(['To Editor: “read the menu”'])
})

it('opens the conversation a line of its answer names, with the mouse and with the keyboard', async () => {
  runtime.resolveLink.mockResolvedValue({
    state: 'available',
    kind: 'conversation',
    title: 'The market',
    status: 'Needs you',
    opens: { sessionId: HERE },
  })
  const { m, tells } = await screen()
  await openIt(m)
  tells(
    { type: 'user_turn', text: 'Who needs me?' },
    {
      type: 'assistant_message',
      text: `One is waiting:\n\n- [The market](brocrew://conversation/${HERE}): May the loaf cost more?`,
    },
    { type: 'status', state: 'idle' },
  )
  const line = () => m.q('assistant').querySelector<HTMLElement>('[data-cy="message-link"]')!
  await expect.poll(line).not.toBeNull()
  const presses = {
    mouse: () => userEvent.click(line()),
    keyboard: async () => {
      box(m).focus()
      for (let tabs = 0; tabs < 6 && document.activeElement !== line(); tabs++)
        await userEvent.keyboard('{Shift>}{Tab}{/Shift}')
      expect(document.activeElement).toBe(line())
      await userEvent.keyboard('{Enter}')
    },
  }
  for (const [how, press] of Object.entries(presses)) {
    await userEvent.click(m.q('new-conversation'))
    await expect.poll(() => m.all('conversation-pane').length, { message: how }).toBe(0)
    await press()
    await expect
      .poll(() => m.all('conversation-pane').map((pane) => pane.dataset.sessionId), {
        message: how,
      })
      .toEqual([HERE])
    expect(isOpen(m), `${how}: its window stays`).toBe(true)
  }
})

it('says why a turn failed, in the words the conversation has for it', async () => {
  const { m, tells } = await screen()
  await openIt(m)
  await ask(m, 'What is on the menu?')
  tells(
    { type: 'user_turn', text: 'What is on the menu?' },
    { type: 'status', state: 'working' },
    { type: 'turn', state: 'failed', nextStep: 'The kitchen is closed.' },
    { type: 'status', state: 'idle' },
  )
  await expect
    .poll(() => m.all('assistant-trouble')[0]?.textContent)
    .toContain('The kitchen is closed.')
})

it('keeps the message box in sight under a long answer', async () => {
  const { m, tells } = await screen()
  await openIt(m)
  await ask(m, 'Everything, please')
  tells(
    { type: 'user_turn', text: 'Everything, please' },
    { type: 'assistant_message', text: 'A line of the answer.\n\n'.repeat(60) },
  )
  await expect.poll(() => m.all('assistant-answer').length).toBe(1)
  const popup = m.q('assistant').getBoundingClientRect()
  expect(popup.top).toBeGreaterThanOrEqual(m.q('app-titlebar').getBoundingClientRect().bottom)
  expect(popup.bottom).toBeLessThan(m.q('assistant-button').getBoundingClientRect().top)
  expect(box(m).getBoundingClientRect().bottom).toBeLessThan(popup.bottom)
  expect(m.q('assistant-heard').getBoundingClientRect().top).toBeGreaterThan(popup.top)
  const answer = m.q('assistant-answer')
  expect(answer.scrollHeight).toBeGreaterThan(answer.clientHeight)
  const fades = (): string => getComputedStyle(answer).getPropertyValue('--more')
  await expect.poll(fades, { message: 'there is more below' }).toBe('40px')
  answer.scrollTop = answer.scrollHeight
  await expect.poll(fades).toBe('0px')
})

it('gives the words back when they did not go', async () => {
  const { m } = await screen()
  runtime.send.mockRejectedValueOnce(new Error('a fictional fault'))
  await openIt(m)
  await ask(m, 'What is on the menu?')
  await expect.poll(() => box(m).value).toBe('What is on the menu?')
  expect(m.all('assistant-trouble')).toHaveLength(1)
})

it('gives them back beside what was typed since', async () => {
  const { m } = await screen()
  let refuse!: (cause: Error) => void
  runtime.send.mockImplementationOnce(() => new Promise((_, reject) => (refuse = reject)))
  await openIt(m)
  await ask(m, 'What is on the menu?')
  await userEvent.fill(box(m), 'And for how many?')
  refuse(new Error('a fictional fault'))
  await expect.poll(() => box(m).value).toBe('And for how many?\n\nWhat is on the menu?')
})

it('shows nothing old when its program cannot start with the window', async () => {
  const { m } = await screen(1200, true, false)
  await expect.poll(() => sessions.get(DESK)?.meta ?? null).not.toBeNull()
  await openIt(m)
  await settle()
  expect(m.all('assistant-answer')).toHaveLength(0)
  expect(m.all('assistant-heard')).toHaveLength(0)
})

it('begins anew when its conversation is deleted', async () => {
  const { m } = await screen()
  runtime.look.mockClear()
  runtime.assistant.mockResolvedValue({ on: true, conversation: null })
  sessions.forget(DESK, 'archived-or-deleted')
  await expect.poll(() => runtime.assistant.mock.calls.length).toBe(2)
  await settle()
  expect(m.all('assistant-first')).toHaveLength(1)
  expect(m.all('assistant-button')).toHaveLength(1)
  expect(runtime.look).not.toHaveBeenCalled()
})

it('asks once for a conversation that cannot be read', async () => {
  await screen()
  runtime.look.mockClear()
  runtime.look.mockRejectedValueOnce(new Error('a fictional fault'))
  sessions.forget(DESK, 'archived-or-deleted')
  await expect.poll(() => runtime.look.mock.calls.length).toBe(1)
  await new Promise((resolve) => setTimeout(resolve, 200))
  expect(runtime.look).toHaveBeenCalledOnce()
})

it('answers its own card there', async () => {
  const { m, tells } = await screen()
  const respondPermission = vi.fn(async () => {})
  Object.assign(window.api.runtime, { respondPermission })
  await openIt(m)
  tells(permission('req_desk'), { type: 'status', state: 'waiting_permission' })
  await expect
    .poll(() => m.q('assistant').querySelectorAll('[data-cy="permission-card"]').length)
    .toBe(1)
  await userEvent.click(
    m.q('assistant').querySelector<HTMLElement>('[data-permission-decision="allow"]')!,
  )
  await expect.poll(() => respondPermission.mock.calls.length).toBe(1)
  expect(respondPermission.mock.lastCall).toMatchObject([
    { sessionId: DESK, requestId: 'req_desk' },
  ])
  expect(document.activeElement, 'its button goes away with the card').toBe(box(m))
})

it('stops its turn from there while a card waits, and says so once it has ended', async () => {
  const { m, tells } = await screen()
  await openIt(m)
  tells(permission('req_desk'), { type: 'status', state: 'waiting_permission' })
  const inIt = (cy: string) => m.q('assistant').querySelector<HTMLElement>(`[data-cy="${cy}"]`)
  await expect.poll(() => inIt('interrupt-session')).not.toBeNull()
  const { title } = inIt('interrupt-session')!
  runtime.interrupt.mockRejectedValueOnce(new Error('A fictional fault'))
  await userEvent.click(inIt('interrupt-session')!)
  await expect.poll(() => inIt('assistant-trouble')?.textContent).toContain('A fictional fault')
  await userEvent.click(inIt('interrupt-session')!)
  await expect.poll(() => runtime.interrupt.mock.calls.length).toBe(2)
  expect(runtime.interrupt.mock.lastCall).toMatchObject([{ sessionId: DESK }])
  expect(inIt('assistant-doing')!.textContent, 'its card is still open').toBe('')
  expect(document.activeElement).toBe(box(m))
  tells({ type: 'request_resolved', id: 'req_desk' }, { type: 'status', state: 'working' })
  await settle()
  tells({ type: 'turn', state: 'interrupted' }, { type: 'status', state: 'idle' })
  await expect.poll(() => inIt('assistant-doing')!.textContent).toBe('Stopped.')
  expect(inIt('permission-card')).toBeNull()
  expect(inIt('assistant-trouble')).toBeNull()
  expect(title, 'Escape closes the window').not.toContain('Esc')
})

const DECISIONS: PermissionDecision['outcome'][] = ['allow', 'deny', 'cancel']
it('says that it stopped after Stop on the card too, and not after another answer', async () => {
  const { m, tells } = await screen()
  Object.assign(window.api.runtime, { respondPermission: vi.fn(async () => {}) })
  await openIt(m)
  const inIt = (selector: string) => m.q('assistant').querySelector<HTMLElement>(selector)
  const answers = async (id: string, decision: string) => {
    const asked = permission(id)
    const scope = { ...asked.scope, availableDecisions: DECISIONS }
    tells({ ...asked, scope }, { type: 'status', state: 'waiting_permission' })
    const button = `[data-permission-decision="${decision}"]`
    await expect.poll(() => inIt(button)).not.toBeNull()
    await userEvent.click(inIt(button)!)
    tells({ type: 'request_resolved', id }, { type: 'status', state: 'working' })
    await settle()
  }
  await answers('req_stopped', 'cancel')
  tells({ type: 'turn', state: 'interrupted' }, { type: 'status', state: 'idle' })
  await expect.poll(() => inIt('[data-cy="assistant-doing"]')!.textContent).toBe('Stopped.')
  expect(inIt('[data-cy="assistant-trouble"]')).toBeNull()
  await answers('req_allowed', 'allow')
  tells({ type: 'turn', state: 'completed' }, { type: 'status', state: 'idle' })
  await settle()
  expect(inIt('[data-cy="assistant-doing"]')!.textContent).toBe('')
})

it('says that it stopped only when it was at work', async () => {
  const start = async () => {
    await new Promise((resolve) => setTimeout(resolve, 50))
    return { ok: false, error: 'empty' } as const
  }
  const before = window.api
  onTestFinished(() => void (window.api = before))
  window.api = { ...before, voice: { ...inertVoice, supported: true, start } }
  const { m, tells } = await screen(1200, false)
  await openIt(m)
  const speak = () => userEvent.click(m.q('assistant').querySelector('[data-cy="voice-mic"]')!)
  const says = (words: string) => expect.poll(() => m.q('assistant-doing').textContent).toBe(words)
  tells({ type: 'user_turn', text: 'What is on?' }, { type: 'status', state: 'working' })
  await expect.poll(() => m.q('assistant-button').dataset.look).toBe('working')
  await speak()
  await expect.poll(() => runtime.interrupt.mock.calls.length).toBe(1)
  tells({ type: 'status', state: 'idle' })
  await says('Stopped. I heard nothing.')
  await speak()
  await says('I heard nothing.')
  expect(runtime.interrupt).toHaveBeenCalledOnce()
})

it('stays open with its words while pages change', async () => {
  const { m } = await screen(1200, false)
  const pageBox = messageBoxOnScreen.value
  expect(pageBox).not.toBeNull()
  await openIt(m)
  await userEvent.fill(box(m), 'half a thought')
  expect(messageBoxOnScreen.value, 'the window still goes to the page’s own box').toBe(pageBox)
  await userEvent.click(m.q('rail-files'))
  await settle()
  expect(isOpen(m)).toBe(true)
  expect(box(m).value).toBe('half a thought')
})

it('keeps a notice in sight above it, also where it was moved by hand', async () => {
  const { m } = await screen()
  useOverlays().notify('Couldn’t reach that question.')
  await settle()
  const [over] = m.all('toast')
  expect(over!.getBoundingClientRect().bottom).toBeLessThanOrEqual(
    m.q('assistant-button').getBoundingClientRect().top,
  )
  localStorage.setItem('brobot2.assistantPlace', '1 1')
  m.unmount()
  const { m: again } = await screen()
  const toast = again.all('toast')[0]!.getBoundingClientRect()
  const hit = document.elementFromPoint(toast.right - 20, toast.top + toast.height / 2)
  expect(hit?.closest('[data-cy="toast"]')).not.toBeNull()
})

it('has a bright edge around the box while the keyboard is in it', async () => {
  const { m } = await screen()
  await openIt(m)
  const edge = (): string => getComputedStyle(box(m)).borderColor
  const bright = edge()
  box(m).blur()
  await expect.poll(edge).not.toBe(bright)
  expect(getComputedStyle(box(m)).borderTopWidth, 'a quiet edge is still an edge').toBe('1px')
})

it('stays whole in the window from every corner', async () => {
  for (const place of ['0 0', '1 0', '0 1', '1 1', '0 0.55', '0.5 0.5']) {
    localStorage.setItem('brobot2.assistantPlace', place)
    const { m } = await screen(820)
    await openIt(m)
    const { left, top, right, bottom, width } = m.q('assistant').getBoundingClientRect()
    expect(width, place).toBeCloseTo(380, 0)
    // Rounded, because a share of the room need not be a whole pixel.
    expect(Math.round(Math.min(left, top)), place).toBeGreaterThanOrEqual(18)
    expect(Math.round(right), place).toBeLessThanOrEqual(820 - 18)
    expect(Math.round(bottom), place).toBeLessThanOrEqual(800 - 18)
    m.unmount()
  }
})

it('keeps its message box in sight when its button moves under it', async () => {
  const { m, tells } = await screen(1024)
  await openIt(m)
  tells(permission('req_desk'), { type: 'status', state: 'waiting_permission' })
  await expect
    .poll(() => m.q('assistant').querySelector('[data-cy="permission-card"]'))
    .not.toBeNull()
  const button = () => m.q('assistant-button').getBoundingClientRect()
  const isInSight = () => {
    const { left, top, width, height } = box(m).getBoundingClientRect()
    return document.elementFromPoint(left + width / 2, top + height / 2) === box(m)
  }
  expect(isInSight()).toBe(true)
  const low = button().top
  await userEvent.click(m.q('new-conversation'))
  // The message box is at the top there, so it stands at the page's lower edge.
  await expect.poll(() => button().top).toBeGreaterThan(low + 50)
  await settle()
  expect(isInSight(), 'its button is down there now').toBe(true)
  await userEvent.click(m.q(`open-session-${HERE}`))
  await expect.poll(() => button().top).toBe(low)
  await settle()
  expect(isInSight(), 'and up again').toBe(true)
})

it('closes on Escape: the sheet under it stays, and so does an agent at work', async () => {
  const { m } = await screen()
  useOverlays().open({ kind: 'newAgent' })
  await settle()
  await openIt(m)
  await userEvent.keyboard('{Escape}')
  await expect.poll(() => isOpen(m)).toBe(false)
  expect(useOverlays().overlay.value).toMatchObject({ kind: 'newAgent' })
  expect(runtime.interrupt).not.toHaveBeenCalled()
})

it('gives the keyboard back to the page, also after a look at another program', async () => {
  const { m } = await screen(1200, false)
  const pageBox = m.q('composer-band').querySelector<HTMLElement>('[data-cy="prompt-input"]')!
  pageBox.focus()
  await openIt(m)
  // Back from there, the browser puts the keyboard where it was, and it comes from nowhere.
  box(m).dispatchEvent(new FocusEvent('focusin', { bubbles: true, relatedTarget: null }))
  await userEvent.keyboard('{Escape}')
  await expect.poll(() => isOpen(m)).toBe(false)
  expect(document.activeElement).toBe(pageBox)
})

it('takes the first Escape from the page, and leaves it the second', async () => {
  // Wide enough that the agent's panel stands beside the conversation: over it, it goes first too.
  const { m } = await screen(1800, false)
  const listeners = runtime.onEvent.mock.calls as unknown as [(message: unknown) => void][]
  for (const [hear] of listeners)
    hear({ sessionId: HERE, ordinal: 30, at: 50, event: { type: 'status', state: 'working' } })
  await expect.poll(() => sessions.get(HERE)?.control.status).toBe('working')
  await openIt(m)
  const pageBox = m.q('composer-band').querySelector<HTMLElement>('[data-cy="prompt-input"]')!
  await userEvent.click(pageBox)
  await userEvent.keyboard('{Escape}')
  await expect.poll(() => isOpen(m)).toBe(false)
  expect(runtime.interrupt).not.toHaveBeenCalled()
  expect(document.activeElement).toBe(pageBox)
  await userEvent.keyboard('{Escape}')
  await expect.poll(() => runtime.interrupt.mock.calls.length).toBe(1)
})

it.each(['a sheet', 'the workspaces', 'a menu'])(
  'leaves Escape to %s that opened in front of it',
  async (what) => {
    const { m } = await screen()
    await openIt(m)
    const press = { 'the workspaces': 'rail-workspace', 'a menu': 'conversation-more' }[what]
    const isInFront = (): boolean =>
      what === 'a sheet'
        ? useOverlays().overlay.value !== null
        : m.all(what === 'a menu' ? 'conversation-more-menu' : 'workspace-menu').some(visible)
    if (press) await userEvent.click(m.q(press))
    else useOverlays().open({ kind: 'newAgent' })
    await expect.poll(isInFront).toBe(true)
    await settle()
    await userEvent.keyboard('{Escape}')
    await expect.poll(isInFront).toBe(false)
    expect(isOpen(m)).toBe(true)
    await userEvent.keyboard('{Escape}')
    await expect.poll(() => isOpen(m)).toBe(false)
  },
)
