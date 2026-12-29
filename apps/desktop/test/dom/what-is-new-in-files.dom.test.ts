import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { h, nextTick, ref } from 'vue'
import ConversationPane from '../../src/renderer/src/components/ConversationPane.vue'
import FilesPage from '../../src/renderer/src/components/FilesPage.vue'
import { readLocalTimeFrom, type LocalZone } from '../../src/shared/local-time'
import type { PersonDocument } from '../../src/shared/person-documents'
import type { ResourceReading } from '../../src/shared/runtime-ipc'
import { mount, paneProps, record, unmountAll } from './harness'
import { aDocument, withDocuments } from './person-documents.fixture'

const key = 'brocrew:files-attention:/fictional'
const day = 86_400_000
const initial = Date.UTC(2026, 4, 10, 12)
const utc: LocalZone = { before: 0, changes: [], rule: null }
const local = ref<LocalZone>(utc)

beforeEach(() => {
  localStorage.removeItem(key)
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(initial)
  local.value = utc
  readLocalTimeFrom(() => local.value)
})
afterEach(() => {
  unmountAll()
  readLocalTimeFrom(() => null)
  vi.useRealTimers()
  localStorage.removeItem(key)
})

const older = aDocument({ id: 'doc_old', title: 'Counter sign', firstShownAt: initial - day })
const fresh = aDocument({ id: 'doc_new', title: 'Bakery notes', firstShownAt: initial + 60 })
const updated = aDocument({
  id: 'doc_updated',
  title: 'Weekend menu',
  firstShownAt: initial - day,
  changedShownAt: initial + 70,
  conversations: ['sess_2'],
})

function windowWithFiles(
  files: () => readonly PersonDocument[],
  read = vi.fn<(id: string) => Promise<ResourceReading>>(async (resourceId) => ({
    ok: true,
    resourceId,
    name: 'progress.md',
    path: '/fictional/progress.md',
    text: '# Progress',
    form: 'markdown',
    bytes: 10,
  })),
) {
  const { Host, documents } = withDocuments(
    ConversationPane,
    () =>
      paneProps({
        onReadResource: read,
        record: record([
          { type: 'user_turn', text: 'Show me the bakery notes.' },
          {
            type: 'document_shown',
            document: fresh.id,
            path: fresh.path,
            title: fresh.title,
            name: fresh.name,
            form: fresh.form,
            opens: fresh.opens,
            server: null,
            isNew: true,
          },
          { type: 'assistant_message', text: 'Here are the bakery notes.' },
        ]),
      }),
    async () => files(),
  )
  const m = mount(Host, {}, { width: 1260, height: 840 })
  function enter() {
    m.q('main-tab-files').click()
    window.dispatchEvent(new Event('focus'))
  }
  const rows = () => [
    ...m.q('documents-list').querySelectorAll<HTMLElement>('[data-cy="document-row"]'),
  ]
  const marks = () =>
    rows().map((row) => [
      row.dataset.document,
      row.querySelector('[data-cy="document-mark"]')?.textContent?.trim() ?? null,
    ])
  return { m, documents, enter, marks, read, rows }
}

it('marks only qualifying shows after the first day and keeps them across a reload and filter', async () => {
  let listed = [older, fresh, updated]
  let w = windowWithFiles(() => listed)
  w.enter()
  await expect.poll(w.marks).toEqual([
    ['doc_old', null],
    ['doc_new', null],
    ['doc_updated', null],
  ])
  window.dispatchEvent(new Event('blur'))
  vi.setSystemTime(initial + 7 * day)
  window.dispatchEvent(new Event('focus'))
  await expect.poll(w.marks).toEqual([
    ['doc_new', 'New'],
    ['doc_updated', 'Updated'],
    ['doc_old', null],
  ])

  w.m.q('documents-heading').click()
  const bakery = () =>
    w.m.all('documents-from-one').find((one) => one.dataset.conversation === 'sess_1')
  await expect.poll(bakery).toBeDefined()
  bakery()!.click()
  await expect.poll(w.marks).toEqual([
    ['doc_new', 'New'],
    ['doc_old', null],
  ])
  w.m.q('documents-heading').click()
  await expect.poll(() => w.m.all('documents-from-all').length).toBe(1)
  w.m.q('documents-from-all').click()

  listed = [older, { ...fresh, changedShownAt: Date.now() }, updated]
  await w.documents().refresh()
  await expect.poll(w.marks).toEqual([
    ['doc_new', 'New'],
    ['doc_updated', 'Updated'],
    ['doc_old', null],
  ])

  w.m.q('main-tab-conversation').click()
  w.m.q('shown-file-open').click()
  await expect.poll(() => w.read.mock.calls).toEqual([['doc_new']])
  expect(w.m.q('shown-file-mark').textContent?.trim()).toBe('New')
  w.enter()
  await expect.poll(w.marks).toEqual([
    ['doc_updated', 'Updated'],
    ['doc_old', null],
    ['doc_new', null],
  ])
  unmountAll()

  w = windowWithFiles(() => listed)
  w.enter()
  await expect.poll(w.marks).toEqual([
    ['doc_updated', 'Updated'],
    ['doc_old', null],
    ['doc_new', null],
  ])
  w.read.mockResolvedValueOnce({ ok: false, reason: 'unreadable' })
  w.rows()[0]!.click()
  await expect.poll(() => w.rows()[0]!.textContent).toContain("Couldn't open this file.")
  expect(w.marks()[0]).toEqual(['doc_updated', 'Updated'])
  w.rows()[0]!.click()
  await expect.poll(w.marks).toEqual([
    ['doc_old', null],
    ['doc_new', null],
    ['doc_updated', null],
  ])
})

