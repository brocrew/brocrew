import { afterEach, expect, it, vi } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import { nextTick } from 'vue'
import ConversationPane from '../../src/renderer/src/components/ConversationPane.vue'
import { screenFacts } from '../../src/renderer/src/composables/useWhoCalledWhom'
import { documentSays } from '../../src/renderer/src/lib/person-documents'
import type { PersonDocument } from '../../src/shared/person-documents'
import type { ResourceReading, ResourceReveal } from '../../src/shared/runtime-ipc'
import { mount, paneProps, record, unmountAll, visible } from './harness'
import { aDocument, withDocuments } from './person-documents.fixture'

afterEach(() => {
  unmountAll()
  screenFacts().update({ goTo: null })
  Reflect.deleteProperty(window, 'api')
  localStorage.removeItem('brobot2.filesOrder')
})

const PROGRESS = aDocument({ id: 'doc_progress' })
const PRICES = aDocument({
  id: 'doc_prices',
  title: 'Prices and opening hours',
  name: 'prices.html',
  form: 'page',
  about: 'For Saturday and Sunday',
  conversations: ['sess_2'],
})

const words = (element: Element): string => (element.textContent ?? '').replace(/\s+/g, ' ').trim()

async function pane(
  read: () => Promise<readonly PersonDocument[]>,
  open: (id: string) => Promise<ResourceReading> = async (resourceId) => ({
    ok: true,
    resourceId,
    form: 'markdown',
    name: 'progress.md',
    path: '/fictional/bakery/progress.md',
    text: '# Website progress',
    bytes: 18,
  }),
  reveal: (id: string) => Promise<ResourceReveal> = async () => ({ ok: true }),
  more: Record<string, unknown> = {},
) {
  await page.viewport(1320, 840)
  const { Host } = withDocuments(
    ConversationPane,
    () =>
      paneProps({
        drawerOpen: true,
        drawerTab: 'changes',
        onReadResource: open,
        onRevealResource: reveal,
        ...more,
      }),
    read,
  )
  const m = mount(Host, {}, { width: 1320, height: 840 })
  m.q('main-tab-files').click()
  await nextTick()
  const rows = (within: string) => [
    ...m.q(within).querySelectorAll<HTMLElement>('[data-cy="document-row"]'),
  ]
  return { m, rows, tab: () => rows('documents-list') }
}

it('lists the workspace in the Files tab, and beside it only what this conversation put there', async () => {
  const { m, rows, tab } = await pane(async () => [PROGRESS, PRICES])
  await vi.waitFor(() => expect(tab()).toHaveLength(2))
  expect(words(m.q('documents-heading'))).toBe('From all conversations')
  expect(words(m.q('documents-count'))).toBe('2 files')
  expect(words(tab()[0]!)).toMatch(
    /^MD ?Website progress ?Bakery website · Shown by BroBot at .+ · Updated /,
  )
  expect(words(tab()[1]!)).toMatch(
    /^HTML ?Prices and opening hours ?For Saturday and Sunday ?Weekend menu · Shown by Ada at /,
  )
  expect(words(m.q('card-files').querySelector('.head')!)).toBe('For you')
  expect(rows('card-files').map((row) => row.dataset.document)).toEqual(['doc_progress'])
  // Beside its own conversation a document doesn't name it again.
  expect(words(rows('card-files')[0]!)).toMatch(/^MD ?Website progress ?Shown by BroBot at /)
})

