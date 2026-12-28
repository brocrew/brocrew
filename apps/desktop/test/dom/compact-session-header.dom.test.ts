import { afterEach, expect, it, vi } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import { defineComponent, h, nextTick, ref } from 'vue'
import SessionHeader from '../../src/renderer/src/components/SessionHeader.vue'
// Loaded for the look of the link in a wait.
import '../../src/renderer/src/components/MessageLinks.vue'
import { META, mount, unmountAll, visible } from './harness'

afterEach(unmountAll)

it('keeps the shared title, standing and panel action in a narrow compact header', async () => {
  const props = {
    session: META,
    status: 'idle' as const,
    facets: { doing: 'idle' as const, being: 'live' as const },
  }
  const full = mount(SessionHeader, props, { width: 390, height: 250 })
  const compact = mount(SessionHeader, { ...props, compact: true }, { width: 390, height: 250 })
  full.host.style.flexDirection = 'column'
  compact.host.style.flexDirection = 'column'
  await nextTick()
  const fullBar = full.q('session-header')
  const compactBar = compact.q('session-header')
  expect(compact.q('conversation-title').textContent).toBe(full.q('conversation-title').textContent)
  expect(compact.q('session-status').textContent).toBe(full.q('session-status').textContent)
  expect(compactBar.querySelectorAll('.conversation-row')).toHaveLength(1)
  expect(compactBar.getBoundingClientRect().height).toBeLessThan(
    fullBar.getBoundingClientRect().height,
  )
  expect(compactBar.scrollWidth).toBeLessThanOrEqual(compactBar.clientWidth)
  let toggles = 0
  const action = mount(
    SessionHeader,
    { ...props, compact: true, onToggleDrawer: () => toggles++ },
    { width: 390, height: 250 },
  )
  action.host.style.flexDirection = 'column'
  action.q('toggle-session-panel').click()
  expect(toggles).toBe(1)
})

it.each([320, 390])('keeps Back and a two-line title in one header at %i px', async (width) => {
  let returns = 0
  const shown = mount(
    SessionHeader,
    {
      session: META,
      status: 'idle',
      facets: { doing: 'idle', being: 'live' },
      desktopActions: false,
      compact: true,
      agentName: 'Site builder',
      identity: {
        conversation: META.sessionId,
        address: 'W4.1430.195.2548',
        title: 'Tidy the landing page header and make the logo larger on small screens',
        author: null,
      },
      fallbackTitle: 'Tidy the landing page header and make the logo larger on small screens',
      goBack: () => returns++,
    },
    { width, height: 250 },
  )
  shown.host.style.flexDirection = 'column'
  await nextTick()
  const bar = shown.q('session-header')
  expect(bar.querySelector('.header-agent-name')?.textContent).toContain('Site builder')
  // Two conversations with one title are told apart by their number, so its last digit is in sight.
  const number = bar.querySelector('.header-address')!
  const words = number.firstChild!
  const last = words.textContent!.indexOf('2548') + 3
  const digit = document.createRange()
  digit.setStart(words, last)
  digit.setEnd(words, last + 1)
  const { left, right, top, bottom } = digit.getBoundingClientRect()
  expect(digit.toString()).toBe('8')
  for (const x of [left + 1, right - 1])
    expect(document.elementFromPoint(x, (top + bottom) / 2)).toBe(number)
  expect(bar.querySelector('[data-cy="provider-chip"]')).toBeNull()
  expect(
    bar.getBoundingClientRect().height,
    JSON.stringify(
      Array.from(
        bar.querySelectorAll(
          '.conversation-row, .header-state, .header-acts, .header-title, .agent-standing',
        ),
      ).map((one) => ({
        part: one.className,
        height: one.getBoundingClientRect().height,
        display: getComputedStyle(one).display,
      })),
    ),
  ).toBeLessThanOrEqual(72)
  const title = shown.q('conversation-title')
  const back = bar.querySelector<HTMLButtonElement>('.header-back')!
  expect(bar.querySelectorAll('.conversation-row')).toHaveLength(1)
  expect(back.getBoundingClientRect().height).toBeGreaterThanOrEqual(44)
  const lineHeight = parseFloat(getComputedStyle(title).lineHeight)
  expect(title.getBoundingClientRect().height).toBeGreaterThan(lineHeight)
  expect(title.getBoundingClientRect().height).toBeLessThanOrEqual(2 * lineHeight + 1)
  expect(bar.scrollWidth).toBeLessThanOrEqual(bar.clientWidth)
  back.click()
  expect(returns).toBe(1)
})

