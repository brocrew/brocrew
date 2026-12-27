import { afterEach, expect, it, vi } from 'vitest'
import { page } from 'vitest/browser'
import { nextTick } from 'vue'
import ConversationPane from '../../src/renderer/src/components/ConversationPane.vue'
import { documentSays } from '../../src/renderer/src/lib/person-documents'
import type { PersonDocument } from '../../src/shared/person-documents'
import type { ResourceReading } from '../../src/shared/runtime-ipc'
import { mount, paneProps, unmountAll, visible } from './harness'
import { aDocument, withDocuments } from './person-documents.fixture'

afterEach(unmountAll)

const PROGRESS = aDocument({ id: 'doc_progress' })
const PRICES = aDocument({
  id: 'doc_prices',
  title: 'Prices and opening hours',
  name: 'prices.html',
  form: 'page',
  opens: 'browser',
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
  opening: Parameters<typeof withDocuments>[3] = {},
) {
  await page.viewport(1320, 840)
  const { Host } = withDocuments(
    ConversationPane,
    () =>
      paneProps({
        drawerOpen: true,
        drawerTab: 'open',
        onReadResource: open,
        onRevealResource: async () => ({ ok: true }),
      }),
    read,
    opening,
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
    /^PAGE ?Prices and opening hours ?For Saturday and Sunday ?Weekend menu · Shown by Ada at /,
  )
  expect(words(m.q('card-files').querySelector('.head')!)).toMatch(/^Files here ?\(1\)/)
  expect(rows('card-files').map((row) => row.dataset.document)).toEqual(['doc_progress'])
  // Beside its own conversation a document doesn't name it again.
  expect(words(rows('card-files')[0]!)).toMatch(/^MD ?Website progress ?Shown by BroBot at /)
})

it('says so when there is nothing yet, and draws no empty box in the panel', async () => {
  const { m } = await pane(async () => [])
  await vi.waitFor(() => expect(visible(m.q('documents-empty'))).toBe(true))
  expect(words(m.q('documents-empty'))).toContain('Ask an agent to make a page for you.')
  expect(m.all('documents-search')).toHaveLength(0)
  expect(m.all('card-files')).toHaveLength(0)
})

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

it('opens a document by its title, without an id, and takes a deleted one off both lists', async () => {
  let there: PersonDocument[] = [PROGRESS]
  const opened: string[] = []
  const { m, tab } = await pane(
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
  await vi.waitFor(() =>
    expect(words(m.q('canonical-document-refusal'))).toBe('File not found. Ask the agent.'),
  )
  await vi.waitFor(() => expect(visible(m.q('documents-empty'))).toBe(true))
  expect(m.all('card-files')).toHaveLength(0)
  expect(opened).toEqual(['doc_progress', 'doc_progress'])
})

it('opens a page in the browser and any other file in its folder, and says why it could not', async () => {
  const asked: string[] = []
  const zip = aDocument({ id: 'doc_zip', title: 'Photos', form: 'file', opens: 'folder' })
  const { m, tab } = await pane(async () => [PRICES, zip], undefined, {
    openDocument: async ({ id }) => {
      asked.push(`browser ${id}`)
      return { ok: true }
    },
    revealResource: async ({ resourceId }) => {
      asked.push(`folder ${resourceId}`)
      return { ok: false, reason: 'gone' }
    },
  })
  await vi.waitFor(() => expect(tab()).toHaveLength(2))
  tab()[0]!.click()
  tab()[1]!.click()
  await vi.waitFor(() => expect(words(tab()[1]!)).toContain('File not found. Ask the agent.'))
  expect(words(tab()[0]!)).not.toContain('File not found')
  expect(asked).toEqual(['browser doc_prices', 'folder doc_zip'])
  expect(m.all('canonical-document-viewer')).toHaveLength(0)
})

it('names the server of a file, and only its place where nothing can open it', async () => {
  const there = { server: 'Studio', updatedAt: null, path: '/srv/bakery/photos.zip' }
  const { m, tab } = await pane(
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
  await vi.waitFor(() =>
    expect(words(m.q('canonical-document-refusal'))).toBe('Server unavailable. Try again.'),
  )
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
  await vi.waitFor(() => expect(visible(m.q('canonical-document-refusal'))).toBe(true))
  expect(m.all('document-opening')).toHaveLength(0)
  window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
  await vi.waitFor(() => expect(m.all('canonical-document-viewer')).toHaveLength(0))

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