it('leads from a file back to the conversation it was last shown in, by its name on the row', async () => {
  const goTo = vi.fn()
  screenFacts().update({ goTo })
  const read = vi.fn(async (): Promise<ResourceReading> => ({ ok: false, reason: 'gone' }))
  const archived = aDocument({ id: 'doc_old', title: 'Old', conversations: ['sess_archived'] })
  const files = [{ ...PRICES, conversations: ['sess_2', 'sess_1'] }, archived]
  const { m, tab } = await pane(async () => files, read)
  await vi.waitFor(() => expect(tab()).toHaveLength(2))
  const [row, old] = tab()
  expect(words(row!)).toMatch(/For Saturday and Sunday ?Weekend menu · Shown by Ada at /)
  const name = row!.querySelector<HTMLElement>('[data-cy="document-from"]')!
  expect(words(name)).toBe('Weekend menu')
  name.click()
  expect(goTo.mock.calls).toEqual([['sess_2', 'conversation']])
  expect(read).not.toHaveBeenCalled()

  // Elsewhere the row opens the file, with the mouse as with the keyboard, which stops once at each.
  row!.querySelector<HTMLElement>('.file-about')!.click()
  await vi.waitFor(() => expect(read).toHaveBeenCalledTimes(1))
  expect(words(document.activeElement!)).toBe('Prices and opening hours')
  m.q('documents-search').focus()
  await userEvent.keyboard('{Tab}')
  expect(words(document.activeElement!)).toBe('Prices and opening hours')
  await userEvent.keyboard('{Enter}')
  await vi.waitFor(() => expect(read).toHaveBeenCalledTimes(2))
  await userEvent.keyboard('{Tab}')
  expect(document.activeElement).toBe(name)
  await userEvent.keyboard('{Enter}')
  expect(goTo).toHaveBeenCalledTimes(2)
  expect(read).toHaveBeenCalledTimes(2)

  // An archived one has no name on the row, so the row is one press as before.
  expect(old!.querySelectorAll('[data-cy="document-from"]')).toHaveLength(0)
  expect(old!.tagName).toBe('BUTTON')
})

it('says so when there is nothing yet, in the panel as well', async () => {
  const { m } = await pane(async () => [])
  await vi.waitFor(() => expect(visible(m.q('documents-empty'))).toBe(true))
  expect(words(m.q('documents-empty'))).toContain('Ask an agent to make a page for you.')
  expect(m.all('documents-search')).toHaveLength(0)
  expect(words(m.q('card-files-empty'))).toMatch(
    /^No files for you here yet\. ?Ask an agent to make a page for you\.$/,
  )
})

it.each([
  { width: 1320, beside: 22 },
  { width: 640, beside: 0 },
])(
  'keeps $beside px beside the list in a window that leaves it $width px',
  async ({ width, beside }) => {
    const { m, tab } = await pane(async () => [PROGRESS], undefined, undefined, {
      drawerOpen: false,
    })
    await vi.waitFor(() => expect(tab()).toHaveLength(1))
    const files = m.q('conversation-files')
    files.parentElement!.style.width = `${width}px`
    await nextTick()
    const outer = files.getBoundingClientRect()
    expect(outer.width).toBe(width)
    const list = m.q('documents-list')
    const inside = list.querySelector('.documents-head')!.getBoundingClientRect()
    expect(inside.left - outer.left).toBe(beside)
    expect(outer.right - inside.right).toBe(beside)
    expect(files.scrollWidth).toBeLessThanOrEqual(width)
  },
)

it('finds a document by its title, its file or its conversation', async () => {
  const { m, tab } = await pane(async () => [PROGRESS, PRICES])
  await vi.waitFor(() => expect(tab()).toHaveLength(2))
  window.dispatchEvent(new KeyboardEvent('keydown', { key: '/' }))
  const search = m.q('documents-search') as HTMLInputElement
  expect(document.activeElement).toBe(search)
  const type = async (text: string) => {
    search.value = text
    search.dispatchEvent(new Event('input'))
    await nextTick()
  }
  await type('saturday')
  expect(tab().map((row) => row.dataset.document)).toEqual(['doc_prices'])
  expect(words(m.q('documents-count'))).toBe('1 of 2 files')
  await type('bakery progress')
  expect(tab().map((row) => row.dataset.document)).toEqual(['doc_progress'])
  await type('nothing like it')
  expect(visible(m.q('documents-no-match'))).toBe(true)
  expect(words(m.q('documents-no-match'))).toBe(
    'No file matches. Files sent with a question are in its conversation.',
  )
})