it('keeps pending settings and approval feedback in the Back header', async () => {
  const shown = mount(
    SessionHeader,
    {
      session: {
        ...META,
        pendingApprovalMode: 'auto',
        settings: { ...META.settings, pendingModel: { value: 'next-model' } },
      },
      status: 'idle',
      facets: { doing: 'idle', being: 'live' },
      desktopActions: false,
      compact: true,
      goBack: () => {},
    },
    { width: 390, height: 250 },
  )
  shown.host.style.flexDirection = 'column'
  await nextTick()
  expect(shown.q('live-settings-pending').textContent).toContain('next-model requested')
  expect(shown.q('session-approval-next').textContent).toContain('Auto next message')
})

it.each([
  { more: 2, suffix: ' (and 2 more)' },
  { ended: 'answered' as const, suffix: ' (answered)' },
])('keeps work qualifiers while shortening only the compact title: $suffix', async (qualifier) => {
  const { suffix, ...rest } = qualifier
  const named = { label: 'W5', title: 'Build the menu page', ...rest }
  const props = {
    session: META,
    status: 'idle' as const,
    facets: { doing: 'idle' as const, being: 'live' as const },
    named,
  }
  const full = mount(SessionHeader, props, { width: 1000, height: 250 })
  const compact = mount(SessionHeader, { ...props, compact: true }, { width: 390, height: 250 })
  await nextTick()
  expect(full.q('conversation-title').textContent).toBe(`W5 · Build the menu page${suffix}`)
  expect(compact.q('conversation-title').textContent).toBe(`Build the menu page${suffix}`)
})

it.each([320, 390])('a long agent name leaves the state readable at %i px', async (width) => {
  const shown = mount(
    SessionHeader,
    {
      session: META,
      status: 'idle',
      facets: { doing: 'idle', being: 'live' },
      desktopActions: false,
      compact: true,
      agentName: 'Operations and infrastructure monitoring',
      goBack: () => {},
    },
    { width, height: 250 },
  )
  shown.host.style.flexDirection = 'column'
  await nextTick()
  const state = shown.q('session-status')
  expect(state.textContent).toContain('Idle')
  expect(state.scrollWidth).toBeLessThanOrEqual(state.clientWidth)
  const name = shown.host.querySelector<HTMLElement>('.header-agent-name')!
  expect(name.getClientRects()).toHaveLength(1)
  expect(name.clientHeight).toBeLessThan(2 * parseFloat(getComputedStyle(name).fontSize))
})

it('Back and the line below the name take the bar’s own colours where the page is light', async () => {
  const page = document.documentElement
  const theme = page.dataset.theme
  page.dataset.theme = 'defined'
  try {
    const shown = mount(
      SessionHeader,
      {
        session: META,
        status: 'working',
        facets: { doing: 'working', being: 'live' },
        activity: { text: 'running Bash' },
        lastReportAt: 1_700_000_000_000,
        desktopActions: false,
        compact: true,
        goBack: () => {},
      } as never,
      { width: 390, height: 250 },
    )
    const bar = shown.q('session-header')
    const paint = document.createElement('canvas').getContext('2d', { willReadFrequently: true })!
    const light = (colour: string): number => {
      paint.fillStyle = colour
      paint.fillRect(0, 0, 1, 1)
      const [r, g, b] = paint.getImageData(0, 0, 1, 1).data
      return 0.3 * r! + 0.6 * g! + 0.1 * b!
    }
    const onTheBar = ['.header-back', '.now-at', '[data-cy="shelf-now"] .label']
    shown.host.dataset.chatTheme = 'light'
    await nextTick()
    const behind = light(getComputedStyle(bar).backgroundColor)
    expect(behind).toBeLessThan(60)
    for (const part of onTheBar)
      expect(light(getComputedStyle(bar.querySelector(part)!).color), part).toBeGreaterThan(150)
  } finally {
    if (theme === undefined) delete page.dataset.theme
    else page.dataset.theme = theme
  }
})

