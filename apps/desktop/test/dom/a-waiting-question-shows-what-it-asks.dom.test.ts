import type { TranscriptEvent } from '../../src/shared/conversation-events'
import { afterEach, describe, expect, it } from 'vitest'
import { page as browser } from 'vitest/browser'
import { nextTick, reactive } from 'vue'
import ConversationPane from '../../src/renderer/src/components/ConversationPane.vue'
import { applyEvent, markPermissionAnswered } from '../../src/renderer/src/lib/transcript'
import { mount, paneProps, record, visible, windowCleanup } from './harness'
import { scrollLines } from './scroll-lines'

/**
 * A permission taller than the conversation's page: the page rests where what is asked and Approve
 * are on screen, not at its end. One that fits, and a reader who scrolled away, are as before.
 */

afterEach(windowCleanup())

const LINES = scrollLines(1, 40).map((one) => one.event)
const FOLDER = 'C:\\Users\\Example\\AppData\\Roaming\\@brobot2\\desktop\\provider-homes\\default'
const COMMAND = '"C:\\Program Files\\PowerShell\\7\\pwsh.exe" -Command Get-Location'
type Asked = Extract<TranscriptEvent, { type: 'permission_request' }>

/** Codex's question on Windows: every line with a path, and Always allow beside Approve. */
const codexs = {
  type: 'permission_request',
  id: 'req_1',
  kind: 'command',
  action: COMMAND,
  detail: COMMAND.replaceAll('\\', '\\\\'),
  scope: {
    cwd: `${FOLDER}\\brobot\\W1`,
    paths: [],
    networkHosts: [],
    persistence: 'always',
    grants: {
      allow_always: [{ kind: 'command-prefix', prefix: ['Get-Location'] }],
      alwaysFile: `${FOLDER}\\brobot\\codex\\rules\\default.rules`,
    },
    amendments: [{ kind: 'exec', detail: 'Get-Location' }],
    availableDecisions: ['allow', 'allow_always', 'deny', 'cancel'],
    underDisclosed: false,
  },
} as unknown as Asked
/** Claude's, with its short lines. */
const claudes = {
  ...codexs,
  action: 'Bash',
  detail: 'ls',
  scope: {
    ...codexs.scope,
    cwd: '/tmp/a',
    persistence: 'session',
    grants: undefined,
    amendments: [],
    availableDecisions: ['allow', 'deny', 'cancel'],
  },
} as unknown as Asked

async function page(width: number, height: number, touch = false) {
  const talk = reactive(record([...LINES, { type: 'status', state: 'working' } as TranscriptEvent]))
  const m = mount(ConversationPane, paneProps({ record: talk, touch }), { width, height })
  await nextTick()
  const box = m.q('transcript')
  const fromEnd = () => Math.round(box.scrollHeight - box.scrollTop - box.clientHeight)
  await expect.poll(fromEnd).toBeLessThanOrEqual(1)
  /** How much of an element shows, as a share of its height. */
  const shows = (el: Element) => {
    const [r, b] = [el.getBoundingClientRect(), box.getBoundingClientRect()]
    return Math.max(0, Math.min(r.bottom, b.bottom) - Math.max(r.top, b.top)) / r.height
  }
  const asks = async (question: Asked) => {
    applyEvent(talk.transcript, question)
    applyEvent(talk.transcript, { type: 'status', state: 'waiting_permission' } as TranscriptEvent)
    await nextTick()
    await nextTick()
    await new Promise((resolve) => setTimeout(resolve, 80))
  }
  return { m, talk, box, fromEnd, shows, asks }
}

it.each([
  { says: 'its command and Approve', width: 600, height: 760, touch: false, both: true },
  { says: 'Approve, where both don’t fit', width: 600, height: 560, touch: false, both: false },
  { says: 'Approve on a phone', width: 390, height: 640, touch: true, both: false },
])('a question taller than the page shows $says', async ({ width, height, touch, both }) => {
  const { m, box, shows, asks } = await page(width, height, touch)
  await asks(codexs)
  const card = m.q('permission-card').getBoundingClientRect().height
  expect(card).toBeGreaterThan(box.clientHeight)
  expect(shows(m.q('permission-allow'))).toBe(1)
  if (both) {
    expect(shows(m.q('permission-action'))).toBe(1)
    expect(shows(m.q('permission-detail'))).toBe(1)
  }
  expect(m.host.textContent).not.toContain('Jump to latest')
})

