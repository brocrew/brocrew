import { afterEach, describe, expect, it } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import { defineComponent, h, nextTick, provide, ref } from 'vue'
import TaskTree from '../../src/renderer/src/components/TaskTree.vue'
import { CLIENT_PROVIDERS } from '../../src/renderer/src/client-provider/injection'
import { screenFacts } from '../../src/renderer/src/composables/useWhoCalledWhom'
import type { WorkUnder, WorkUnderAsked } from '../../src/shared/work-under'
import { mount, unmountAll, type Mounted } from './harness'

afterEach(() => {
  unmountAll()
  screenFacts().update({ goTo: null, railSays: null })
})

interface Made {
  readonly piece: string
  readonly title: string
  readonly holder: string
  ended?: 'done' | 'closed'
  /** When it is done; null where that was not recorded. */
  condition?: string | null
}
const made = (piece: string, title: string, holder: string, ended?: Made['ended']): Made => ({
  piece,
  title,
  holder,
  ...(ended ? { ended } : {}),
})

/** The bakery: a menu given to Ada, who gave out two pieces, one of them further; two are closed. */
const BAKERY = (): Record<string, Made[]> => ({
  W1: [
    made('W1.1', 'Add a map', 'max', 'closed'),
    made('W1.2', 'Weekend menu', 'ada'),
    made('W1.3', 'Contact form', 'ali', 'done'),
  ],
  'W1.2': [made('W1.2.1', 'Check the prices', 'sam'), made('W1.2.2', 'Lay out the menu', 'jo')],
  'W1.2.1': [made('W1.2.1.1', 'Check the pastry prices', 'mia')],
})

function answer(work: Record<string, Made[]>, asked: WorkUnderAsked, unread: number): WorkUnder {
  const root = asked.level === 'held-by' && asked.of === 'bakery'
  const level =
    asked.level === 'under'
      ? (work[asked.of] ?? [])
      : Object.values(work)
          .flat()
          .filter((one) => one.holder === asked.of)
  const wanted = level.filter((one) => !!one.ended === (asked.list === 'ended'))
  const listed = asked.list === 'open' ? wanted : [...wanted].reverse()
  return {
    rows: listed.slice(0, asked.limit).map((one) => ({
      piece: one.piece,
      label: one.piece,
      title: one.title,
      state: one.ended === 'done' ? 'answered' : one.ended ? 'closed' : 'working',
      ...(one.ended === 'done' ? { outcome: 'done' as const } : {}),
      givenToProfile: one.holder,
      holder: one.holder,
      givenAt: Date.now() - 600_000,
      definitionOfDone:
        one.condition === undefined ? 'The page says the right hours.' : one.condition,
      under: work[one.piece]?.length ?? 0,
    })),
    next: null,
    open: level.filter((one) => !one.ended).length,
    ended: level.filter((one) => one.ended).length,
    unread,
    ...(asked.level === 'under'
      ? {}
      : { root: root ? { piece: 'W1', label: 'W1', title: null } : null }),
  }
}

async function draw(
  work = BAKERY(),
  conversation = 'bakery',
  width = 1000,
  title = 'Bakery website',
  unread = 0,
) {
  await page.viewport(width + 60, 900)
  const opened: string[] = []
  screenFacts().update({ goTo: (id) => opened.push(id) })
  const revision = ref(0)
  let fails = false
  const sessions = {
    workUnder: async (asked: WorkUnderAsked) => {
      if (fails) throw new Error('fictional failure')
      return answer(work, asked, unread)
    },
  }
  const m = mount(
    defineComponent({
      setup() {
        provide(CLIENT_PROVIDERS, { sessions } as never)
        return () =>
          h(TaskTree, {
            conversation,
            title,
            profile: 'brobot',
            identities: null,
            active: true,
            revision: revision.value,
          })
      },
    }),
    {},
    { width, height: 800 },
  )
  const settle = async () => {
    for (let i = 0; i < 12; i += 1) await Promise.resolve()
    await nextTick()
    await new Promise((done) => setTimeout(done, 20))
  }
  await settle()
  return { m, opened, revision, settle, work, fail: (now: boolean) => (fails = now) }
}
const labels = (m: Mounted) =>
  [...m.host.querySelectorAll('.heading')].map((one) => one.textContent?.trim())
const row = (m: Mounted, piece: string) => m.q(`task-tree-row-${piece}`)
const arrow = (m: Mounted, piece: string) =>
  row(m, piece).querySelector<HTMLButtonElement>(':scope > [data-cy="task-tree-arrow"]')!

