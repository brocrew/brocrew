import type { TranscriptEvent } from '../../src/shared/conversation-events'
import { afterEach, describe, expect, it } from 'vitest'
import { page as browser } from 'vitest/browser'
import { nextTick, reactive } from 'vue'
import ConversationPane from '../../src/renderer/src/components/ConversationPane.vue'
import { applyEvent, markPermissionAnswered } from '../../src/renderer/src/lib/transcript'
import { mount, paneProps, record, visible, windowCleanup } from './harness'
import { scrollLines } from './scroll-lines'

/**
 * A waiting permission says what the agent wants and shows it together with Approve, also in a low
 * window: what doesn't fit is counted, and the wider answers wait behind one press. The page rests
 * there; a reader who scrolled away stays where they are.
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
  { where: 'a window', width: 600, height: 760, touch: false },
  { where: 'a low window', width: 600, height: 560, touch: false },
  { where: 'a phone', width: 390, height: 640, touch: true },
])('in $where a question shows what it asks together with Approve', async (at) => {
  const { m, shows, asks } = await page(at.width, at.height, at.touch)
  await asks(codexs)
  for (const part of ['permission-top', 'permission-detail', 'permission-allow'])
    expect(shows(m.q(part)), part).toBe(1)
  expect(m.host.querySelector('[data-cy="jump-to-latest"]')).toBeNull()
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

it('something new under a question that shows whole moves none of its answers', async () => {
  const { m, talk, asks } = await page(900, 900)
  await asks(claudes)
  const at = () => m.q('permission-allow').getBoundingClientRect().top
  const before = at()
  for (const text of ['A word from beside it. ', 'And another one. ']) {
    applyEvent(talk.transcript, says(text.repeat(20)))
    await settles()
    expect(at()).toBe(before)
  }
})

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
  expect(m.host.querySelector('[data-cy="jump-to-latest"]')).toBeNull()
})

it('new text right after the question does not move Approve', async () => {
  const { m, talk, asks } = await page(600, 560)
  await asks(codexs)
  const at = () => m.q('permission-allow').getBoundingClientRect().top
  const before = at()
  for (const text of ['One. ', 'Two. ', 'Three. ']) {
    applyEvent(talk.transcript, says(text.repeat(20)))
    await settles()
    expect(at()).toBe(before)
  }
})

it('a reader who goes down to the other answers stays there, and what follows the answer is followed', async () => {
  const { m, talk, box, fromEnd, shows, asks } = await page(600, 560)
  await asks(codexs)
  m.q('permission-more-answers').click()
  await settles()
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

/** A window this high, with the app's title bar over the conversation. */
const inAWindow = async (height: number, touch = false, question: Asked = claudes) => {
  await browser.viewport(1100, height)
  const opened = await page(touch ? 390 : 1030, height - 32, touch)
  await opened.asks(question)
  return opened
}

