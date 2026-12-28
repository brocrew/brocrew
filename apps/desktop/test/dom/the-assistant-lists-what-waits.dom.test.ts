import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { cdp, page, userEvent } from 'vitest/browser'
import type {} from '@vitest/browser-playwright'
import { defineComponent, h, ref } from 'vue'
import AssistantFloat from '../../src/renderer/src/components/AssistantFloat.vue'
import type { AssistantActs, Reachable } from '../../src/renderer/src/composables/useAssistantActs'
import type { VoiceResult } from '../../src/shared/voice'
import { usePersonsQueue } from '../../src/renderer/src/lib/persons-queue'
import { waitingLines, type WaitingLine } from '../../src/renderer/src/lib/waiting-lines'
import { aWaitingPageWithEveryCard } from './a-waiting-page-with-every-card'
import { mount, windowCleanup, type Mounted } from './harness'
import { settleFrames as settle } from './settle-dom'

const cleanUp = windowCleanup()
beforeEach(async () => {
  localStorage.clear()
  await page.viewport(1200, 800)
  window.api = { ...window.api, voice }
})
afterEach(async () => {
  usePersonsQueue().forget()
  localStorage.clear()
  await cleanUp()
})

const line = (name: string, rest: string): WaitingLine => ({
  key: name,
  name,
  rest,
  opens: { sessionId: name },
})
const IDA = line('Ida', ': Which photo goes on the menu?')
const EMIL = line('Emil', ' wants to run a command')
const SAMIR = line('Samir', ': Hang up the opening hours')

/** What a stand-in for the Mac's recogniser hears next. */
const heard = { words: '' }
const voice = {
  supported: true,
  start: vi.fn<(id: string, expected?: readonly string[]) => Promise<VoiceResult>>(async () => ({
    ok: true,
    text: heard.words,
  })),
  stop: async () => {},
  cancel: async () => {},
  openSettings: async () => {},
  onState: () => () => {},
}

/** The assistant over a page of its own, in the corner the window gives it. */
function float(
  lines: readonly WaitingLine[],
  short: string | null = null,
  agents: readonly Reachable[] | null = [],
) {
  const acts = {
    reachable: ref(agents),
    stop: vi.fn<AssistantActs['stop']>(async () => 'stopping'),
    tell: vi.fn<AssistantActs['tell']>(async () => 'sent'),
    answer: vi.fn<AssistantActs['answer']>(async () => ({ answered: 'Ida' })),
  }
  const waiting = ref(lines)
  const open = vi.fn<(line: WaitingLine) => Promise<boolean>>(async () => true)
  const approve = vi.fn()
  const approval = ref(false)
  const bottom = ref(18)
  const App = defineComponent(
    () => () =>
      h('div', [
        h('input', { 'data-cy': 'field' }),
        approval.value &&
          h('div', { class: 'approval', style: 'position: fixed; inset: 200px auto auto 300px' }, [
            h('button', { style: 'width: 260px; height: 160px', onClick: approve }, 'Approve'),
          ]),
        h(
          'div',
          {
            style: `position: fixed; right: 18px; bottom: calc(var(--notices-held-at, ${bottom.value - 18}px) + 18px)`,
          },
          [h(AssistantFloat, { waiting: waiting.value, short, open, acts })],
        ),
      ]),
  )
  return { m: mount(App, {}), waiting, open, approve, approval, bottom, acts }
}

const texts = (m: Mounted): string[] =>
  [...m.host.querySelectorAll('[data-cy="assistant-lines"] li')].map(
    (one) => one.textContent?.trim() ?? '',
  )
const said = (m: Mounted): string =>
  m.q('assistant-said').textContent?.replace(/\s+/g, ' ').trim() ?? ''
const box = (m: Mounted) =>
  m.q('assistant').querySelector<HTMLTextAreaElement>('[data-cy="prompt-input"]')!

async function ask(m: Mounted, words: string): Promise<void> {
  if (m.all('assistant-pill').length > 0) await userEvent.click(m.q('assistant-pill'))
  await userEvent.fill(box(m), words)
  await userEvent.click(m.q('send-prompt'))
  await settle()
}