it('finds a shared file by either conversation that showed it', async () => {
  screenFacts().update({ goTo: vi.fn() })
  const shared = { ...PRICES, conversations: ['sess_2', 'sess_1'] }
  const { m, tab } = await pane(async () => [shared])
  await vi.waitFor(() => expect(tab()).toHaveLength(1))
  const search = m.q('documents-search') as HTMLInputElement
  for (const name of ['Bakery website', 'Weekend menu']) {
    search.value = name
    search.dispatchEvent(new Event('input'))
    await nextTick()
    expect(tab().map((row) => row.dataset.document)).toEqual(['doc_prices'])
    // The label still names the most recent showing.
    expect(words(tab()[0]!.querySelector('[data-cy="document-from"]')!)).toBe('Weekend menu')
  }
})

it('finds the files that say the words themselves before those of a conversation that does', async () => {
  const listed = [
    aDocument({ id: 'doc_oven', title: 'Oven times', name: 'oven.md' }),
    aDocument({ id: 'doc_costs', title: 'Bakery costs', conversations: ['sess_2'] }),
    aDocument({ id: 'doc_menu', title: 'Menu', name: 'menu.md' }),
    aDocument({
      id: 'doc_plan',
      title: 'Plan',
      about: 'For the bakery',
      conversations: ['sess_2'],
    }),
    aDocument({ id: 'doc_shop', title: 'Shop', name: 'bakery.md', conversations: ['sess_2'] }),
  ]
  const { m, tab } = await pane(async () => listed)
  const order = () => tab().map((row) => row.dataset.document)
  const asListed = listed.map(({ id }) => id)
  await vi.waitFor(() => expect(order()).toEqual(asListed))
  const search = m.q('documents-search') as HTMLInputElement
  const type = async (text: string) => {
    search.value = text
    search.dispatchEvent(new Event('input'))
    await nextTick()
  }
  await type('bakery')
  expect(order()).toEqual(['doc_costs', 'doc_plan', 'doc_shop', 'doc_oven', 'doc_menu'])
  // Each has one of the words from its conversation, so none comes before the others.
  await type('bakery menu')
  expect(order()).toEqual(['doc_costs', 'doc_menu', 'doc_plan', 'doc_shop'])
  await type('')
  expect(order()).toEqual(asListed)
})

it('opens a document by its title, without an id, and says in its row when it is gone', async () => {
  let there: PersonDocument[] = [PROGRESS]
  const opened: string[] = []
  const { m, rows, tab } = await pane(
    async () => there,
    async (resourceId) => {
      opened.push(resourceId)
      return there.length > 0
        ? {
            ok: true,
            resourceId,
            form: 'markdown',
            name: 'progress.md',
            path: '/fictional/bakery/progress.md',
            text: '# Website progress',
            bytes: 18,
          }
        : { ok: false, reason: 'gone' }
    },
  )
  await vi.waitFor(() => expect(tab()).toHaveLength(1))
  tab()[0]!.click()
  await vi.waitFor(() => expect(visible(m.q('canonical-document-viewer'))).toBe(true))
  expect(words(m.q('canonical-document-title'))).toBe('Website progress')
  expect(m.all('canonical-document-id')).toHaveLength(0)
  window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
  await vi.waitFor(() => expect(m.all('canonical-document-viewer')).toHaveLength(0))

  there = []
  tab()[0]!.click()
  await vi.waitFor(() => expect(words(tab()[0]!)).toContain('File not found. Ask the agent.'))
  expect(m.all('canonical-document-viewer')).toHaveLength(0)
  window.dispatchEvent(new Event('focus'))
  await vi.waitFor(() => expect(visible(m.q('documents-empty'))).toBe(true))
  expect(rows('card-files')).toHaveLength(0)
  expect(opened).toEqual(['doc_progress', 'doc_progress'])
})