describe('the Tasks tab', () => {
  it('starts with the conversation’s own work open, its branches folded, and the closed ones apart', async () => {
    const { m } = await draw()
    expect(m.q('task-tree').textContent).toContain('W1 · Bakery website')
    expect(labels(m)).toEqual(['W1.2'])
    expect(m.q('task-tree-ended').textContent?.trim()).toBe('2 closed')
    expect(arrow(m, 'W1.2').getAttribute('aria-expanded')).toBe('false')
  })

  it('says when work could not be read, and does not call itself empty then', async () => {
    const { m } = await draw({}, 'ada', 1000, 'Bakery website', 1)
    expect(m.q('task-tree-unread').textContent).toBe(
      '1 entry unread; work may be missing or outdated.',
    )
    expect(m.all('task-tree-empty')).toHaveLength(0)
  })

  it('opens one level for each arrow, and folds it with what was open below', async () => {
    const { m, settle } = await draw()
    arrow(m, 'W1.2').click()
    await settle()
    expect(labels(m)).toEqual(['W1.2', 'W1.2.1', 'W1.2.2'])
    expect(row(m, 'W1.2.2').querySelector('[data-cy="task-tree-arrow"]')).toBeNull()
    arrow(m, 'W1.2.1').click()
    await settle()
    expect(labels(m)).toEqual(['W1.2', 'W1.2.1', 'W1.2.1.1', 'W1.2.2'])
    const left = (piece: string) =>
      row(m, piece).querySelector('.bb-raised-item')!.getBoundingClientRect().left
    expect(left('W1.2.1') - left('W1.2')).toBeCloseTo(34, 0)
    expect(left('W1.2.1.1') - left('W1.2.1')).toBeCloseTo(34, 0)
    arrow(m, 'W1.2').click()
    await settle()
    arrow(m, 'W1.2').click()
    await settle()
    expect(labels(m)).toEqual(['W1.2', 'W1.2.1', 'W1.2.2'])
  })

  it('shows the closed ones newest first, each with how it ended', async () => {
    const { m, settle } = await draw()
    m.q('task-tree-ended').click()
    await settle()
    expect(labels(m)).toEqual(['W1.2', 'W1.3', 'W1.1'])
    expect(row(m, 'W1.3').querySelector('[data-cy="work-report-outcome"]')).not.toBeNull()
    expect(row(m, 'W1.1').querySelector('[data-cy="work-report-word"]')?.textContent).toBe('closed')
  })

  it('starts at the task an agent holds, with no heading, and that row opens nothing', async () => {
    const { m } = await draw(BAKERY(), 'ada')
    expect(labels(m)).toEqual(['W1.2'])
    expect(m.host.querySelector('[data-cy="task-tree-root"]')).toBeNull()
    expect(row(m, 'W1.2').querySelector('[data-cy="work-row-open"]')).toBeNull()
  })

  it('opens the conversation that holds the work from anywhere on the row, but not from its arrow', async () => {
    const { m, opened, settle } = await draw()
    arrow(m, 'W1.2').click()
    await settle()
    expect(opened).toEqual([])
    row(m, 'W1.2').querySelector<HTMLElement>('.bb-raised-item')!.click()
    row(m, 'W1.2.1').querySelector<HTMLButtonElement>('[data-cy="work-row-open"]')!.click()
    expect(opened).toEqual(['ada', 'sam'])
    const name = row(m, 'W1.2').querySelector('[data-cy="work-row-open"]')!
    expect(name.getAttribute('aria-label')).toBe('W1.2: open ada’s conversation')
  })

  it('leaves a link in a title to the link', async () => {
    const work = { W1: [made('W1.1', 'read [the brief](https://example.com) and report', 'ada')] }
    const { m, opened } = await draw(work)
    await expect.poll(() => row(m, 'W1.1').querySelector('.said a, .said button')).not.toBeNull()
    const link = row(m, 'W1.1').querySelector<HTMLElement>('.said a, .said button')!
    link.addEventListener('click', (event) => event.preventDefault())
    link.click()
    expect(opened).toEqual([])
  })

  it('goes through the tree by keys: down, open, up and fold', async () => {
    const { m, settle } = await draw()
    m.q('task-tree-root').focus()
    await userEvent.keyboard('{ArrowDown}')
    expect(document.activeElement).toBe(arrow(m, 'W1.2'))
    await userEvent.keyboard('{ArrowRight}')
    await settle()
    expect(labels(m)).toContain('W1.2.1')
    await userEvent.keyboard('{ArrowDown}{ArrowDown}')
    expect(document.activeElement).toBe(arrow(m, 'W1.2.1'))
    await userEvent.keyboard('{ArrowLeft}')
    expect(document.activeElement).toBe(arrow(m, 'W1.2'))
    await userEvent.keyboard('{ArrowLeft}')
    await settle()
    expect(labels(m)).toEqual(['W1.2'])
  })

  it('leaves a key with Alt, Ctrl, Cmd or Shift to the app', async () => {
    const { m, settle } = await draw()
    arrow(m, 'W1.2').focus()
    for (const held of ['Alt', 'Control', 'Meta', 'Shift'])
      await userEvent.keyboard(`{${held}>}{ArrowRight}{/${held}}`)
    await settle()
    expect(arrow(m, 'W1.2').getAttribute('aria-expanded')).toBe('false')
    expect(document.activeElement).toBe(arrow(m, 'W1.2'))
  })

  it('changes a row in its place, and moves a finished one to the closed', async () => {
    const { m, revision, settle, work } = await draw()
    arrow(m, 'W1.2').click()
    await settle()
    const kept = row(m, 'W1.2')
    work['W1.2']![0]!.ended = 'done'
    revision.value += 1
    await expect.poll(() => labels(m), { timeout: 8_000 }).toEqual(['W1.2', 'W1.2.2'])
    expect(row(m, 'W1.2')).toBe(kept)
    const ended = m.all('task-tree-ended').map((one) => one.textContent?.trim())
    expect(ended).toEqual(['1 closed', '2 closed'])
  })

  it('says when a level could not be read, and reads it again on a press', async () => {
    const { m, settle, fail } = await draw()
    fail(true)
    arrow(m, 'W1.2').click()
    await settle()
    expect(m.q('task-tree-failed').textContent).toContain('Couldn’t read these tasks.')
    fail(false)
    m.q('task-tree-failed').querySelector('button')!.click()
    await settle()
    expect(labels(m)).toEqual(['W1.2', 'W1.2.1', 'W1.2.2'])
  })

  it('says when a piece is done, on open and closed ones, and nothing where it is not known', async () => {
    const condition = `${'A long fictional result must be recorded. '.repeat(8)}\nA separate check must pass.`
    const work = BAKERY()
    work['W1']!.push(
      { ...made('W1.4', 'Order the stall', 'jo'), condition },
      { ...made('W1.5', 'Ask about the power', 'jo'), condition: null },
    )
    const { m, settle } = await draw(work, 'bakery', 620)
    m.q('task-tree-ended').click()
    await settle()
    const done = (piece: string) =>
      row(m, piece).querySelector<HTMLElement>(':scope > .bb-raised-item [data-cy="work-row-done"]')
    expect(done('W1.2')!.textContent).toMatch(/Done when:\s*The page says the right hours\./)
    expect(done('W1.3')!.textContent).toMatch(/Done when:\s*The page says the right hours\./)
    expect(done('W1.5')).toBeNull()
    expect(m.all('work-row-done-more')).toHaveLength(1)
  })

  it('cuts a long condition after two lines, with the rest one press away on its row', async () => {
    const condition = `${'A long fictional result must be recorded. '.repeat(8)}\nA separate check must pass.`
    const work = BAKERY()
    work['W1']!.push({ ...made('W1.4', 'Order the stall', 'jo'), condition })
    const { m, opened } = await draw(work, 'bakery', 620)
    const long = row(m, 'W1.4').querySelector<HTMLElement>('[data-cy="work-row-done"]')!
    const card = row(m, 'W1.4').querySelector<HTMLElement>('.bb-raised-item')!
    const more = m.q('work-row-done-more')
    const line = parseFloat(getComputedStyle(long).lineHeight)
    const short = row(m, 'W1.2').querySelector<HTMLElement>('.bb-raised-item')!.offsetHeight
    expect(long.clientHeight).toBeCloseTo(2 * line, 0)
    expect(card.offsetHeight - short).toBeCloseTo(line, 0)
    expect(more.textContent?.trim()).toBe('Show more')
    expect(more.getAttribute('aria-label')).toMatch(/^Show more: .*W1\.4/)
    more.focus()
    await userEvent.keyboard('{Enter}')
    await expect.poll(() => more.textContent?.trim()).toBe('Show less')
    expect(more.getAttribute('aria-label')).toMatch(/^Show less: .*W1\.4/)
    expect(long.scrollHeight).toBeLessThanOrEqual(long.clientHeight + 1)
    expect(long.clientHeight).toBeGreaterThan(4 * line)
    expect(long.innerText).toContain('A separate check must pass.')
    await userEvent.keyboard('{Enter}')
    await expect.poll(() => long.clientHeight).toBeLessThan(2 * line + 1)
    expect(document.activeElement).toBe(more)
    expect(opened).toEqual([])
  })

  it.each([
    ['table', '| Day | Bread |\n| --- | --- |\n| Friday | Rye |\n| Saturday | Spelt |'],
    ['pre', '```\nFriday: rye\nSaturday: spelt\nSunday: closed\n```'],
  ])('cuts a condition with a %s after two lines until it is opened', async (tag, block) => {
    const work = BAKERY()
    const condition = `The list is right.\n\n${block}`
    work['W1']!.push({ ...made('W1.4', 'Order the bread', 'jo'), condition })
    const { m } = await draw(work, 'bakery', 300)
    const words = row(m, 'W1.4').querySelector<HTMLElement>('[data-cy="work-row-done"]')!
    const line = parseFloat(getComputedStyle(words).lineHeight)
    const drawnAs = () => getComputedStyle(words.querySelector(tag)!).display
    await expect.poll(() => m.all('work-row-done-more').length).toBe(1)
    // Two lines, and the space between two paragraphs.
    expect(words.clientHeight).toBeLessThan(3 * line)
    await userEvent.click(m.q('work-row-done-more'))
    await expect.poll(drawnAs).toBe(tag === 'table' ? 'table' : 'block')
    expect(words.scrollHeight).toBeLessThanOrEqual(words.clientHeight + 1)
    expect(words.clientHeight).toBeGreaterThan(3 * line)
  })

  it('offers the rest of a condition only while it is cut, as the page gets narrower and wider', async () => {
    const work = BAKERY()
    const condition =
      'The stall, the awning and both long tables are paid, and the power is there by seven.'
    work['W1']!.push({ ...made('W1.4', 'Order the stall', 'jo'), condition })
    const { m, opened } = await draw(work, 'bakery', 620)
    expect(m.all('work-row-done-more')).toHaveLength(0)
    m.host.style.width = '300px'
    await expect.poll(() => m.all('work-row-done-more').length).toBe(1)
    await userEvent.click(m.q('work-row-done-more'))
    await expect.poll(() => m.q('work-row-done-more').textContent?.trim()).toBe('Show less')
    await userEvent.click(m.q('work-row-done-more'))
    expect(opened).toEqual([])
    m.host.style.width = '620px'
    await expect.poll(() => m.all('work-row-done-more').length).toBe(0)
  })

  it('keeps a title to one line, with the whole of it on hover', async () => {
    const work = BAKERY()
    const title = 'Order the stall, the awning and the two long tables, and ask about the power'
    work['W1']!.push(made('W1.4', title, 'jo'))
    const { m } = await draw(work, 'bakery', 620)
    const card = (piece: string) => row(m, piece).querySelector<HTMLElement>('.bb-raised-item')!
    expect(card('W1.4').offsetHeight).toBe(card('W1.2').offsetHeight)
    expect(row(m, 'W1.4').querySelector('.said')!.getAttribute('title')).toBe(title)
  })

  it('cuts the state beside the heading before the title', async () => {
    const says = 'waiting on Ada, who holds the weekend menu and waits for the prices herself'
    screenFacts().update({
      railSays: new Map([['bakery', { facets: {}, word: says }]]) as never,
    })
    const { m } = await draw(BAKERY(), 'bakery', 620, 'Bakery website with its opening hours')
    const title = m.host.querySelector<HTMLElement>('h3')!
    const state = m.q('task-tree-says')
    expect(title.scrollWidth).toBeLessThanOrEqual(title.clientWidth)
    expect(state.scrollWidth).toBeGreaterThan(state.clientWidth)
    expect(state.title).toBe(says)
  })

  it('says that there are none yet', async () => {
    const { m } = await draw({}, 'nobody')
    expect(m.q('task-tree-empty').textContent).toContain('No tasks yet')
    // All work can be searched from here too.
    expect(m.q('work-search-open').textContent?.trim()).toBe('Search work')
  })

  it('stays within its width, 40 levels deep in a narrow window', async () => {
    const deep: Record<string, Made[]> = { W1: [made('d0', 'Step 0', 'agent')] }
    for (let i = 0; i < 40; i += 1)
      deep[`d${String(i)}`] = [made(`d${String(i + 1)}`, `Step ${String(i + 1)}`, 'agent')]
    const { m, settle } = await draw(deep, 'bakery', 560)
    for (let i = 0; i < 40; i += 1) {
      arrow(m, `d${String(i)}`).click()
      await settle()
    }
    const tree = m.q('task-tree')
    expect(tree.scrollWidth).toBeLessThanOrEqual(tree.clientWidth)
    const last = row(m, 'd40').querySelector('.bb-raised-item')!.getBoundingClientRect()
    expect(last.width).toBeGreaterThan(150)
  })
})