it('one that fits rests at the end, as before', async () => {
  const { box, fromEnd, asks, m } = await page(900, 1400)
  await asks(claudes)
  expect(m.q('permission-card').getBoundingClientRect().height).toBeLessThan(box.clientHeight)
  expect(fromEnd()).toBeLessThanOrEqual(1)
})

it('a reader who scrolled up is not moved by a question', async () => {
  const { box, asks } = await page(600, 560)
  box.scrollTop -= 400
  box.dispatchEvent(new Event('scroll'))
  await nextTick()
  const at = box.scrollTop
  await asks(codexs)
  expect(box.scrollTop).toBe(at)
})

const says = (text: string) => ({ type: 'assistant_message', text }) as TranscriptEvent
const settles = () => new Promise((resolve) => setTimeout(resolve, 80))

it('something new under a waiting question: who rests at it stays, who has gone on to the end is taken along', async () => {
  const { m, talk, box, fromEnd, shows, asks } = await page(600, 560)
  await asks(codexs)
  const at = box.scrollTop
  applyEvent(talk.transcript, says('A word from beside it. '.repeat(20)))
  await settles()
  expect(box.scrollTop).toBe(at)
  expect(shows(m.q('permission-allow'))).toBe(1)

  box.scrollTop = box.scrollHeight
  await settles()
  applyEvent(talk.transcript, says('And another one. '.repeat(40)))
  await settles()
  expect(fromEnd()).toBeLessThanOrEqual(1)
  expect(m.host.textContent).not.toContain('Jump to latest')
})

it('a reader who goes down to the other answers stays there, and what follows the answer is followed', async () => {
  const { m, talk, box, fromEnd, shows, asks } = await page(600, 560)
  await asks(codexs)
  box.scrollTop = box.scrollHeight
  await settles()
  const at = box.scrollTop
  applyEvent(talk.transcript, { type: 'status', state: 'waiting_permission' } as TranscriptEvent)
  await settles()
  expect(box.scrollTop).toBe(at)
  expect(shows(m.q('permission-cancel'))).toBe(1)
  markPermissionAnswered(talk.transcript, 'req_1', 'allow')
  applyEvent(talk.transcript, says('On it. '.repeat(80)))
  await expect.poll(fromEnd).toBeLessThanOrEqual(1)
})

it('a new question is shown to a reader who had gone on past the one before', async () => {
  const { talk, box, shows, asks, m } = await page(600, 760)
  await asks(codexs)
  box.scrollTop = box.scrollHeight
  await settles()
  markPermissionAnswered(talk.transcript, 'req_1', 'allow')
  await asks({ ...codexs, id: 'req_2' })
  await settles()
  expect(shows(m.q('permission-allow'))).toBe(1)
  expect(shows(m.q('permission-detail'))).toBe(1)
})

it('two at once: with the lower one answered here, the page shows the one still waiting', async () => {
  const { m, talk, shows, asks } = await page(600, 760)
  await asks(codexs)
  await asks({ ...codexs, id: 'req_2' })
  const [upper, lower] = m.all('permission-card')
  expect(shows(lower!.querySelector('[data-cy="permission-allow"]')!)).toBe(1)
  lower!.querySelector<HTMLButtonElement>('[data-cy="permission-allow"]')!.click()
  markPermissionAnswered(talk.transcript, 'req_2', 'allow')
  await settles()
  expect(shows(upper!.querySelector('[data-cy="permission-allow"]')!)).toBe(1)
})

it('answered from where it rests, the page goes on to its end', async () => {
  const { talk, fromEnd, asks } = await page(600, 560)
  await asks(codexs)
  markPermissionAnswered(talk.transcript, 'req_1', 'allow')
  applyEvent(talk.transcript, {
    type: 'assistant_message',
    text: 'On it. '.repeat(80),
  } as TranscriptEvent)
  await expect.poll(fromEnd).toBeLessThanOrEqual(1)
})