it('opens a file in the panel beside the conversation, and gives the keyboard back to its row', async () => {
  const many = Array.from({ length: 30 }, (_, at) => aDocument({ id: `doc_${at}` }))
  const { m, rows, tab } = await pane(async () => many)
  await vi.waitFor(() => expect(rows('card-files')).toHaveLength(30))
  const list = m.q('session-files')
  list.scrollTop = 300
  const place = list.scrollTop
  expect(place).toBeGreaterThan(0)
  for (const row of [rows('card-files')[8]!, tab()[1]!]) {
    row.focus({ preventScroll: true })
    row.click()
    await vi.waitFor(() =>
      expect(m.q('panel-preview').querySelector('[data-cy="canonical-document-viewer"]')).not.toBe(
        null,
      ),
    )
    expect(words(m.q('canonical-document-title'))).toBe('Website progress')
    m.q('panel-preview').querySelector<HTMLElement>('[data-cy="close-overlay"]')!.click()
    await vi.waitFor(() => expect(document.activeElement).toBe(row))
    expect(m.q('session-files').scrollTop).toBe(place)
  }
})

it.each([
  { by: 'the panel button', drawerOpen: false },
  // The conversation has a running turn, which Escape stops when nothing is open or being read.
  { by: 'Escape', drawerOpen: true },
])(
  'leaves nothing waiting after a file could not be opened, and a late failure leaves the next one alone: $by',
  async ({ by, drawerOpen }) => {
    const answers: ((reading: ResourceReading) => void)[] = []
    const acted = vi.fn()
    const escape = by === 'Escape'
    const { m, tab } = await pane(
      async () => [PROGRESS, { ...PROGRESS, id: 'doc_second', server: 'Studio' }],
      () => new Promise((done) => answers.push(done)),
      undefined,
      { drawerOpen, [escape ? 'onInterrupt' : 'onToggleDrawer']: acted },
    )
    await vi.waitFor(() => expect(tab()).toHaveLength(2))
    const act = () =>
      escape
        ? window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', cancelable: true }))
        : m.q('toggle-session-panel').click()

    tab()[0]!.click()
    await vi.waitFor(() => expect(answers).toHaveLength(1))
    answers[0]!({ ok: false, reason: 'unreadable' })
    await vi.waitFor(() => expect(words(tab()[0]!)).toContain("Couldn't open this file."))
    act()
    expect(acted).toHaveBeenCalledTimes(1)

    tab()[0]!.click()
    tab()[1]!.focus()
    tab()[1]!.click()
    await vi.waitFor(() => expect(answers).toHaveLength(3))
    answers[1]!({ ok: false, reason: 'unreadable' })
    await nextTick()
    await nextTick()
    expect(document.activeElement).toBe(tab()[1])
    // The second is still being read, so this takes it back and does nothing else.
    act()
    expect(acted).toHaveBeenCalledTimes(1)
    await vi.waitFor(() => expect(m.all('document-opening')).toHaveLength(0))
    if (escape) expect(document.activeElement).toBe(tab()[1])
    answers[2]!({
      ok: true,
      resourceId: 'doc_second',
      form: 'markdown',
      name: 'progress.md',
      path: '/fictional/bakery/progress.md',
      text: '# Website progress',
      bytes: 18,
    })
    await new Promise((done) => setTimeout(done, 50))
    expect(m.all('canonical-document-viewer')).toHaveLength(0)
  },
)