it('trims the desktop header from 800 px while keeping its provider and focused action', async () => {
  await page.viewport(860, 840)
  try {
    const shown = mount(
      SessionHeader,
      { session: META, status: 'idle', facets: { doing: 'idle' }, onToggleDrawer: () => {} },
      { width: 700, height: 250 },
    )
    shown.host.style.flexDirection = 'column'
    const header = shown.q('session-header')
    const provider = shown.q('provider-chip')
    const action = shown.q('toggle-session-panel')
    expect(getComputedStyle(header).padding).toBe('8px 20px')
    action.focus()

    await page.viewport(799, 840)
    expect(getComputedStyle(header).paddingTop).toBe('20px')
    expect(document.activeElement).toBe(action)
    expect(shown.q('provider-chip')).toBe(provider)
  } finally {
    await page.viewport(1200, 808)
  }
})

it.each([
  [860, 560],
  [1320, 1020],
])('keeps rename and Check again pressable at a window width of %i px', async (width, room) => {
  await page.viewport(width, 840)
  try {
    const onCheckStatus = vi.fn()
    const liveness = ref<typeof META.liveness>({ state: 'live', since: 0 })
    const Fixture = defineComponent({
      setup: () => () =>
        h(SessionHeader, {
          session: { ...META, liveness: liveness.value },
          status: 'idle',
          facets: { doing: 'idle', disconnected: liveness.value.state === 'disconnected' },
          fallbackTitle: 'Bakery opening hours, delivery collection and the weekend menu',
          rename: vi.fn(),
          onCheckStatus,
        }),
    })
    const shown = mount(Fixture, {}, { width: room, height: 250 })
    shown.host.style.flexDirection = 'column'
    await nextTick()
    const header = shown.q('session-header')
    const height = () => header.getBoundingClientRect().height
    const connectedHeight = height()

    liveness.value = { state: 'disconnected', since: 0 }
    await nextTick()
    expect(height()).toBe(connectedHeight)

    const rename = shown.q('conversation-title-rename')
    const retry = page.getByRole('button', { name: 'Check again', exact: true })
    const name = rename.getBoundingClientRect()
    const button = retry.element().getBoundingClientRect()
    expect(name.bottom).toBeLessThanOrEqual(button.top)
    expect(rename.contains(document.elementFromPoint(name.left + 8, name.bottom - 2))).toBe(true)
    await retry.click()
    expect(onCheckStatus).toHaveBeenCalledOnce()

    liveness.value = { state: 'disconnected', since: 0, checking: true }
    await nextTick()
    expect(height()).toBe(connectedHeight)
    await expect.element(retry).not.toBeInTheDocument()
  } finally {
    await page.viewport(1200, 808)
  }
})

it('keeps a short desktop name and its edit pencil beside long conversation details', async () => {
  await page.viewport(860, 840)
  try {
    const title = ref('New bakery notes')
    const Fixture = defineComponent({
      setup: () => () =>
        h(SessionHeader, {
          session: META,
          status: 'idle',
          facets: { doing: 'idle' },
          identity: {
            conversation: META.sessionId,
            address: 'W1.123.456.789.101.112',
            title: title.value,
            author: { kind: 'person' },
          },
          rename: vi.fn(),
        }),
    })
    const shown = mount(Fixture, {}, { width: 620, height: 250 })
    shown.host.style.flexDirection = 'column'
    await nextTick()

    const edit = shown.q('conversation-title-rename')
    const words = edit.querySelector<HTMLElement>('.title-words')!
    const pencil = edit.querySelector<HTMLElement>('.title-edit-mark')!
    expect(words.scrollWidth).toBeLessThanOrEqual(words.clientWidth)

    title.value = 'Bakery opening hours and the weekend menu for the Market Street shop'
    await nextTick()
    expect(words.scrollWidth).toBeGreaterThan(words.clientWidth)
    expect(pencil.getBoundingClientRect().right).toBeLessThanOrEqual(
      edit.getBoundingClientRect().right,
    )
    expect(pencil.getBoundingClientRect().width).toBeGreaterThan(0)
    await page.getByRole('button', { name: `Rename ${title.value}` }).click()
    expect(document.activeElement).toBe(shown.q('conversation-title-input'))
    await userEvent.keyboard('{Escape}')

    await page.viewport(1600, 840)
    shown.host.style.width = '1200px'
    const wideTitle = shown
      .q('conversation-title-rename')
      .querySelector<HTMLElement>('.title-words')!
    expect(wideTitle.scrollWidth).toBeLessThanOrEqual(wideTitle.clientWidth)
  } finally {
    await page.viewport(1200, 808)
  }
})