describe('what the agent wants, in plain words', () => {
  const LINES_OF_IT = 60
  const longCommand = {
    ...codexs,
    asks: 'run-a-command',
    detail: Array.from({ length: LINES_OF_IT }, (_, at) => `echo line ${String(at + 1)}`).join(
      '\n',
    ),
  } as unknown as Asked

  it.each([
    ['run-a-command', 'BroBot wants to run a command'],
    ['read-a-file', 'BroBot wants to read a file'],
    ['write-a-file', 'BroBot wants to write a file'],
    ['change-files', 'BroBot wants to change files'],
    ['read-a-web-page', 'BroBot wants to read a web page'],
    ['hand-over-files', 'BroBot wants to hand over a file'],
  ])('%s', async (asks, words) => {
    const { m } = await inAWindow(900, false, { ...claudes, asks } as Asked)
    expect(m.q('permission-wants').textContent).toBe(words)
    expect(m.host.querySelector('[data-cy="permission-action"]')).toBeNull()
  })

  it('hand-over-files, for several', async () => {
    const paths = ['/tmp/a/note.md', '/tmp/a/list.md']
    const { m } = await inAWindow(900, false, {
      ...claudes,
      asks: 'hand-over-files',
      detail: paths.join('\n'),
      scope: { ...claudes.scope, paths },
    } as Asked)
    expect(m.q('permission-wants').textContent).toBe('BroBot wants to hand over 2 files')
    for (const path of paths) expect(m.host.textContent).toContain(path)
  })

  it.each([
    ['the one a command runs in', { cwd: '/tmp/a' }, 'run-a-command', 'In /tmp/a'],
    ['the agent’s own', { agentFolder: '/tmp/a' }, 'run-a-command', 'BroBot’s folder: /tmp/a'],
    ['the agent’s own, for a file', { cwd: '/tmp/a' }, 'write-a-file', 'BroBot’s folder: /tmp/a'],
  ])('the folder stands above the answers: %s', async (_, folder, asks, words) => {
    const { m, shows } = await inAWindow(574, false, {
      ...claudes,
      asks,
      scope: { ...claudes.scope, cwd: undefined, ...folder },
    } as Asked)
    const line = m.q('permission-folder')
    expect(line.textContent?.replace(/\s+/g, ' ').trim()).toBe(words)
    expect(shows(line)).toBe(1)
    expect(line.getBoundingClientRect().bottom).toBeLessThanOrEqual(
      m.q('permission-allow').getBoundingClientRect().top,
    )
  })

  it.each([320, 390])(
    'at %i px a long name wraps, and the time and the dot stay whole',
    async (width) => {
      const { m, asks } = await page(width, 640, true)
      await asks({ ...claudes, asks: 'run-a-command' } as Asked)
      m.q('permission-wants').textContent =
        `${'Überprüfungsbeauftragte'.repeat(2)} wants to run a command`
      const top = m.q('permission-top')
      const time = top.querySelector<HTMLElement>('.time')!
      expect(time.getClientRects()).toHaveLength(1)
      expect(time.offsetHeight).toBeLessThan(2 * parseFloat(getComputedStyle(time).fontSize))
      const dot = top.querySelector<HTMLElement>('.frozen-pulse')!
      expect(dot.offsetWidth).toBe(dot.offsetHeight)
      expect(top.scrollWidth).toBeLessThanOrEqual(top.clientWidth)
    },
  )

  it('the provider’s name for it stands under Details, and not where it is the command itself', async () => {
    const own = (question: Asked) =>
      inAWindow(900, false, { ...question, asks: 'run-a-command' } as Asked)
    const claude = await own(claudes)
    expect(claude.m.q('permission-own-tool').textContent).toBe('Bash')
    claude.m.unmount()
    const codex = await own({ ...codexs, detail: codexs.action })
    expect(codex.m.all('permission-own-tool')).toHaveLength(0)
  })

  const webPage = (call: Record<string, unknown>, more = {}) =>
    ({
      ...claudes,
      action: 'WebFetch',
      asks: 'read-a-web-page',
      detail: JSON.stringify(call),
      ...more,
      scope: { ...claudes.scope, networkHosts: ['bakery.example'] },
    }) as unknown as Asked
  const url = 'https://bakery.example/orders'

  it('a web page: its address by itself, and what the agent wants to know, with its line breaks', async () => {
    const { m, shows } = await inAWindow(900, false, webPage({ url, prompt: 'Which?\n\n1. rye' }))
    const page = m.q('permission-web-page')
    expect(page.querySelector('dt')?.textContent).toBe('address')
    expect(page.querySelector('dd')?.textContent?.trim()).toBe(url)
    expect(shows(page)).toBe(1)
    expect(m.q('permission-detail').textContent).toBe('Which?\n\n1. rye')
    // The call as it was sent stands under Details; the host is in the address already.
    expect(m.q('permission-whole-call').textContent).toBe(
      `{"url":"${url}","prompt":"Which?\\n\n\\n\n1. rye"}`,
    )
    expect(m.host.textContent).not.toContain('network')
  })

  it.each([
    ['sends something else too', webPage({ url, prompt: 'Which?', follow: true })],
    ['is not shown whole', webPage({ url, prompt: 'Which?' }, { detailOmitted: 7 })],
    ['has no address', webPage({ prompt: 'Which?', page: 1 })],
  ])('a web page’s call that %s stays as it was sent', async (_, question) => {
    const { m } = await inAWindow(900, false, question)
    expect(m.all('permission-web-page')).toHaveLength(0)
    expect(m.q('permission-detail').textContent).toBe(question.detail)
    expect(m.host.textContent).toContain('bakery.example')
  })

  it('a kind nobody named keeps the provider’s own words', async () => {
    const { m } = await inAWindow(900)
    expect(m.q('permission-wants').textContent).toBe('Frozen until you answer')
    expect(m.q('permission-action').textContent).toBe('Bash')
  })

  it.each([
    { where: 'a low window', touch: false },
    { where: 'a phone', touch: true },
  ])(
    'in $where a long command starts under the title, says what is missing, and Approve is in view',
    async ({ touch }) => {
      const { m, shows } = await inAWindow(574, touch, longCommand)
      for (const part of [
        'permission-top',
        'permission-detail',
        'permission-allow',
        'permission-deny',
      ])
        expect(shows(m.q(part)), part).toBe(1)
      const text = m.q('permission-detail')
      const line = parseFloat(getComputedStyle(text).lineHeight)
      const end = m.q('cut-text-end')
      expect(shows(end)).toBe(1)
      const drawn = Math.round((text.clientHeight + end.clientHeight) / line)
      expect(text.clientHeight).toBeGreaterThanOrEqual(Math.floor(line))
      expect(end.textContent.trimEnd().endsWith(`echo line ${String(LINES_OF_IT)}`)).toBe(true)
      expect(m.q('cut-text-more').textContent.trim()).toBe(
        `Show ${String(LINES_OF_IT - drawn)} more lines`,
      )
    },
  )

  it('with the agent’s reason above it, the title still stands over a long command in a low window', async () => {
    const { m, shows } = await inAWindow(574, false, {
      ...longCommand,
      agentReason: 'Outside the project.',
    } as Asked)
    for (const part of ['permission-top', 'permission-detail', 'cut-text-end', 'permission-allow'])
      expect(shows(m.q(part)), part).toBe(1)
  })

  it('a second press where the first one was never lands on an answer', async () => {
    for (const part of ['cut-text-more', 'permission-more-answers']) {
      const { m } = await inAWindow(574, false, longCommand)
      const { left, top, width, height } = m.q(part).getBoundingClientRect()
      const under = () => document.elementFromPoint(left + width / 2, top + height / 2)
      under()!.closest('button')!.click()
      await settles()
      expect(under()?.closest('[data-permission-decision]') ?? null, part).toBeNull()
      m.unmount()
    }
  })

  it('opened, the page stays where it is read, also when something new comes', async () => {
    const { m, talk, box, shows } = await inAWindow(574, false, longCommand)
    m.q('cut-text-more').click()
    await settles()
    const at = box.scrollTop
    applyEvent(talk.transcript, says('A word from beside it. '.repeat(20)))
    await settles()
    expect(box.scrollTop).toBe(at)
    expect(shows(m.q('permission-allow')), 'Approve comes after the last line').toBe(0)
    box.scrollTop = box.scrollHeight
    await settles()
    expect(shows(m.q('permission-allow'))).toBe(1)
  })

  it('a script an outside tool is given keeps its lines, and Always allow the lines of its rule', async () => {
    const script = 'echo ok # note\nrm -rf x'
    const { m } = await inAWindow(900, false, {
      ...codexs,
      detail: `run ${JSON.stringify({ script, name: 'a' })}`,
      mcpToolCall: {
        server: 'tools',
        tool: 'run',
        parameters: [
          { name: 'script', value: script },
          { name: 'name', value: 'a' },
        ],
        listsTheWholeCall: true,
      },
      scope: {
        ...codexs.scope,
        grants: { allow_always: [{ kind: 'command-prefix', prefix: ['sh', '-c', script] }] },
      },
    } as unknown as Asked)
    /** The lines as they are drawn, by where each word stands. */
    const top = (part: string, word: string): number => {
      const words = document.createTreeWalker(m.q(part), NodeFilter.SHOW_TEXT)
      for (let node = words.nextNode(); node; node = words.nextNode()) {
        const at = node.textContent!.indexOf(word)
        if (at < 0) continue
        const range = document.createRange()
        range.setStart(node, at)
        range.setEnd(node, at + word.length)
        return range.getBoundingClientRect().top
      }
      throw new Error(`${part} does not say ${word}`)
    }
    for (const part of ['permission-detail', 'permission-does-allow_always'])
      expect(top(part, 'rm -rf x'), part).toBeGreaterThan(top(part, 'echo ok') + 8)
  })

  it('a window made lower while it waits keeps the title, the command and Approve in view', async () => {
    const { m, shows } = await inAWindow(900, false, longCommand)
    m.host.style.height = '542px'
    await browser.viewport(1100, 574)
    await settles()
    for (const part of ['permission-top', 'permission-detail', 'permission-allow'])
      expect(shows(m.q(part)), part).toBe(1)
  })

  it('answered in a low window, it opens with its Details', async () => {
    const { m, talk } = await inAWindow(574, false, longCommand)
    expect(visible(m.q('permission-details'))).toBe(false)
    // The next question waits already, so the page stays as high as it was.
    applyEvent(talk.transcript, { ...longCommand, id: 'req_2' } as Asked)
    markPermissionAnswered(talk.transcript, 'req_1', 'allow_always')
    await settles()
    m.q('permission-answered').click()
    await settles()
    expect(visible(m.q('permission-details'))).toBe(true)
    expect(visible(m.q('permission-always-keeps'))).toBe(true)
  })

  it('the wider answers wait behind one press, and stay as they were where there is room', async () => {
    const low = await inAWindow(574, false, longCommand)
    expect(visible(low.m.q('permission-allow_always'))).toBe(false)
    low.m.q('permission-more-answers').click()
    await nextTick()
    expect(visible(low.m.q('permission-allow_always'))).toBe(true)
    expect(low.m.q('permission-does-allow_always').textContent).toBe(
      'From now on, commands starting with Get-Location.',
    )
    low.m.unmount()
    const high = await inAWindow(1400, false, { ...codexs, asks: 'run-a-command' } as Asked)
    expect(visible(high.m.q('permission-allow_always'))).toBe(true)
    expect(high.m.host.querySelector('[data-cy="permission-more-answers"]')).toBeNull()
  })
})