it('keeps the open file while the next one is read, and where that one could not be', async () => {
  const later = { ...PROGRESS, id: 'doc_later', title: 'Later' }
  let answer!: (reading: ResourceReading) => void
  const { m, tab } = await pane(
    async () => [PROGRESS, later],
    async (resourceId) =>
      resourceId === 'doc_later'
        ? new Promise((done) => (answer = done))
        : {
            ok: true,
            resourceId,
            form: 'markdown',
            name: 'progress.md',
            path: '/fictional/bakery/progress.md',
            text: '# Website progress',
            bytes: 18,
          },
  )
  await vi.waitFor(() => expect(tab()).toHaveLength(2))
  tab()[0]!.click()
  await vi.waitFor(() => expect(m.all('canonical-document-viewer')).toHaveLength(1))
  tab()[1]!.click()
  await vi.waitFor(() => expect(answer).toBeTypeOf('function'))
  expect(words(m.q('canonical-document-title'))).toBe('Website progress')
  answer({ ok: false, reason: 'unreadable' })
  await vi.waitFor(() => expect(words(tab()[1]!)).toContain("Couldn't open this file."))
  expect(words(m.q('canonical-document-title'))).toBe('Website progress')
})

it('opens a file in the place of a generated picture', async () => {
  const drawn = record([{ type: 'image', imageId: 'image_1', path: '/fictional/sign.png' }])
  const { m, tab } = await pane(async () => [PROGRESS], undefined, undefined, { record: drawn })
  await vi.waitFor(() => expect(tab()).toHaveLength(1))
  m.q('panel-assets').querySelector<HTMLElement>('.head > button')?.click()
  await vi.waitFor(() => expect(visible(m.q('panel-asset'))).toBe(true))
  m.q('panel-asset').click()
  await vi.waitFor(() => expect(m.all('panel-preview')).toHaveLength(1))
  expect(m.all('canonical-document-viewer')).toHaveLength(0)
  const row = tab()[0]!
  row.focus({ preventScroll: true })
  row.click()
  await vi.waitFor(() => expect(m.all('canonical-document-viewer')).toHaveLength(1))
  expect(m.q('panel-preview').querySelectorAll('.viewer-frame')).toHaveLength(1)
  m.q('panel-preview').querySelector<HTMLElement>('[data-cy="close-overlay"]')!.click()
  await vi.waitFor(() => expect(m.all('panel-preview')).toHaveLength(0))
  expect(document.activeElement).toBe(row)
})

it('draws a saved page in the panel, over its whole height, with the browser one press away', async () => {
  const openDocument = vi.fn(async () => ({ ok: true as const }))
  window.api = { ...window.api, runtime: { ...window.api?.runtime, openDocument } } as never
  const { m, tab } = await pane(
    async () => [PRICES],
    async (resourceId) => ({
      ok: true,
      resourceId,
      form: 'page',
      name: 'prices.html',
      path: '/fictional/bakery/prices.html',
      text: '<h1>Prices</h1>',
      bytes: 15,
    }),
  )
  await vi.waitFor(() => expect(tab()).toHaveLength(1))
  tab()[0]!.click()
  await vi.waitFor(() => expect(m.all('saved-page')).toHaveLength(1))
  expect(m.q('panel-preview').contains(m.q('saved-page'))).toBe(true)
  const stage = m.q('saved-page').closest('.stage')!.getBoundingClientRect()
  const drawn = m.q('saved-page').getBoundingClientRect()
  expect(stage.height).toBeGreaterThan(300)
  expect(Math.abs(drawn.height - stage.height)).toBeLessThanOrEqual(2)
  expect(m.q('canonical-document-browser').getAttribute('aria-label')).toBe('Open in browser')
  m.q('canonical-document-browser').click()
  await vi.waitFor(() => expect(openDocument).toHaveBeenCalledWith({ id: 'doc_prices' }))
})

it('shows a file without a preview in its folder, and says why it could not', async () => {
  const asked: string[] = []
  const zip = aDocument({ id: 'doc_zip', title: 'Photos', form: 'file', opens: 'folder' })
  const { m, tab } = await pane(
    async () => [PROGRESS, zip],
    undefined,
    async (id) => {
      asked.push(id)
      return { ok: false, reason: 'gone' }
    },
  )
  await vi.waitFor(() => expect(tab()).toHaveLength(2))
  tab()[1]!.click()
  await vi.waitFor(() => expect(words(tab()[1]!)).toContain('File not found. Ask the agent.'))
  expect(words(tab()[0]!)).not.toContain('File not found')
  expect(asked).toEqual(['doc_zip'])
  expect(m.all('canonical-document-viewer')).toHaveLength(0)
})