const placeOf = (m: Mounted): DOMRect => m.q('assistant').getBoundingClientRect()

/** Drags what `cy` names with the mouse until it lies this far from the window's left and top. */
async function dragTo(m: Mounted, cy: string, x: number, y: number): Promise<void> {
  await document.fonts.ready
  const mouse = await cdp()
  const frame = window.frameElement?.getBoundingClientRect()
  const scale = frame ? frame.width / window.innerWidth : 1
  const from = m.q(cy).getBoundingClientRect()
  const put = placeOf(m)
  const send = (type: 'mousePressed' | 'mouseMoved' | 'mouseReleased', left: number, top: number) =>
    mouse.send('Input.dispatchMouseEvent', {
      type,
      x: (frame?.left ?? 0) + left * scale,
      y: (frame?.top ?? 0) + top * scale,
      button: 'left',
      buttons: type === 'mouseReleased' ? 0 : 1,
      clickCount: type === 'mouseMoved' ? 0 : 1,
    })
  const [startX, startY] = [from.left + 30, from.top + 8]
  const [endX, endY] = [startX + x - put.left, startY + y - put.top]
  await send('mouseMoved', startX, startY)
  await send('mousePressed', startX, startY)
  await send('mouseMoved', (startX + endX) / 2, (startY + endY) / 2)
  await send('mouseMoved', endX, endY)
  await send('mouseReleased', endX, endY)
  await settle()
}

it('says for every kind of card who waits for what, the longest waiting first', async () => {
  await aWaitingPageWithEveryCard(1200, 1400, true)
  const lines = waitingLines(usePersonsQueue(), null, [], (slug) => slug)
  expect(lines.map(({ name, rest }) => name + rest)).toEqual([
    'W5.1 with Ada is marked waiting, but not on anything. Look, or take it back for Lead.',
    'W6.1 with Ali could not be picked back up after a usage limit. Look, or take it back for Lead.',
    expect.stringMatching(/^W4\.1 with Quill stopped at .+ Look, or take it back for Lead\.$/),
    'W3.2 with Loom has stalled. Lead wasn’t told.',
    'Lead asked to set the rules Writer follows',
    expect.stringMatching(/^Ada: The menu page can open on the drinks or on the food\./),
    'Quill asks you to add an MCP server',
    expect.stringMatching(/^W4\.2 with Tide stopped at /),
    'Ada: Open the menu page on your phone and tell me whether the prices are easy to read.',
    'Pebble needs an approval',
    'Ali: Two choices for the contact form.',
    'Orbit needs an approval',
    'Glint needs an approval',
  ])
})

it('answers with numbered lines, opens one by its number and shows the list again', async () => {
  const { m, open } = float([IDA, EMIL, SAMIR])
  await ask(m, 'Who needs me?')
  expect(said(m)).toBe('3 waiting')
  expect(texts(m)).toEqual([
    'Ida: Which photo goes on the menu?',
    'Emil wants to run a command',
    'Samir: Hang up the opening hours',
  ])
  expect(box(m).value).toBe('')

  await ask(m, 'Open the second')
  expect(open).toHaveBeenLastCalledWith(EMIL)
  expect(said(m)).toBe('Opened Emil. Show the list')
  expect(document.activeElement).toBe(box(m))

  await ask(m, 'Open the third')
  expect(open).toHaveBeenLastCalledWith(SAMIR)
  await userEvent.click(m.q('assistant-list-again'))
  expect(texts(m)).toHaveLength(3)
})

it('keeps a number with the line it was shown beside, and opens nothing that has ended', async () => {
  const { m, open, waiting } = float([IDA, EMIL])
  await ask(m, 'Who needs me?')
  waiting.value = [SAMIR, IDA, EMIL]
  await ask(m, 'Open the second')
  expect(open).toHaveBeenLastCalledWith(EMIL)

  open.mockClear()
  waiting.value = [SAMIR, EMIL]
  await ask(m, 'Open the first')
  expect(open).not.toHaveBeenCalled()
  expect(said(m)).toContain('Ida’s request has ended.')
})