describe('the row "needs you" above the page', () => {
  const rows = (m: Awaited<ReturnType<typeof inAWindow>>['m']) =>
    m.all('shelf-attention').filter((row) => visible(row)).length

  it.each([600, 640, 670, 900])(
    '%ipx: a permission’s card says it, so the command, Approve and Deny have the room',
    async (height) => {
      const { m, shows } = await inAWindow(height)
      expect(rows(m)).toBe(0)
      for (const part of ['permission-detail', 'permission-allow', 'permission-deny'])
        expect(shows(m.q(part)), part).toBe(1)
    },
  )

  it('is there on another tab, and not on a phone, which has no tabs', async () => {
    const { m } = await inAWindow(900)
    m.q('main-tab-files').click()
    await nextTick()
    expect(rows(m)).toBe(1)
    m.unmount()
    expect(rows((await inAWindow(600, true)).m)).toBe(0)
  })

  it('a question keeps it, except in a low window', async () => {
    const question = {
      type: 'user_input_request',
      id: 'req_q',
      prompt: 'Which one?',
      questions: [{ id: 'q', prompt: 'Which one?', options: [{ label: 'This' }] }],
    } as unknown as Asked
    const high = await inAWindow(900, false, question)
    expect(rows(high.m)).toBe(1)
    high.m.unmount()
    expect(rows((await inAWindow(600, false, question)).m)).toBe(0)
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
  m.q('permission-more-answers').click()
  await settles()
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

/** Claude's with its widest answer; with its other answers open, taller than a phone's page. */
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
  m.q('permission-more-answers').click()
  await settles()
  expect(shows(m.q('permission-allow'))).toBe(1)
  m.host.style.height = '540px'
  await settles()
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

/** Claude's about a file far too long to be shown whole. */
const aVeryLongFile = {
  ...claudes,
  kind: 'file',
  asks: 'write-a-file',
  action: 'Write',
  detail: '/Users/runner/made-up/project/long.md',
  fileChanges: [
    {
      path: '/Users/runner/made-up/project/long.md',
      status: 'replaced',
      lines: Array.from({ length: 1700 }, (_, at) => `+Line ${String(at + 1)}`).join('\n'),
      linesOmitted: 50_356,
    },
  ],
} as unknown as Asked

it.each([
  // The room the conversation has in the app's lowest window, between its bars and its box.
  { where: 'a low window', room: 303, touch: false, title: true },
  // The file's path still stands above what would be approved.
  { where: 'even less room', room: 265, touch: false, title: false },
  { where: 'a phone', room: 400, touch: true, title: true },
])('in $where a very long file shows what is asked', async ({ room, touch, title }) => {
  const { m, box, shows } = await inAWindow(800, touch, aVeryLongFile)
  m.host.style.height = `${String(m.host.clientHeight + room - box.clientHeight)}px`
  await settles()
  expect(box.clientHeight).toBe(room)
  for (const part of [
    ...(title ? ['permission-wants'] : []),
    'permission-one-file',
    'permission-file-says',
    'permission-detail',
    'cut-text-end',
    'permission-detail-omitted',
    'permission-allow',
    'permission-deny',
  ])
    await expect.poll(() => shows(m.q(part)), { message: part }).toBe(1)
})
