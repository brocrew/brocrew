import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { nextTick } from 'vue'
import CanonicalDocumentOverlay from '../../src/renderer/src/components/CanonicalDocumentOverlay.vue'
import ConversationPane from '../../src/renderer/src/components/ConversationPane.vue'
import type { DocumentForm, DrawnAs } from '../../src/shared/documents'
import type { DocumentNow } from '../../src/shared/person-documents'
import type { ResourceDrawing, ResourceReading } from '../../src/shared/runtime-ipc'
import { clockTime } from '../../src/shared/clock'
import { mount, paneProps, record, unmountAll, type Mounted } from './harness'
import { withDocuments } from './person-documents.fixture'

const picture = (width: number) =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="8"></svg>`
const bytesOf = (text: string) => Uint8Array.from(new TextEncoder().encode(text))

const TOO_LARGE = 'a picture that is too large to draw'

/** The one file there is, as it stands on the disk. */
const disk = { name: '', form: 'markdown' as DocumentForm, words: '', as: 'one' }
/** When it was looked at: every look at a file of this computer is a new one. */
let at = Date.now()
/** What a look at it hears instead, while something is the matter. */
let amiss: Exclude<DocumentNow, { ok: true }>['reason'] | null
const looks = vi.fn(async (): Promise<DocumentNow> =>
  amiss === null ? { ok: true, as: disk.as, at: ++at } : { ok: false, reason: amiss, at: ++at },
)
const drawnAs: Partial<Record<DocumentForm, DrawnAs>> = {
  image: 'image/svg+xml',
  pdf: 'application/pdf',
}
const read = vi.fn(async (resourceId: string): Promise<ResourceReading> => ({
  ok: true,
  resourceId,
  name: disk.name,
  path: `/fictional/${disk.name}`,
  form: disk.form,
  text: disk.form in drawnAs ? null : disk.words,
  bytes: disk.words.length,
  ...(resourceId.startsWith('doc_') ? { as: disk.as } : {}),
}))
const draw = vi.fn(async (resourceId: string): Promise<ResourceDrawing> =>
  disk.words === TOO_LARGE
    ? { ok: false, reason: 'too-large', bytes: 20_000_000, mostBytes: 16_000_000 }
    : {
        ok: true,
        resourceId,
        name: disk.name,
        drawnAs: drawnAs[disk.form]!,
        bytes: bytesOf(disk.words),
      },
)

function save(name: string, form: DocumentForm, words: string): void {
  Object.assign(disk, { name, form, words, as: words })
}

beforeEach(() => {
  amiss = null
  looks.mockClear()
  read.mockClear()
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] })
})
afterEach(() => {
  unmountAll()
  vi.useRealTimers()
})

/** The next look, with what it leads to. */
async function look(): Promise<void> {
  await vi.advanceTimersByTimeAsync(2_000)
  await nextTick()
  await nextTick()
}

/** The file open beside the conversation, or over the page as from Files. */
async function opened(where: 'beside' | 'over', id = 'doc_list'): Promise<Mounted> {
  const doors = { read, draw }
  let overlay: { open(id: string): Promise<void> } | null = null
  const { Host } = withDocuments(
    where === 'beside' ? ConversationPane : CanonicalDocumentOverlay,
    () =>
      where === 'beside'
        ? paneProps({
            record: record([
              {
                type: 'document_shown',
                document: id,
                title: 'Shopping list',
                name: disk.name,
                path: `/fictional/${disk.name}`,
                form: disk.form,
                opens: 'preview',
                server: null,
                isNew: true,
              },
              { type: 'assistant_message', text: 'The list is ready.' },
            ]),
            onReadResource: read,
            onDrawResource: draw,
          })
        : { ...doors, ref: (one: unknown) => (overlay = one as typeof overlay) },
    async () => [],
    undefined,
    looks,
  )
  const m = mount(Host, {}, { width: 1180, height: 600 })
  await nextTick()
  if (where === 'beside') m.q('shown-file-open').click()
  else await overlay!.open(id)
  await expect.poll(() => m.all('canonical-document-viewer').length).toBe(1)
  return m
}

const now = (m: Mounted) =>
  m
    .all('canonical-document-now')
    .map((one) => [...one.children].map((part) => part.textContent.trim()).join(' '))

it.each(['beside', 'over'] as const)(
  'shows what an agent wrote into the open list by itself, %s the conversation',
  async (where) => {
    save('list.md', 'markdown', '# List\n\n200 cups, 211.60 euros')
    const m = await opened(where)
    save('list.md', 'markdown', '# List\n\n240 cups, 214.40 euros')
    await look()
    expect(m.q('doc-rendered').textContent).toContain('240 cups, 214.40 euros')
    expect(now(m)).toEqual([])
  },
)

it('renews the source of a file too, and a picture', async () => {
  save('prices.csv', 'file', 'cups,200')
  const m = await opened('beside')
  save('prices.csv', 'file', 'cups,240')
  await look()
  expect(m.q('doc-raw').textContent).toBe('cups,240')
  unmountAll()

  save('shop.svg', 'image', picture(8))
  const drawn = await opened('beside')
  const image = () => drawn.q('kept-file-picture') as unknown as HTMLImageElement
  const before = image().src
  save('shop.svg', 'image', picture(16))
  await look()
  expect(image().src).not.toBe(before)
  await expect.poll(() => image().naturalWidth).toBe(16)
})

it.each([
  { name: 'shop.html', form: 'page', frame: 'saved-page' },
  { name: 'offer.pdf', form: 'pdf', frame: 'kept-file-pdf' },
] as const)(
  'leaves $name where somebody is in it, and shows the new one on a press',
  async (one) => {
    save(one.name, one.form, one.form === 'pdf' ? '%PDF-1.4\n%%EOF\n' : '<h1>200 cups</h1>')
    const m = await opened('beside')
    const frame = m.q(one.frame)
    const before = frame.getAttribute('src')
    save(one.name, one.form, one.form === 'pdf' ? '%PDF-1.7\n%%EOF\n' : '<h1>240 cups</h1>')
    await look()
    expect(m.q(one.frame)).toBe(frame)
    expect(frame.getAttribute('src')).toBe(before)
    expect(now(m)).toEqual(['This file has changed. Show it'])
    m.q('canonical-document-now').querySelector('button')!.click()
    if (one.form === 'page') {
      await expect.poll(() => m.q(one.frame)).not.toBe(frame)
      // Its address stays, so a link in it to a place in itself stays in the preview.
      expect(m.q(one.frame).getAttribute('src')).toBe('brocrew-page://doc_list/fictional/shop.html')
    } else await expect.poll(() => m.q(one.frame).getAttribute('src')).not.toBe(before)
    expect(now(m)).toEqual([])
    if (one.form === 'page') expect(m.all('doc-view-raw')).toHaveLength(1)
  },
)

it('says of a picture that can’t be drawn any more why, as when it is opened, and reads it once', async () => {
  save('shop.svg', 'image', picture(8))
  const m = await opened('beside')
  expect(m.all('kept-file-picture')).toHaveLength(1)
  save('shop.svg', 'image', TOO_LARGE)
  draw.mockClear()
  await look()
  expect(m.all('kept-file-picture')).toHaveLength(0)
  expect(m.q('canonical-document-undrawn').textContent).toContain('more than this app draws')
  await look()
  await look()
  expect(draw).toHaveBeenCalledTimes(1)
})

it('takes no words from under somebody who is marking them', async () => {
  save('list.md', 'markdown', '200 cups')
  const m = await opened('beside')
  document.getSelection()!.selectAllChildren(m.q('doc-rendered'))
  save('list.md', 'markdown', '240 cups')
  await look()
  expect(m.q('doc-rendered').textContent).toContain('200 cups')
  expect(now(m)).toEqual(['This file has changed. Show it'])
  document.getSelection()!.removeAllRanges()
  await look()
  expect(m.q('doc-rendered').textContent).toContain('240 cups')
  expect(now(m)).toEqual([])
})

it('takes no words from under somebody who marks them while the new ones are on their way', async () => {
  save('list.md', 'markdown', '200 cups')
  const m = await opened('beside')
  save('list.md', 'markdown', '240 cups')
  const arrived = await read('doc_list')
  let arrive!: () => void
  read.mockImplementationOnce(() => new Promise((done) => (arrive = () => done(arrived))))
  await look()
  document.getSelection()!.selectAllChildren(m.q('doc-rendered'))
  arrive()
  await expect.poll(() => now(m)).toEqual(['This file has changed. Show it'])
  expect(m.q('doc-rendered').textContent).toContain('200 cups')
  expect(document.getSelection()!.toString()).toContain('200 cups')
  m.q('canonical-document-now').querySelector('button')!.click()
  await expect.poll(() => m.q('doc-rendered').textContent).toContain('240 cups')
  document.getSelection()!.removeAllRanges()
})

it('keeps the row somebody reads where it is, and the cursor where somebody writes', async () => {
  const rows = (first: string[]) =>
    [...first, ...Array.from({ length: 80 }, (_, at) => `- Row ${at} of the list`)].join('\n')
  save('list.md', 'markdown', rows([]))
  const m = await opened('beside')
  const box = m.q('canonical-document-viewer').querySelector<HTMLElement>('.stage')!
  const row = () =>
    [...box.querySelectorAll('li')].find((one) => one.textContent === 'Row 40 of the list')!
  row().scrollIntoView()
  const place = row().getBoundingClientRect().top
  m.q('prompt-input').focus()
  save('list.md', 'markdown', rows(['- 240 cups', '- 12 trays', '- 3 boxes']))
  await look()
  expect(box.textContent).toContain('240 cups')
  expect(Math.abs(row().getBoundingClientRect().top - place)).toBeLessThan(2)
  expect(document.activeElement).toBe(m.q('prompt-input'))
})

it('says that the file is gone, and nothing for the moment in which it is written anew', async () => {
  save('list.md', 'markdown', '200 cups')
  const m = await opened('beside')
  amiss = 'gone'
  await look()
  expect(now(m)).toEqual([])
  await look()
  expect(now(m)).toEqual(['File not found. This is its last version.'])
  expect(m.q('doc-rendered').textContent).toContain('200 cups')
  amiss = 'not-readable-there'
  await look()
  expect(now(m)).toEqual(["Couldn't read this file. This is its last version."])
  amiss = null
  await look()
  expect(now(m)).toEqual([])
})

it('says from when it is while its server is away', async () => {
  const observedAt = Date.UTC(2026, 11, 31, 2, 34, 59)
  vi.useFakeTimers({
    toFake: ['Date', 'setInterval', 'clearInterval'],
    now: observedAt,
  })
  save('list.md', 'markdown', '200 cups')
  const m = await opened('beside')
  vi.setSystemTime(observedAt + 2_000)
  const at = clockTime(observedAt)
  amiss = 'server-unavailable'
  await look()
  expect(now(m)).toEqual([`Server unavailable. This is from ${at}.`])
})

it('asks after nothing that is closed, and never after a file kept with work', async () => {
  save('list.md', 'markdown', '200 cups')
  const m = await opened('beside')
  await look()
  expect(looks).toHaveBeenCalledTimes(1)
  m.q('close-overlay').click()
  await nextTick()
  await look()
  expect(looks).toHaveBeenCalledTimes(1)
  unmountAll()
  await opened('over', 'res_kept')
  await look()
  expect(looks).toHaveBeenCalledTimes(1)
})