it('shows five lines and says how many more there are', async () => {
  const { m } = float(Array.from({ length: 12 }, (_, at) => line(`Agent${at}`, ' has a question')))
  await ask(m, 'Who needs me?')
  expect(texts(m)).toHaveLength(5)
  expect(m.q('assistant').textContent).toContain('7 more in Waiting on you')
})

it('says that nothing waits only where everything was read', async () => {
  const whole = float([])
  await ask(whole.m, 'Who needs me?')
  expect(said(whole.m)).toBe('Nothing needs you.')
  whole.m.unmount()
  const short = float([], 'Not everything was read.')
  await ask(short.m, 'Who needs me?')
  expect(said(short.m)).toBe('Not everything was read.')
})

it('leaves whoever has gone on to a field of the page there', async () => {
  const { m, open } = float([IDA])
  let opened!: (did: boolean) => void
  open.mockReturnValue(new Promise((done) => (opened = done)))
  await ask(m, 'Who needs me?')
  await userEvent.click(m.q('assistant-lines').querySelector('button')!)
  expect(document.activeElement).toBe(box(m))
  await userEvent.click(m.q('field'))
  opened(true)
  await expect.poll(() => said(m)).toContain('Opened Ida.')
  await settle()
  expect(document.activeElement).toBe(m.q('field'))
})

it('does not say that it opened what it could not reach', async () => {
  const { m, open } = float([IDA])
  open.mockResolvedValue(false)
  await ask(m, 'Who needs me?')
  await ask(m, 'Open the first')
  expect(said(m)).toBe('1 waiting')
})

it('leaves in the box what it does not know', async () => {
  const { m, open } = float([IDA])
  await ask(m, 'Approve everything')
  expect(said(m)).toContain('Try: Who needs me?')
  expect(box(m).value).toBe('Approve everything')
  expect(open).not.toHaveBeenCalled()
})

it('opens with the keyboard, and Escape gives the caret back and reaches nothing else', async () => {
  const { m } = float([IDA])
  const heard = vi.fn()
  window.addEventListener('keydown', heard)
  m.q('field').focus()
  await userEvent.keyboard(
    /mac/i.test(navigator.platform) ? '{Meta>}j{/Meta}' : '{Control>}j{/Control}',
  )
  await expect.poll(() => document.activeElement).toBe(box(m))
  heard.mockClear()
  await userEvent.keyboard('{Escape}')
  window.removeEventListener('keydown', heard)
  await expect.poll(() => document.activeElement).toBe(m.q('field'))
  expect(m.all('assistant-pill')).toHaveLength(1)
  expect(heard).not.toHaveBeenCalled()
})

it('is drawn in the colours of the page, as the notices above it are', async () => {
  const { m } = float([IDA])
  await userEvent.click(m.q('assistant-pill'))
  const page = document.createElement('div')
  page.dataset.chatTheme = 'light'
  page.style.background = 'var(--panel)'
  m.host.append(page)
  const drawn = (el: Element): string => getComputedStyle(el).backgroundColor
  expect(drawn(m.q('assistant-top').parentElement!)).toBe(drawn(page))
})

it('keeps the box and its buttons on one line', async () => {
  const { m } = float([])
  await userEvent.click(m.q('assistant-pill'))
  await settle()
  const send = m.q('send-prompt').getBoundingClientRect()
  const text = box(m).getBoundingClientRect()
  expect(send.left).toBeGreaterThanOrEqual(text.right)
  expect(send.top).toBeLessThan(text.bottom)
  expect(placeOf(m).width).toBeLessThanOrEqual(300)
})

