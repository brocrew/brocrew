import { afterEach, expect, it, vi } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import { nextTick, shallowRef } from 'vue'
import ConversationPane from '../../src/renderer/src/components/ConversationPane.vue'
import DocumentsList from '../../src/renderer/src/components/DocumentsList.vue'
import type { ListedConversation } from '../../src/renderer/src/lib/conversation-list'
import type { TranscriptEvent } from '../../src/shared/conversation-events'
import type { PersonDocument } from '../../src/shared/person-documents'
import { CODEX_META, liveCodexRecord } from './conversation-records'
import { mount, paneProps, windowCleanup } from './harness'
import { aDocument, aListed, withDocuments } from './person-documents.fixture'

/** The heading of the files list is a menu that keeps the list to one conversation's files. */

afterEach(windowCleanup())

const MENU = aDocument({
  id: 'doc_menu',
  title: 'Menu',
  name: 'menu.md',
  conversations: ['sess_2', 'sess_1'],
})
const PROGRESS = aDocument({ id: 'doc_progress', conversations: ['sess_1'] })
const ORDER = aDocument({ id: 'doc_order', title: 'Order form', conversations: ['sess_3'] })
const OLD = aDocument({ id: 'doc_old', title: 'Old plan', conversations: ['sess_archived'] })

const SITE = aListed('sess_1', 'W1', 'Bakery website')
const WEEKEND = aListed('sess_2', 'W1.2', 'Weekend menu')
const FORM = aListed('sess_3', 'W1.3', 'Contact form')
const EMPTY = aListed('sess_4', 'W2', 'No files here')

const words = (element: Element): string => (element.textContent ?? '').replace(/\s+/g, ' ').trim()

async function list(
  files: PersonDocument[] = [MENU, PROGRESS, ORDER, OLD],
  conversations: ListedConversation[] = [FORM, EMPTY, SITE, WEEKEND],
) {
  await page.viewport(1000, 700)
  let there = files
  const listed = shallowRef(conversations)
  const surface = withDocuments(
    DocumentsList,
    () => ({ active: true }),
    async () => there,
    () => listed.value,
  )
  const m = mount(surface.Host, {}, { width: 1000, height: 700 })
  await expect.poll(() => m.all('document-row').length).toBe(files.length)
  return {
    m,
    listed,
    files: () => m.all('document-row').map((row) => row.dataset.document),
    heading: () => words(m.q('documents-heading')),
    count: () => words(m.q('documents-count')),
    offered: () => m.all('documents-from-one').map(words),
    open: async () => {
      m.q('documents-heading').click()
      await expect.poll(() => m.all('documents-from-all').length).toBe(1)
    },
    /** Presses a conversation offered, and waits until the menu is gone. */
    choose: async (at: number) => {
      m.all('documents-from-one')[at]!.click()
      await expect.poll(() => m.all('documents-from-all').length).toBe(0)
    },
    now: async (next: PersonDocument[]) => {
      there = next
      await surface.documents().refresh()
      await nextTick()
    },
  }
}

it('offers the listed conversations that have files, and lists only the files of the one chosen', async () => {
  const { m, files, heading, count, offered, open, choose } = await list()
  expect(heading()).toBe('From all conversations')
  expect(count()).toBe('4 files')
  await open()
  // In the order the window lists them; one without files and an archived one are not offered.
  expect(offered()).toEqual(['W1.3 · Contact form', 'W1 · Bakery website', 'W1.2 · Weekend menu'])
  expect(m.q('documents-from-all').ariaPressed).toBe('true')
  expect(document.activeElement).toBe(m.q('documents-from-all'))
  expect(m.all('documents-from-search')).toHaveLength(0)

  await choose(1)
  await expect.poll(heading).toBe('From W1 · Bakery website')
  // A file shown again elsewhere stays with both conversations.
  expect(files()).toEqual(['doc_menu', 'doc_progress'])
  expect(count()).toBe('2 files')
  expect(document.activeElement).toBe(m.q('documents-heading'))

  await open()
  expect(m.all('documents-from-one').map((one) => one.ariaPressed)).toEqual([
    'false',
    'true',
    'false',
  ])
  m.q('documents-from-all').click()
  await expect.poll(files).toHaveLength(4)
  expect(heading()).toBe('From all conversations')
})

it('searches the files of the one chosen, and keeps it where nothing matches', async () => {
  const { m, files, heading, count, open, choose } = await list()
  await open()
  await choose(1)
  await userEvent.fill(m.q('documents-search'), 'progress')
  await expect.poll(files).toEqual(['doc_progress'])
  expect(count()).toBe('1 of 2 files')
  await userEvent.fill(m.q('documents-search'), 'order')
  await expect.poll(() => m.all('documents-no-match').length).toBe(1)
  expect(heading()).toBe('From W1 · Bakery website')
})