it.each([
  { address: 'W1', room: 300 },
  { address: 'W4.1430.195.2347', room: 402 },
])(
  'keeps a task reached with the keyboard clear of the header’s buttons, beside $address',
  async (one) => {
    await page.viewport(860, 840)
    try {
      const shown = mount(
        SessionHeader,
        {
          session: META,
          status: 'idle',
          facets: { doing: 'idle' },
          named: { label: 'W1', title: 'Bakery website' },
          identity: {
            conversation: META.sessionId,
            address: one.address,
            title: 'Bakery website',
            author: { kind: 'person' },
          },
          openTask: () => {},
          rename: vi.fn(),
          onToggleDrawer: () => {},
        } as never,
        { width: one.room, height: 250 },
      )
      shown.host.style.flexDirection = 'column'
      await nextTick()
      const task = shown.q('conversation-linked-task')
      shown.q('conversation-title-rename').focus()
      await userEvent.keyboard('{Tab}')
      expect(document.activeElement).toBe(task)
      const box = task.getBoundingClientRect()
      expect(box.width).toBeGreaterThan(0)
      for (const x of [box.left + 3, box.right - 3]) {
        const there = document.elementFromPoint(x, box.top + box.height / 2)
        expect(task.contains(there), `covered or cut off at ${x}`).toBe(true)
      }
      const number = shown.q('conversation-number')
      expect(number.textContent).toBe(one.address)
      expect(number.getBoundingClientRect().right).toBeLessThanOrEqual(box.left)
    } finally {
      await page.viewport(1200, 808)
    }
  },
)

it('gives way in order: the last report, the task, the word before the number, never the number', async () => {
  await page.viewport(1320, 840)
  try {
    const shown = mount(
      SessionHeader,
      {
        session: META,
        status: 'idle',
        facets: { doing: 'idle' },
        lastReportAt: 1_700_000_000_000,
        named: { label: 'W1', title: 'Bakery website' },
        identity: {
          conversation: META.sessionId,
          address: 'W1',
          title: 'Bakery website',
          author: { kind: 'agent' },
        },
        openTask: () => {},
        rename: vi.fn(),
        onToggleDrawer: () => {},
      } as never,
      { width: 402, height: 250 },
    )
    shown.host.style.flexDirection = 'column'
    await nextTick()
    const words = shown.host.querySelector<HTMLElement>('.title-words')!
    const line = () => shown.q('conversation-title').getBoundingClientRect()
    const inTheLine = (one: Element) => one.getBoundingClientRect().top < line().bottom - 1
    const number = shown.q('conversation-number')
    const word = shown.q('conversation-word')
    const task = shown.q('conversation-linked-task')
    const report = shown.q('shelf-last-report')
    const cut = (one: Element) => one.scrollWidth > one.clientWidth
    const seen = () => [inTheLine(number), inTheLine(word), inTheLine(report)]
    const height = shown.q('session-header').getBoundingClientRect().height
    expect(seen()).toEqual([true, false, false])
    // The keyboard brings the task into view all the same.
    shown.q('conversation-title-rename').focus()
    await userEvent.keyboard('{Tab}')
    expect(document.activeElement).toBe(task)
    expect(inTheLine(task)).toBe(true)
    task.blur()

    shown.host.style.width = '600px'
    await nextTick()
    expect(cut(words)).toBe(false)
    expect(seen().slice(0, 2)).toEqual([true, true])
    expect(cut(task)).toBe(true)

    shown.host.style.width = '1100px'
    await nextTick()
    expect(cut(words)).toBe(false)
    expect(seen()).toEqual([true, true, true])
    expect(cut(task)).toBe(false)
    expect(shown.q('session-header').getBoundingClientRect().height).toBe(height)

    // The state word stands on the title's baseline.
    const baseline = (one: Element) => {
      const mark = one.appendChild(document.createElement('i'))
      mark.style.display = 'inline-block'
      const at = mark.getBoundingClientRect().bottom
      mark.remove()
      return at
    }
    expect(baseline(shown.q('session-status'))).toBeCloseTo(baseline(words), 0)
  } finally {
    await page.viewport(1200, 808)
  }
})