it('uses the local day after a zone change and marks only what arrived after the previous visit', async () => {
  vi.setSystemTime(Date.UTC(2026, 4, 10, 22))
  const w = windowWithFiles(() => [older, { ...fresh, firstShownAt: Date.UTC(2026, 4, 10, 22, 1) }])
  w.enter()
  await expect.poll(w.marks).toEqual([
    ['doc_old', null],
    ['doc_new', null],
  ])
  window.dispatchEvent(new Event('blur'))
  vi.setSystemTime(Date.UTC(2026, 4, 10, 22, 2))
  local.value = { before: 3 * 3_600_000, changes: [], rule: null }
  window.dispatchEvent(new Event('focus'))
  await expect.poll(w.marks).toEqual([
    ['doc_new', 'New'],
    ['doc_old', null],
  ])
  vi.setSystemTime(Date.UTC(2026, 4, 11, 21, 1))
  window.dispatchEvent(new Event('focus'))
  await expect.poll(w.marks).toEqual([
    ['doc_old', null],
    ['doc_new', null],
  ])
})

it('does not count the clock ticking on an open, unattended Files list as another visit', async () => {
  vi.useRealTimers()
  vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'] })
  vi.setSystemTime(initial)
  const w = windowWithFiles(() => [older, fresh])
  w.enter()
  await expect.poll(w.marks).toEqual([
    ['doc_old', null],
    ['doc_new', null],
  ])
  vi.setSystemTime(initial + 600_000)
  await vi.advanceTimersByTimeAsync(15_000)
  vi.setSystemTime(initial + day)
  await vi.advanceTimersByTimeAsync(15_000)
  await expect.poll(w.marks).toEqual([
    ['doc_new', 'New'],
    ['doc_old', null],
  ])
})

const NOTES: ResourceReading = {
  ok: true,
  resourceId: fresh.id,
  name: 'notes.md',
  path: '/fictional/notes.md',
  text: '# Bakery notes',
  form: 'markdown',
  bytes: 14,
}

/** The doors of the Files page, whose reads are answered as the test says. */
function slowDoors() {
  const answers: ((reading: ResourceReading) => void)[] = []
  const store = {
    readResource: () => new Promise<ResourceReading>((done) => answers.push(done)),
    drawResource: vi.fn(),
    revealResource: vi.fn(async () => ({ ok: true }) as const),
  }
  return { answers, store }
}

it.each([
  { person: 'stayed on the Files page', leaves: false, seen: 1 },
  { person: 'left it before', leaves: true, seen: 0 },
])('takes the mark of a file read late only where the person $person', async ({ leaves, seen }) => {
  const { answers, store } = slowDoors()
  const shown = ref(true)
  const { Host, documents } = withDocuments(
    () => (shown.value ? h(FilesPage, { store }) : null),
    () => ({}),
    async () => [fresh],
  )
  const m = mount(Host, {}, { width: 1000, height: 700 })
  const opened = vi.spyOn(documents().attention, 'opened')
  await expect.poll(() => m.all('document-row').length).toBe(1)
  m.q('document-row').click()
  await expect.poll(() => answers.length).toBe(1)
  shown.value = !leaves
  await nextTick()
  answers[0]!(NOTES)
  await new Promise((later) => setTimeout(later, 50))
  expect(opened).toHaveBeenCalledTimes(seen)
})

it('keeps the mark of a file nothing of which can be shown', async () => {
  let text: string | null = null
  const w = windowWithFiles(
    () => [fresh],
    vi.fn(async (resourceId) => ({
      ok: true,
      resourceId,
      name: 'notes.md',
      path: '/fictional/notes.md',
      text,
      form: 'markdown',
      bytes: 1_048_577,
    })),
  )
  const opened = vi.spyOn(w.documents().attention, 'opened')
  w.enter()
  await expect.poll(() => w.rows().length).toBe(1)
  w.rows()[0]!.click()
  await expect.poll(() => w.m.all('canonical-document-not-drawn').length).toBe(1)
  expect(opened).not.toHaveBeenCalled()
  text = ''
  w.rows()[0]!.click()
  await expect.poll(() => opened.mock.calls.map(([id]) => id)).toEqual([fresh.id])
})

it('opens nothing over a folder that was pressed after it', async () => {
  const { answers, store } = slowDoors()
  const photos = aDocument({ id: 'doc_photos', title: 'Photos', form: 'folder', opens: 'folder' })
  const { Host, documents } = withDocuments(
    FilesPage,
    () => ({ store }),
    // The row of a server's file says that it opens.
    async () => [{ ...fresh, server: 'Studio' }, photos],
  )
  const m = mount(Host, {}, { width: 1000, height: 700 })
  const opened = vi.spyOn(documents().attention, 'opened')
  await expect.poll(() => m.all('document-row').length).toBe(2)
  const [notes, folder] = m.all('document-row')
  notes!.click()
  await expect.poll(() => answers.length).toBe(1)
  await expect.poll(() => m.all('document-opening').length).toBe(1)
  folder!.click()
  await expect.poll(() => store.revealResource.mock.calls).toEqual([['doc_photos']])
  await expect.poll(() => m.all('document-opening').length).toBe(0)
  answers[0]!(NOTES)
  await new Promise((later) => setTimeout(later, 50))
  expect(m.all('canonical-document-viewer')).toHaveLength(0)
  expect(opened.mock.calls.map(([id]) => id)).toEqual(['doc_photos'])
})