it('names the server of a file, and only its place where nothing can open it', async () => {
  const there = { server: 'Studio', updatedAt: null, path: '/srv/bakery/photos.zip' }
  const { tab } = await pane(
    async () => [
      { ...PROGRESS, ...there },
      { ...PRICES, ...there, opens: 'nowhere' as const },
    ],
    async () => ({ ok: false, reason: 'server-unavailable', why: 'Connection refused' }),
  )
  await vi.waitFor(() => expect(tab()).toHaveLength(2))
  expect(words(tab()[0]!)).toMatch(/· On Studio$/)
  expect(words(tab()[1]!)).toMatch(/· On Studio: \/srv\/bakery\/photos\.zip$/)
  expect(tab().map((row) => row.tagName)).toEqual(['BUTTON', 'DIV'])
  tab()[0]!.click()
  await vi.waitFor(() => expect(words(tab()[0]!)).toContain('Server unavailable. Select to retry.'))
})

it('shows a file on a server without a way to its folder, and one here with it', async () => {
  const { m, tab } = await pane(
    async () => [PROGRESS, { ...PROGRESS, id: 'doc_there', server: 'Studio', updatedAt: null }],
    async (resourceId) => ({
      ok: true,
      resourceId,
      form: 'markdown',
      name: 'progress.md',
      path: '/fictional/bakery/progress.md',
      text: '# Website progress',
      bytes: 18,
      ...(resourceId === 'doc_there' ? { server: 'Studio' } : {}),
    }),
  )
  await vi.waitFor(() => expect(tab()).toHaveLength(2))
  tab()[0]!.click()
  await vi.waitFor(() => expect(visible(m.q('canonical-document-finder'))).toBe(true))
  window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
  await vi.waitFor(() => expect(m.all('canonical-document-viewer')).toHaveLength(0))
  tab()[1]!.click()
  await vi.waitFor(() => expect(visible(m.q('canonical-document-viewer'))).toBe(true))
  expect(m.all('canonical-document-finder')).toHaveLength(0)
})

it('says a file on a server is being opened, until it is or could not be', async () => {
  let answer!: (reading: ResourceReading) => void
  const there = { ...PROGRESS, server: 'Studio', updatedAt: null }
  const { m, tab } = await pane(
    async () => [there, { ...PROGRESS, id: 'doc_here' }],
    () => new Promise((done) => (answer = done)),
  )
  await vi.waitFor(() => expect(tab()).toHaveLength(2))
  tab()[0]!.click()
  await vi.waitFor(() => expect(words(tab()[0]!)).toContain('Opening…'))
  answer({ ok: false, reason: 'server-unavailable', why: 'Timed out' })
  await vi.waitFor(() => expect(words(tab()[0]!)).toContain('Server unavailable.'))
  expect(m.all('document-opening')).toHaveLength(0)
  expect(m.all('canonical-document-viewer')).toHaveLength(0)

  // Another press takes the word with it, and a file of this computer needs none.
  tab()[0]!.click()
  await vi.waitFor(() => expect(m.all('document-opening').length).toBeGreaterThan(0))
  tab()[1]!.click()
  await vi.waitFor(() => expect(m.all('document-opening')).toHaveLength(0))
})

it('says a failed reading and reads again on Retry', async () => {
  let fails = true
  const { m, tab } = await pane(async () => {
    if (fails) throw new Error('made up')
    return [PROGRESS]
  })
  await vi.waitFor(() => expect(visible(m.q('documents-failed'))).toBe(true))
  expect(m.all('documents-empty')).toHaveLength(0)
  fails = false
  m.q('documents-retry').click()
  await vi.waitFor(() => expect(tab()).toHaveLength(1))
  expect(m.all('documents-failed')).toHaveLength(0)
})