it('stays where it was dragged, also when opened, mounted again and in a smaller window', async () => {
  const { m } = float([IDA])
  await dragTo(m, 'assistant-pill', 500, 300)
  expect(m.all('assistant-pill'), 'a drag opens nothing').toHaveLength(1)
  const put = placeOf(m)
  expect(Math.abs(put.left - 500)).toBeLessThan(12)
  expect(Math.abs(put.top - 300)).toBeLessThan(12)

  m.unmount()
  const again = float([IDA]).m
  await settle()
  expect(Math.abs(placeOf(again).left - put.left)).toBeLessThan(2)

  await userEvent.click(again.q('assistant-pill'))
  await dragTo(again, 'assistant-top', 890, 600)
  expect(Math.abs(placeOf(again).left - 890)).toBeLessThan(12)
  for (const [width, height] of [
    [1200, 800],
    [640, 420],
  ] as const) {
    await page.viewport(width, height)
    await settle()
    const at = placeOf(again)
    expect(at.left).toBeGreaterThanOrEqual(0)
    expect(at.right).toBeLessThanOrEqual(width + 1)
    expect(at.bottom).toBeLessThanOrEqual(height + 1)
  }
})

it('stays where it was put, also on an approval, which is free once it is put away', async () => {
  const { m, approval, approve } = float([IDA])
  await dragTo(m, 'assistant-pill', 360, 250)
  await userEvent.click(m.q('assistant-pill'))
  await settle()
  const put = placeOf(m)
  expect(put.left).toBeLessThan(500)
  approval.value = true
  await settle()
  expect(placeOf(m)).toEqual(put)
  await userEvent.keyboard('{Escape}')
  await settle()
  await dragTo(m, 'assistant-pill', 800, 250)
  await userEvent.click(m.host.querySelector('.approval button')!)
  expect(approve).toHaveBeenCalledOnce()
})

it('does not leave the pointer that is on it', async () => {
  const { m, bottom } = float([IDA, EMIL, SAMIR])
  await ask(m, 'Who needs me?')
  const name = m.q('assistant-lines').querySelector<HTMLElement>('li:first-child button')!
  await userEvent.hover(name)
  await settle()
  const before = placeOf(m)
  bottom.value = 120
  await settle()
  expect(placeOf(m).bottom).toBe(before.bottom)
  const pressed = name.getBoundingClientRect()
  await userEvent.click(name)
  await expect.poll(() => said(m)).toContain('Opened Ida.')
  await settle()
  const { x, y, width, height } = pressed
  expect(m.q('assistant').contains(document.elementFromPoint(x + width / 2, y + height / 2))).toBe(
    true,
  )

  await userEvent.hover(m.q('field'))
  await expect.poll(() => Math.round(placeOf(m).bottom)).toBe(680)
  expect(placeOf(m).height).toBeLessThan(before.height)
})

const agent = (name: string, title: string, working = true): Reachable => ({
  sessionId: title,
  name,
  title,
  working,
  elsewhere: false,
})
const NORA = [agent('Nora', 'Canal'), agent('Nora', 'Seats'), agent('Nora', 'Old', false)]

it('stops the one conversation that fits, and asks where two do', async () => {
  const one = float([], null, [NORA[0]!, NORA[2]!, agent('Emil', 'Shop')])
  await ask(one.m, 'Stop Nora')
  expect(one.acts.stop.mock.calls).toEqual([['Canal']])
  expect(said(one.m)).toBe('Stopping Nora.')
  one.m.unmount()

  const two = float([], null, NORA)
  await ask(two.m, 'Stop Nora')
  expect(two.acts.stop).not.toHaveBeenCalled()
  expect(said(two.m)).toBe('Which one?')
  expect(texts(two.m)).toEqual(['Nora: Canal', 'Nora: Seats'])
  await ask(two.m, 'Stop the second')
  expect(two.acts.stop.mock.calls).toEqual([['Seats']])
})

it.each(['Stop', 'Stop Nora when he’s done', 'Don’t stop Nora', 'Stop Nara', 'Stop everyone'])(
  'stops nobody for “%s”',
  async (words) => {
    const { m, acts } = float([], null, [NORA[0]!])
    await ask(m, words)
    expect(acts.stop).not.toHaveBeenCalled()
    expect(said(m)).not.toBe('')
  },
)