it.each([
  { room: 402, word: false },
  { room: 628, word: false },
  { room: 1068, word: true },
])(
  'a long wait gives way to the title and stays off the buttons, at $room px',
  async ({ room, word }) => {
    await page.viewport(1320, 840)
    try {
      const wait =
        'Waiting on BroBot (the owner of W1.1 · Write the weekend menu for Saturday and Sunday)'
      const shown = mount(
        SessionHeader,
        {
          session: META,
          status: 'idle',
          facets: { doing: 'idle' },
          ownWait: { label: 'W1', word: wait, brief: wait, detail: wait },
          identity: {
            conversation: META.sessionId,
            address: 'W1',
            title: 'Bakery website',
            author: { kind: 'agent' },
          },
          rename: vi.fn(),
          archive: async () => null,
        } as never,
        { width: room, height: 250 },
      )
      shown.host.style.flexDirection = 'column'
      await nextTick()
      const words = shown.host.querySelector<HTMLElement>('.title-words')!
      const state = shown.q('session-status')
      const box = (one: Element) => one.getBoundingClientRect()
      expect(state.textContent).toContain('Waiting on BroBot')
      if (room > 402) expect(words.scrollWidth).toBeLessThanOrEqual(words.clientWidth)
      // The narrowest header has room for a few letters of it at most, so it leaves it out.
      const standing = box(shown.q('agent-standing'))
      expect(box(state).top < standing.bottom - 1).toBe(room > 402)
      expect(standing.left).toBeGreaterThanOrEqual(box(shown.q('conversation-title')).right)
      expect(standing.right).toBeLessThanOrEqual(box(shown.q('conversation-more')).left)
      // Room for whom it waits on, at least.
      if (room > 402) expect(box(state).width).toBeGreaterThan(120)
      expect(state.title).toBe(wait)
      const line = box(shown.q('conversation-title'))
      expect(box(shown.q('conversation-number')).top).toBeLessThan(line.bottom - 1)
      expect(box(shown.q('conversation-word')).top < line.bottom - 1).toBe(word)
    } finally {
      await page.viewport(1200, 808)
    }
  },
)

it.each(
  [402, 628, 1068].flatMap((room) =>
    ['W9', 'W4.1430.195.2347'].map((address) => ({ room, address })),
  ),
)('keeps the number $address whole beside a long title at $room px', async ({ room, address }) => {
  await page.viewport(1320, 840)
  try {
    const title = 'The new bakery website with its weekend menu, opening hours and order form'
    const shown = mount(
      SessionHeader,
      {
        session: META,
        status: 'idle',
        facets: { doing: 'idle', needing: 'permission' },
        named: { label: address, title },
        identity: {
          conversation: META.sessionId,
          address,
          title: title.repeat(2),
          author: { kind: 'person' },
        },
        openTask: () => {},
        rename: vi.fn(),
        archive: async () => null,
      } as never,
      { width: room, height: 250 },
    )
    shown.host.style.flexDirection = 'column'
    await nextTick()
    const box = (one: Element) => one.getBoundingClientRect()
    const name = shown.q('conversation-title')
    const number = shown.q('conversation-number')
    const state = shown.q('session-status')
    expect(number.textContent).toBe(address)
    expect(number.title).toBe(`Conversation ${address}`)
    expect(box(number).top).toBeLessThan(box(name).bottom - 1)
    expect(number.scrollWidth).toBeLessThanOrEqual(Math.ceil(box(number).width))
    // The title is cut for it, and says itself whole on its hover.
    const words = shown.host.querySelector<HTMLElement>('.title-words')!
    expect(words.scrollWidth).toBeGreaterThan(words.clientWidth)
    expect(name.title).toContain(title)
    expect(box(name).right).toBeLessThanOrEqual(box(number).left)
    expect(box(number).right).toBeLessThanOrEqual(box(state).left)
    expect(state.scrollWidth).toBeLessThanOrEqual(state.clientWidth + 1)
    expect(box(state).right).toBeLessThanOrEqual(box(shown.q('conversation-more')).left)
    // The number is never shortened, whatever that leaves of the title in the narrowest header.
    if (room > 402) expect(box(name).width).toBeGreaterThan(80)
  } finally {
    await page.viewport(1200, 808)
  }
})