it('leaves out the conversation of a file whose conversation is not listed', async () => {
  const { tab } = await pane(async () => [
    aDocument({ id: 'doc_old', conversations: ['sess_archived'] }),
  ])
  await vi.waitFor(() => expect(tab()).toHaveLength(1))
  expect(words(tab()[0]!)).toMatch(/^MD ?Website progress ?Shown at /)
})

it('says the day where it was not today', () => {
  const now = new Date(2026, 11, 27, 9).getTime()
  const old = new Date(2026, 11, 20, 15, 28).getTime()
  const yesterday = now - 24 * 3_600_000
  expect(documentSays({ ...PROGRESS, shownAt: old, updatedAt: yesterday }, 'BroBot', now)).toMatch(
    /^Shown by BroBot on [^ ]*20[^ ]* · Updated\u00a0yesterday\u00a0at\u00a0/,
  )
  const lastYear = new Date(2025, 11, 20).getTime()
  expect(documentSays({ ...PROGRESS, shownAt: lastYear, updatedAt: null }, null, now)).toContain(
    '2025',
  )
  expect(documentSays({ ...PROGRESS, shownAt: old, updatedAt: null }, null, now)).not.toContain(
    '2026',
  )
  // Saved, then shown: that is no update. The next change is.
  const just = { ...PROGRESS, shownAt: now }
  expect(documentSays({ ...just, updatedAt: now }, null, now)).not.toContain('Updated')
  expect(documentSays({ ...just, updatedAt: now - 5_000 }, null, now)).not.toContain('Updated')
  expect(documentSays({ ...just, updatedAt: now + 5_000 }, null, now)).toContain('· Updated')
  expect(documentSays({ ...PROGRESS, shownAt: now, updatedAt: null }, null, now)).toMatch(
    /^Shown at [^·]*$/,
  )
})

it('sorts both lists the way the person chose, and still does the next time', async () => {
  const files = [
    aDocument({ id: 'doc_week', title: 'week 10', name: 'week-10.md' }),
    aDocument({ id: 'doc_site', title: 'Website', name: 'site.html', form: 'page' }),
    aDocument({ id: 'doc_early', title: 'Week 9', name: 'week-9.md' }),
  ]
  const ids = (rows: HTMLElement[]) => rows.map((row) => row.dataset.document)
  const read = async () => files
  const first = await pane(read)
  await vi.waitFor(() => expect(first.tab()).toHaveLength(3))
  expect(ids(first.tab())).toEqual(['doc_week', 'doc_site', 'doc_early'])
  const [list, beside] = ['documents-list', 'card-files'].map((within) =>
    first.m.q(within).querySelector<HTMLSelectElement>('[data-cy="files-order"]')!,
  )
  await userEvent.selectOptions(beside!, 'Name')
  expect(list!.value).toBe('name')
  for (const within of ['documents-list', 'card-files'])
    expect(ids(first.rows(within))).toEqual(['doc_site', 'doc_early', 'doc_week'])

  // Of one kind the last changed stays first.
  await userEvent.selectOptions(list!, 'Kind')
  expect(ids(first.tab())).toEqual(['doc_site', 'doc_week', 'doc_early'])
  unmountAll()
  const again = await pane(read)
  await vi.waitFor(() => expect(again.tab()).toHaveLength(3))
  expect(ids(again.tab())).toEqual(['doc_site', 'doc_week', 'doc_early'])
})

it('offers no order where the panel shows one file', async () => {
  const { m } = await pane(async () => [PROGRESS, PRICES])
  await vi.waitFor(() => expect(m.all('card-files')).toHaveLength(1))
  await vi.waitFor(() => expect(m.q('card-files').textContent).toContain('Website progress'))
  expect(m.q('card-files').querySelector('[data-cy="files-order"]')).toBeNull()
})