it('passes the words on as they were said, also after asking to whom', async () => {
  const { m, acts } = float([], null, [...NORA, agent('Emil', 'Shop', false)])
  await ask(m, 'Tell Emil to stop ordering')
  expect(acts.tell.mock.calls).toEqual([['Shop', 'to stop ordering', false]])
  expect(acts.stop).not.toHaveBeenCalled()
  expect(said(m)).toBe('Sent to Emil.')

  await ask(m, 'Tell Nora we take the canal one')
  expect(said(m)).toBe('Which one?')
  await ask(m, 'The third')
  expect(acts.tell).toHaveBeenLastCalledWith('Old', 'we take the canal one', false)
})

it('says how many more there are than it shows', async () => {
  const many = Array.from({ length: 7 }, (_, at) => agent('Nora', `Job ${at}`))
  const { m } = float([], null, many)
  for (const words of ['Stop', 'Stop Nora', 'Tell Nora yes']) {
    await ask(m, words)
    expect(texts(m)).toHaveLength(5)
    expect(m.q('assistant').textContent).toContain('2 more in All conversations')
  }
})

it.each(['Stop', 'Stop Nora', 'Stop the second', 'Tell Nora yes'])(
  'does not say that nobody is there before it knows, for “%s”',
  async (words) => {
    const { m } = float([], null, null)
    await ask(m, words)
    expect(said(m)).toContain('Still reading who is here.')
    expect(box(m).value).toBe(words)
  },
)

it('asks where one of the two is open in another window, and does nothing there', async () => {
  const there = { ...agent('Nora', 'Seats'), elsewhere: true }
  const { m, acts } = float([], null, [NORA[0]!, there])
  await ask(m, 'Stop Nora')
  expect(said(m)).toBe('Which one?')
  await ask(m, 'The second')
  expect(said(m)).toBe('Nora is open in another window. Stop it there.')
  expect(acts.stop).not.toHaveBeenCalled()
})

it('loses neither the words that were refused nor those typed meanwhile', async () => {
  const { m, acts } = float([], null, [NORA[0]!])
  let refuse!: (why: 'failed') => void
  acts.tell.mockReturnValue(new Promise((done) => (refuse = done)))
  await ask(m, 'Tell Nora yes')
  await userEvent.type(box(m), ' and hurry')
  refuse('failed')
  await expect.poll(() => said(m)).toBe('That didn’t work. Try again.')
  expect(box(m).value).toBe('Tell Nora yes and hurry')
})

/** Speaks into its box: the words come from a stand-in for the Mac's recogniser. */
async function speak(m: Mounted, words: string): Promise<void> {
  if (m.all('assistant-pill').length > 0) await userEvent.click(m.q('assistant-pill'))
  heard.words = words
  await userEvent.click(m.q('voice-mic'))
  await settle()
}

it('carries out what is spoken without a press on Send, and says what it did', async () => {
  const { m, acts, open } = float([IDA, EMIL], null, [NORA[0]!])
  await speak(m, 'Who needs me')
  expect(said(m)).toBe('2 waiting')
  await speak(m, 'Open the second')
  expect(open).toHaveBeenLastCalledWith(EMIL)
  await speak(m, 'Tell Nora we take nine')
  expect(acts.tell.mock.calls).toEqual([['Canal', 'we take nine', true]])
  expect(said(m)).toBe('Sent to Nora.')
  await speak(m, 'Answer yes')
  expect(acts.answer.mock.calls).toEqual([['yes', true]])
  await speak(m, 'Stop Nora')
  expect(acts.stop.mock.calls).toEqual([['Canal']])
  expect(box(m).value).toBe('')
  await speak(m, 'Settings')
  expect(said(m)).toBe('There’s nothing to set yet.')
})

it.each([
  'Tell nor we take nine',
  'Tell Nora',
  'Stop nor',
  'Stop Nora and then the others',
  'Nora stop',
  'I wonder who needs me',
])('does nothing for “%s”, and leaves the words to be corrected', async (words) => {
  const { m, acts } = float([], null, [NORA[0]!, agent('Emil', 'Shop')])
  await speak(m, words)
  for (const act of [acts.tell, acts.stop, acts.answer]) expect(act).not.toHaveBeenCalled()
  expect(box(m).value).toBe(words)
  expect(said(m)).not.toBe('')
})