const WAITS_ON = 'Write the weekend menu for Saturday and Sunday'
/** A wait moves between the header's lines in the frame that sizes it, before that is painted. */
const painted = async () => {
  for (let i = 0; i < 2; i++) await new Promise(requestAnimationFrame)
}
it.each(
  ['W1.1', 'W4.1430.195.2347'].flatMap((number) =>
    (['waiting-on-a-worker', 'waiting-on-an-answer'] as const).flatMap((is) =>
      ['Bakery website', 'The new bakery website with its weekend menu and order form'].map(
        (title) => ({ number, is, title }),
      ),
    ),
  ),
)('$is on $number beside "$title": whole or not at all, at every width', async (one) => {
  await page.viewport(1320, 840)
  try {
    const on = `BroBot (the owner of ${one.number} · ${WAITS_ON})`
    const answer = one.is === 'waiting-on-an-answer'
    const shown = mount(
      SessionHeader,
      {
        session: META,
        status: 'idle',
        facets: { doing: 'idle', waiting: one.is },
        state: answer ? { is: one.is, from: on } : { is: one.is, on: [on] },
        identity: {
          conversation: META.sessionId,
          address: one.number,
          title: one.title,
          author: { kind: 'agent' },
        },
        rename: vi.fn(),
        archive: async () => null,
      } as never,
      { width: 1100, height: 250 },
    )
    shown.host.style.flexDirection = 'column'
    await nextTick()
    const box = (of: Element) => of.getBoundingClientRect()
    const state = shown.q('session-status')
    const standing = shown.q('agent-standing')
    const says = answer ? `an answer from ${one.number}` : one.number
    expect(state.textContent?.trim()).toBe(`Waiting on ${says}`)
    expect(state.title).toBe(`Waiting on ${answer ? 'an answer from ' : ''}${on}`)
    const height = box(shown.q('session-header')).height
    const wrong: string[] = []
    const stands: number[] = []
    const gone: number[] = []
    const words = shown.host.querySelector('.files-here span')!
    let labelled = 0
    for (let room = 330; room <= 1100; room += 11) {
      shown.host.style.width = `${room}px`
      await painted()
      const more = box(shown.q('conversation-more')).left
      const number = box(shown.q('conversation-number'))
      const there = box(state).top < box(standing).bottom - 1
      if (there) stands.push(room)
      else gone.push(room)
      if (!labelled && box(words).width > 0) labelled = room
      if (there && box(state).right > box(standing).right + 1) wrong.push(`${room}: cut`)
      if (there && state.scrollWidth > state.clientWidth + 1) wrong.push(`${room}: shortened`)
      if (there && number.right > box(state).left + 1) wrong.push(`${room}: on the number`)
      if (Math.max(number.right, box(standing).right) > more + 1) wrong.push(`${room}: on the ⋯`)
      if (box(shown.q('session-header')).height !== height) wrong.push(`${room}: taller`)
    }
    expect(wrong).toEqual([])
    // Once there is room for it, it stays. Only the words "Files here" take room back, at the one
    // width where they come in. Short numbers have room beside them at 800 px, two long ones in a
    // wider header.
    expect(labelled).toBeGreaterThan(600)
    const icon = (room: number) => room < labelled
    const worded = (room: number) => room >= labelled
    for (const side of [icon, worded]) {
      const first = stands.find(side) ?? Infinity
      expect(gone.filter(side).filter((room) => room > first)).toEqual([])
    }
    expect(stands.find(worded)).toBeLessThanOrEqual(one.number === 'W1.1' ? 800 : 950)
    expect(stands.at(-1)).toBeGreaterThan(1080)

    // In a window under 800 px the header has its other layout, and is no taller for the wait either.
    await page.viewport(760, 840)
    shown.host.style.width = '476px'
    const waits = box(shown.q('session-header')).height
    standing.style.display = 'none'
    expect(box(shown.q('session-header')).height).toBeCloseTo(waits, 0)
  } finally {
    await page.viewport(1200, 808)
  }
})