describe('in a low window the row above the page leaves its room to the question', () => {
  /** A window this high, with the app's title bar over the conversation. */
  const inAWindow = async (height: number, touch = false) => {
    await browser.viewport(1100, height)
    const opened = await page(touch ? 390 : 1030, height - 32, touch)
    await opened.asks(claudes)
    return opened
  }

  it.each([600, 640, 670])(
    '%ipx: the command, Approve and Deny are all in view',
    async (height) => {
      const { m, shows } = await inAWindow(height)
      expect(visible(m.q('shelf-attention'))).toBe(false)
      for (const part of ['permission-detail', 'permission-allow', 'permission-deny']) {
        expect(shows(m.q(part)), part).toBe(1)
      }
    },
  )

  it('stays in a higher window, on another tab and on a phone, which has no tabs', async () => {
    const higher = await inAWindow(700)
    expect(visible(higher.m.q('shelf-attention'))).toBe(true)
    higher.m.unmount()

    const low = await inAWindow(600)
    low.m.q('main-tab-files').click()
    await nextTick()
    expect(visible(low.m.q('shelf-attention'))).toBe(true)
    low.m.unmount()

    const phone = await inAWindow(600, true)
    expect(visible(phone.m.q('shelf-attention'))).toBe(true)
  })
})

it.each([320, 390])('the widest answer stays inside its question at %i px', async (width) => {
  const { m, asks } = await page(width, 640, true)
  const tool = 'mcp__plugin-chrome__create_browser_profile'
  await asks({
    ...claudes,
    action: tool,
    scope: {
      ...claudes.scope,
      grants: { allow_all_for_session: [{ kind: 'tool', tool }] },
      availableDecisions: ['allow', 'allow_all_for_session', 'deny', 'cancel'],
    },
  } as unknown as Asked)
  const card = m.q('permission-card').getBoundingClientRect()
  const widest = m.q('permission-allow_all_for_session')
  expect(widest.textContent).toContain('for this conversation')
  for (const part of [widest, widest.querySelector('strong')!])
    expect(part.getBoundingClientRect().right).toBeLessThanOrEqual(card.right)
})

it.each([
  { when: 'the page grows in two steps', new: false, grows: [40, 80] },
  { when: 'something new comes and the page grows', new: true, grows: [80] },
  { when: 'the page grows past where the question rested', new: false, grows: ['past'] },
  { when: 'they scroll while the page grows', new: false, grows: [80], atOnce: true },
])('a reader a little past Approve is not pulled back when $when', async (then) => {
  const { m, talk, box, fromEnd, asks } = await page(390, 380, true)
  await asks(claudesWithAll)
  const rested = box.scrollTop
  const room = box.scrollHeight - box.clientHeight - rested
  expect(room).toBeGreaterThan(150)
  box.scrollTop = rested + 60
  if (!then.atOnce) await settles()
  if (then.new) {
    applyEvent(talk.transcript, says('A word from beside it.'))
    await settles()
  }
  for (const more of then.grows) {
    m.host.style.height = `${380 + (more === 'past' ? room + 30 : Number(more))}px`
    await settles()
  }
  if (then.grows[0] === 'past') expect(fromEnd()).toBeLessThanOrEqual(1)
  else expect(box.scrollTop).toBeCloseTo(rested + 60, 0)
})

/** Claude's with its widest answer, which is taller than a phone's page. */
const claudesWithAll = {
  ...claudes,
  scope: {
    ...claudes.scope,
    grants: { allow_all_for_session: [{ kind: 'tool', tool: 'Bash' }] },
    availableDecisions: ['allow', 'allow_all_for_session', 'deny', 'cancel'],
  },
} as unknown as Asked

it('a phone whose keyboard closes over a waiting question shows what is asked', async () => {
  const { m, box, shows, asks } = await page(390, 380, true)
  await asks(claudesWithAll)
  expect(shows(m.q('permission-allow'))).toBe(1)
  expect(shows(m.q('permission-detail'))).toBeLessThan(1)
  m.host.style.height = '540px'
  await settles()
  expect(m.q('permission-card').getBoundingClientRect().height).toBeGreaterThan(box.clientHeight)
  await expect.poll(() => shows(m.q('permission-detail'))).toBe(1)
  expect(shows(m.q('permission-allow'))).toBe(1)

  // Someone who has gone on to the last answer keeps it as the page grows again.
  box.scrollTop = box.scrollHeight
  await settles()
  m.host.style.height = '560px'
  await settles()
  expect(shows(m.q('permission-allow_all_for_session'))).toBe(1)
  expect(box.scrollHeight - box.scrollTop - box.clientHeight).toBeLessThanOrEqual(1)
})