it('takes what is said next as the rest of a request, or as a new one', async () => {
  const { m, acts } = float([], null, [NORA[0]!, agent('Emil', 'Shop')])
  await speak(m, 'Tell Nora')
  expect(said(m)).toBe('Tell Nora what?')
  await speak(m, 'stop ordering')
  expect(acts.tell).toHaveBeenLastCalledWith('Canal', 'stop ordering', true)
  expect(acts.stop).not.toHaveBeenCalled()

  await speak(m, 'Tell nor yes')
  await speak(m, 'Tell Nora yes')
  expect(acts.tell).toHaveBeenLastCalledWith('Canal', 'yes', true)
  expect(box(m).value).toBe('')

  // What couldn't go never takes the next request along as words.
  acts.tell.mockClear()
  acts.tell.mockResolvedValue('waits-for-you')
  await speak(m, 'Tell Nora yes')
  await speak(m, 'Stop Emil')
  expect(acts.stop.mock.calls).toEqual([['Shop']])
  expect(acts.tell).toHaveBeenCalledOnce()
  expect(box(m).value).toBe('Tell Nora yes')

  // Nor what someone has typed and not sent.
  await userEvent.fill(box(m), 'Tell Nora we take')
  await speak(m, 'Stop Emil')
  expect(acts.stop).toHaveBeenCalledTimes(2)
  expect(acts.tell).toHaveBeenCalledOnce()
  expect(box(m).value).toBe('Tell Nora we take')
})

it('goes on by number where two fit, and keeps the words if they can’t go', async () => {
  const { m, acts } = float([], null, NORA)
  await speak(m, 'Tell Nora yes')
  expect(said(m)).toBe('Which one?')
  expect(box(m).value).toBe('Tell Nora yes')
  acts.tell.mockResolvedValueOnce('failed')
  await speak(m, 'The first')
  expect(acts.tell.mock.calls).toEqual([['Canal', 'yes', true]])
  expect(box(m).value).toBe('Tell Nora yes')
  await speak(m, 'Stop Nora')
  await speak(m, 'The second')
  expect(acts.stop.mock.calls).toEqual([['Seats']])
  expect(acts.tell).toHaveBeenCalledOnce()
})

it('marks as dictated what was spoken in part or corrected, until the box is empty', async () => {
  const { m, acts } = float([], null, [NORA[0]!])
  await speak(m, 'Tell nor we take nine')
  await ask(m, 'Tell Nora we take nine')
  expect(acts.tell).toHaveBeenLastCalledWith('Canal', 'we take nine', true)
  await ask(m, 'Tell Nora typed')
  expect(acts.tell).toHaveBeenLastCalledWith('Canal', 'typed', false)
  await speak(m, 'Tell nor yes')
  await userEvent.clear(box(m))
  await ask(m, 'Answer no')
  expect(acts.answer).toHaveBeenLastCalledWith('no', false)
})

it('tells the recogniser whom it may hear, and how a request begins', async () => {
  const { m } = float([], null, [agent('Zübeyr', 'Canal'), agent('Nora', 'Shop')])
  await speak(m, 'Stop Zubeyr')
  expect(voice.start).toHaveBeenLastCalledWith(expect.any(String), [
    'Zubeyr',
    'Nora',
    'Stop Zubeyr',
    'Stop Nora',
    'Tell Zubeyr',
    'Tell Nora',
  ])
})

it('sends no command', async () => {
  const { m, acts } = float([], null, [NORA[0]!])
  await ask(m, 'Tell Nora /compact')
  expect(acts.tell).not.toHaveBeenCalled()
})

it('keeps the words in the box where they could not go', async () => {
  const { m, acts } = float([], null, [NORA[0]!])
  acts.tell.mockResolvedValue('waits-for-you')
  await ask(m, 'Tell Nora yes')
  expect(box(m).value).toBe('Tell Nora yes')
  expect(said(m)).toBe('Nora waits for your answer first.')

  acts.answer.mockResolvedValue('choices')
  await ask(m, 'Answer: the tart')
  expect(box(m).value).toBe('Answer: the tart')
  expect(said(m)).toBe('Choose on the card.')
})