/** The header of a conversation that waits on another one. */
function waitingHeader(of: {
  address: string
  on: string
  room: number
  title?: string
  drawerOpen?: boolean
}) {
  const shown = mount(
    SessionHeader,
    {
      session: META,
      status: 'idle',
      drawerOpen: of.drawerOpen ?? false,
      facets: { doing: 'idle', waiting: 'waiting-on-a-worker' },
      state: { is: 'waiting-on-a-worker', on: [`Ada (the owner of ${of.on} · ${WAITS_ON})`] },
      identity: {
        conversation: META.sessionId,
        address: of.address,
        title: of.title ?? 'Bakery website',
        author: { kind: 'agent' },
      },
      rename: vi.fn(),
      archive: async () => null,
    } as never,
    { width: of.room, height: 250 },
  )
  shown.host.style.flexDirection = 'column'
  return shown
}

it('says a wait on the second line where the first has no room, and in one of them only', async () => {
  await page.viewport(1320, 840)
  try {
    const [own, on] = ['W4.1430.195.2347', 'W4.1430.195.2601']
    const shown = waitingHeader({
      address: own,
      on,
      room: 628,
      title: 'The new bakery website with its weekend menu and order form',
    })
    const box = (of: Element) => of.getBoundingClientRect()
    const below = () => shown.all('session-status-below')
    await expect.poll(() => below().length).toBe(1)
    const height = box(shown.q('session-header')).height
    const word = below()[0]!.querySelector<HTMLElement>('.standing-word')!
    expect(word.textContent?.trim()).toBe(`Waiting on ${on}`)
    expect(word.title).toContain(WAITS_ON)
    expect(box(word).top).toBeGreaterThan(box(shown.q('conversation-title')).bottom - 4)
    expect(box(word).bottom).toBeLessThanOrEqual(box(shown.q('session-header')).bottom)
    expect(box(word).right).toBeLessThanOrEqual(box(shown.q('conversation-more')).left)
    expect(word.scrollWidth).toBeLessThanOrEqual(word.clientWidth + 1)
    expect(visible(shown.q('session-status'))).toBe(false)
    const provider = shown.host.querySelector<HTMLElement>('.provider-label')!
    expect(provider.scrollWidth).toBeLessThanOrEqual(provider.clientWidth)

    shown.host.style.width = '1000px'
    await expect.poll(() => below().length).toBe(0)
    expect(visible(shown.q('session-status'))).toBe(true)
    expect(box(shown.q('session-header')).height).toBe(height)
    shown.host.style.width = '628px'
    await expect.poll(() => below().length).toBe(1)
    expect(box(shown.q('session-header')).height).toBe(height)
  } finally {
    await page.viewport(1200, 808)
  }
})

// A window at 1320 px with the panel open leaves 628: a short number has room beside the title there,
// and a long one stands on the second line.
it.each([
  { address: 'W1', on: 'W1.1', place: 'beside' },
  { address: 'W4.1430.195.2347', on: 'W4.1430.195.2601', place: 'below' },
])('says a wait on $on in one place and whole, whichever way the header is sized', async (one) => {
  await page.viewport(1320, 840)
  try {
    const { address, on, place } = one
    const shown = waitingHeader({ address, on, room: 1100, drawerOpen: true })
    const box = (of: Element) => of.getBoundingClientRect()
    const wrong: string[] = []
    const at = async (room: number) => {
      shown.host.style.width = `${room}px`
      await painted()
      const places = [...shown.host.querySelectorAll<HTMLElement>('.standing-word')].filter(
        (word) => visible(word) && box(word).top < box(word.parentElement!).bottom - 1,
      )
      for (const word of places) {
        if (box(word).right > box(word.parentElement!).right + 1) wrong.push(`${room}: cut`)
        if (word.scrollWidth > word.clientWidth + 1) wrong.push(`${room}: shortened`)
        if (box(word).bottom > box(shown.q('session-header')).bottom) wrong.push(`${room}: low`)
      }
      if (places.length > 1) wrong.push(`${room}: twice`)
      const number = box(shown.q('conversation-number')).right
      if (number > box(shown.q('conversation-more')).left + 1) wrong.push(`${room}: on the ⋯`)
      return places[0]?.closest('.waits-below') ? 'below' : places.length ? 'beside' : 'gone'
    }
    const rooms = Array.from({ length: 36 }, (_, i) => 330 + i * 22)
    const wider: string[] = []
    for (const room of rooms) wider.push(await at(room))
    const narrower: string[] = []
    for (const room of [...rooms].reverse()) narrower.unshift(await at(room))
    expect(wrong).toEqual([])
    expect(narrower).toEqual(wider)
    expect(wider.at(-1)).toBe('beside')

    // The title is whole beside a short wait, and has the room that a long one left.
    expect(await at(628)).toBe(place)
    const words = shown.host.querySelector<HTMLElement>('.title-words')!
    expect(words.scrollWidth).toBeLessThanOrEqual(words.clientWidth)
  } finally {
    await page.viewport(1200, 808)
  }
})