it('stays with the chosen conversation while its files are away, and goes back to all once it is listed no more', async () => {
  const { m, files, heading, listed, open, choose, now } = await list()
  await open()
  await choose(0)
  await expect.poll(heading).toBe('From W1.3 · Contact form')
  // Also where they are all the files there are.
  for (const left of [[MENU, PROGRESS, OLD], []]) {
    await now(left)
    await expect.poll(() => m.all('documents-no-match').length).toBe(1)
    expect(heading()).toBe('From W1.3 · Contact form')
  }
  await now([MENU, PROGRESS, ORDER, OLD])
  await expect.poll(files).toEqual(['doc_order'])
  await now([MENU, PROGRESS, OLD])

  await open()
  await choose(0)
  await expect.poll(heading).toBe('From W1 · Bakery website')
  listed.value = [FORM, EMPTY, WEEKEND]
  await expect.poll(heading).toBe('From all conversations')
  expect(files()).toHaveLength(3)
})

it('searches the conversations once there are more than fit, all by keyboard', async () => {
  const many = Array.from({ length: 40 }, (_, at) => aListed(`many_${at}`, `W${at}`, `Shop ${at}`))
  const shown = many.map((one, at) =>
    aDocument({ id: `doc_${at}`, conversations: [one.sessionId] }),
  )
  const { m, files, heading, offered } = await list(shown, many)
  m.q('documents-heading').focus()
  await userEvent.keyboard('{Enter}')
  await expect.poll(() => document.activeElement).toBe(m.q('documents-from-search'))
  expect(offered()).toHaveLength(40)
  const menu = m.q('documents-from').getBoundingClientRect()
  expect(menu.height).toBeLessThanOrEqual(420)
  expect(menu.bottom).toBeLessThanOrEqual(700)

  await userEvent.keyboard('shop 3')
  // 3, 13, 23 and 30 to 39.
  await expect.poll(offered).toHaveLength(13)
  await userEvent.keyboard('{ArrowDown}{ArrowDown}')
  expect(document.activeElement).toBe(m.all('documents-from-one')[0])
  await userEvent.keyboard('{ArrowDown}{ArrowUp}{ArrowUp}{ArrowUp}')
  expect(document.activeElement).toBe(m.q('documents-from-search'))
  await userEvent.keyboard('7{Enter}')
  await expect.poll(heading).toBe('From W37 · Shop 37')
  expect(files()).toEqual(['doc_37'])
  await expect.poll(() => m.all('documents-from-all').length).toBe(0)

  await userEvent.keyboard('{Enter}')
  await expect.poll(() => m.all('documents-from-search').length).toBe(1)
  await userEvent.keyboard('nothing like it')
  await expect.poll(offered).toHaveLength(0)
  expect(m.all('documents-from-all')).toHaveLength(1)
  expect(words(m.q('documents-from'))).toContain('No conversation matches.')
  await userEvent.keyboard('{Enter}')
  expect(heading()).toBe('From W37 · Shop 37')
})

it('Escape closes only the menu, and the agent in the conversation keeps working', async () => {
  await page.viewport(1320, 840)
  const stop = vi.fn()
  const atWork = liveCodexRecord([
    { type: 'session', state: 'started', ref: CODEX_META.ref },
    { type: 'user_turn', text: 'Make the menu.' },
    { type: 'status', state: 'working' },
  ] as TranscriptEvent[])
  const { Host } = withDocuments(
    ConversationPane,
    () => paneProps({ record: atWork, onInterrupt: stop }),
    async () => [MENU, PROGRESS],
  )
  const m = mount(Host, {}, { width: 1320, height: 840 })
  m.q('main-tab-files').click()
  await expect.poll(() => m.all('documents-heading').length).toBe(1)
  m.q('documents-heading').click()
  await expect.poll(() => m.all('documents-from-all').length).toBe(1)
  await userEvent.keyboard('{Escape}')
  await expect.poll(() => m.all('documents-from-all').length).toBe(0)
  expect(document.activeElement).toBe(m.q('documents-heading'))
  expect(stop).not.toHaveBeenCalled()
  // A press on the menu's edge takes the keyboard off its rows, and Escape is still the menu's.
  m.q('documents-heading').click()
  await expect.poll(() => m.all('documents-from-all').length).toBe(1)
  await userEvent.click(m.q('documents-from'), { position: { x: 3, y: 3 } })
  expect(document.activeElement).not.toBe(m.q('documents-from-all'))
  await userEvent.keyboard('{Escape}')
  await expect.poll(() => m.all('documents-from-all').length).toBe(0)
  expect(stop).not.toHaveBeenCalled()
  // With the menu closed, Escape is the conversation's again.
  await userEvent.keyboard('{Escape}')
  expect(stop).toHaveBeenCalledTimes(1)
})