it('shows a wait without room on either line once the keyboard reaches it', async () => {
  await page.viewport(860, 840)
  try {
    const on = 'W4.1430.195.2601'
    const shown = waitingHeader({ address: 'W4.1430.195.2347', on, room: 402, drawerOpen: true })
    await painted()
    const word = shown.q('session-status-below').querySelector<HTMLElement>('.standing-word')!
    const inLine = () =>
      word.getBoundingClientRect().top < word.parentElement!.getBoundingClientRect().bottom - 1
    expect(inLine()).toBe(false)
    // What can't be shown takes no room from the connection beside it.
    expect(word.parentElement!.getBoundingClientRect().width).toBe(0)
    shown.q('conversation-title-rename').focus()
    for (let i = 0; i < 6 && document.activeElement !== word; i++) await userEvent.keyboard('{Tab}')
    expect(document.activeElement).toBe(word)
    expect(inLine()).toBe(true)
  } finally {
    await page.viewport(1200, 808)
  }
})

it('cuts a long activity before the last report, and leaves no dot alone where neither fits', async () => {
  await page.viewport(1320, 840)
  try {
    const shown = mount(
      SessionHeader,
      {
        session: META,
        status: 'working',
        facets: { doing: 'working' },
        activity: {
          doing: 'working',
          tone: 'live',
          word: 'running',
          detail: 'mcp__plugin-chrome__list_browser_profiles_of_the_whole_team_at_once',
        },
        lastReportAt: 1_700_000_000_000,
        fallbackTitle: 'Bakery website',
      } as never,
      { width: 800, height: 250 },
    )
    shown.host.style.flexDirection = 'column'
    await nextTick()
    const now = shown.q('shelf-now')
    const label = shown.q('shelf-activity')
    const report = shown.q('shelf-last-report')
    const box = (one: Element) => one.getBoundingClientRect()
    const inTheLine = (one: Element) => box(one).top < box(now).bottom - 1
    expect([inTheLine(label), inTheLine(report)]).toEqual([true, true])
    expect(label.scrollWidth).toBeGreaterThan(label.clientWidth)
    expect(box(label).width).toBeGreaterThan(40)
    expect(box(report).right).toBeLessThanOrEqual(box(now).right + 0.5)
    const height = box(shown.q('session-header')).height

    shown.host.style.width = '330px'
    await nextTick()
    const dots = [...now.querySelectorAll('.dot, .now-dot')]
    expect(dots).toHaveLength(2)
    expect(dots.filter(inTheLine)).toHaveLength(0)
    expect(box(shown.q('session-header')).height).toBe(height)
  } finally {
    await page.viewport(1200, 808)
  }
})

it('says in the narrowest header too that the agent waits on the person', async () => {
  await page.viewport(860, 840)
  try {
    const shown = mount(
      SessionHeader,
      {
        session: META,
        status: 'idle',
        facets: { doing: 'idle' },
        ownWait: {
          label: 'W1',
          word: 'waiting on you',
          brief: 'waiting on you',
          detail: 'waiting on you: a price',
        },
        fallbackTitle: 'Bakery opening hours and the weekend menu for the Market Street shop',
        rename: vi.fn(),
      } as never,
      { width: 402, height: 250 },
    )
    shown.host.style.flexDirection = 'column'
    await nextTick()
    const state = shown.q('session-status')
    expect(state.textContent?.trim()).toBe('Waiting on you')
    const line = shown.q('agent-standing').getBoundingClientRect()
    expect(state.getBoundingClientRect().top).toBeLessThan(line.bottom - 1)
    expect(state.scrollWidth).toBeLessThanOrEqual(state.clientWidth)
    await userEvent.tab()
    state.focus()
    expect(parseFloat(getComputedStyle(state).outlineOffset)).toBeLessThan(0)
  } finally {
    await page.viewport(1200, 808)
  }
})
