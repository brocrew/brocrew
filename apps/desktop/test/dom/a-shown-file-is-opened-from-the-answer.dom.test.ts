import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import ConversationPane from '../../src/renderer/src/components/ConversationPane.vue'
import type { TranscriptEvent } from '../../src/shared/conversation-events'
import type { DocumentOpened, DocumentShownEvent } from '../../src/shared/person-documents'
import type { ResourceDrawing, ResourceReading, ResourceReveal } from '../../src/shared/runtime-ipc'
import { drawnReady } from './drawn'
import { mount, paneProps, record, unmountAll, type Mounted } from './harness'

const here = vi.hoisted(() => ({ platform: 'MacIntel' }))
vi.mock('../../src/renderer/src/lib/this-computer', async (original) => {
  const { fileManagerWord } = await import('../../src/renderer/src/lib/message-paths')
  return {
    ...(await original<typeof import('../../src/renderer/src/lib/this-computer')>()),
    platformHere: () => here.platform,
    fileManagerHere: () => fileManagerWord(here.platform),
  }
})

const shows = (document: string, over: Partial<DocumentShownEvent> = {}): DocumentShownEvent => ({
  type: 'document_shown',
  document,
  title: 'Weekend menu',
  name: 'menu.md',
  path: '/fictional/menu.md',
  form: 'markdown',
  opens: 'preview',
  server: null,
  isNew: true,
  about: 'Prices for Saturday',
  ...over,
})

const reads = vi.fn<(id: string) => Promise<ResourceReading>>()
const reveals = vi.fn<(id: string) => Promise<ResourceReveal>>()
const openDocument = vi.fn<(asked: { id: string }) => Promise<DocumentOpened>>(async () => ({
  ok: true,
}))

beforeEach(() => {
  here.platform = 'MacIntel'
  reads.mockReset().mockImplementation(async (resourceId) => ({
    ok: true,
    form: 'markdown',
    resourceId,
    name: 'menu.md',
    path: '/fictional/menu.md',
    text: '# Weekend menu',
    bytes: 14,
  }))
  reveals.mockReset().mockResolvedValue({ ok: true })
  openDocument.mockClear()
  window.api = { ...window.api, runtime: { ...window.api?.runtime, openDocument } } as never
})
afterEach(async () => {
  unmountAll()
  Reflect.deleteProperty(window, 'api')
  await page.viewport(1200, 808)
})

async function answer(
  files: DocumentShownEvent[],
  over: Record<string, unknown> = {},
  width = 1180,
): Promise<Mounted> {
  await page.viewport(Math.max(width, 360), 808)
  const events: TranscriptEvent[] = [
    { type: 'user_turn', text: 'Make the menu.' },
    ...files,
    { type: 'assistant_message', text: 'The menu is ready.' },
  ]
  const m = mount(
    ConversationPane,
    paneProps({
      record: record(events),
      onReadResource: reads,
      onRevealResource: reveals,
      ...over,
    }),
    { width, height: 780 },
  )
  await drawnReady()
  return m
}
/** The words in the order they are read, one space between the parts of a line. */
const said = (el: Element): string => {
  const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT)
  const words: string[] = []
  while (walk.nextNode()) words.push(walk.currentNode.textContent!.trim())
  return words.filter(Boolean).join(' ')
}
const presses = (m: Mounted) => [...m.q('shown-file').querySelectorAll('button')].map(said)

it('stands under the words with its type, title, New and purpose, and both presses', async () => {
  const m = await answer([shows('doc_menu')])
  const row = m.q('shown-file')
  expect(said(row)).toBe('MD Weekend menu New Prices for Saturday Preview Show in Finder')
  expect(row.closest('.msg')).toBe(m.q('assistant-message').closest('.msg'))
  expect(row.getBoundingClientRect().top).toBeGreaterThanOrEqual(
    m.q('assistant-message').getBoundingClientRect().bottom,
  )
  m.q('shown-file-reveal').click()
  await expect.poll(() => reveals.mock.calls).toEqual([['doc_menu']])
  // The keyboard reaches each press once; the title is the same press for the pointer.
  m.q('shown-file-open').focus()
  await userEvent.keyboard('{Enter}')
  await expect.poll(() => m.all('canonical-document-viewer').length).toBe(1)
  expect(reads.mock.calls).toEqual([['doc_menu']])
  expect([...row.querySelectorAll('button')].filter((one) => one.tabIndex === 0)).toHaveLength(2)
})

it('its title opens it too, and on Windows its folder is in Explorer', async () => {
  here.platform = 'Win32'
  const m = await answer([shows('doc_menu')])
  expect(presses(m)).toEqual(['Weekend menu', 'Preview', 'Show in Explorer'])
  m.q('shown-file').querySelector<HTMLElement>('.title')!.click()
  await expect.poll(() => m.all('canonical-document-viewer').length).toBe(1)
})

it('says what can be done with each file: preview, folder, or where it is on a server', async () => {
  const m = await answer([
    // Written down by an earlier version, which had no preview for a page.
    shows('doc_page', { name: 'home.html', form: 'page', opens: 'browser' }),
    shows('doc_zip', { name: 'print.zip', form: 'file', opens: 'folder' }),
    shows('doc_there', { server: 'Bakery server' }),
    shows('doc_zip_there', {
      name: 'print.zip',
      form: 'file',
      opens: 'nowhere',
      server: 'Bakery server',
    }),
  ])
  const acts = m.all('shown-file').map((row) => said(row.querySelector('.acts')!))
  expect(acts).toEqual(['Preview Show in Finder', 'Show in Finder', 'Preview', 'Bakery server'])
  m.q('shown-file-open').click()
  await expect.poll(() => reads.mock.calls).toEqual([['doc_page']])
  await expect.poll(() => m.all('canonical-document-viewer').length).toBe(1)
  expect(openDocument).not.toHaveBeenCalled()
})

it('a web address is a link for the person’s own browser, and a folder opens in the file manager', async () => {
  const m = await answer([
    shows('doc_site', {
      document: null,
      title: 'bakery.example',
      name: 'bakery.example',
      path: 'https://bakery.example/',
      form: 'address' as never,
      opens: 'browser',
    }),
    shows('doc_photos', { name: 'photos', form: 'folder' as never, opens: 'folder' }),
  ])
  const link = m.q('shown-file-link') as HTMLAnchorElement
  expect([link.href, link.target]).toEqual(['https://bakery.example/', '_blank'])
  expect(m.all('shown-file').map(said)).toEqual([
    'Link bakery.example New Prices for Saturday Open in browser',
    'Folder Weekend menu New Prices for Saturday Open in Finder',
  ])
  m.q('shown-file-reveal').click()
  await expect.poll(() => reveals.mock.calls).toEqual([['doc_photos']])
})

const GONE = { ok: false, reason: 'gone' } as const

it('says of a page that is open when it is gone as its browser is asked for', async () => {
  reads.mockImplementation(async (resourceId) => ({
    ok: true,
    form: 'page',
    resourceId,
    name: 'menu.html',
    path: '/fictional/menu.html',
    text: '<h1>Weekend menu</h1>',
    bytes: 21,
  }))
  const m = await answer([shows('doc_page', { name: 'menu.html', form: 'page' })])
  m.q('shown-file-open').click()
  await expect.poll(() => m.all('canonical-document-browser').length).toBe(1)
  m.q('canonical-document-browser').click()
  await expect.poll(() => openDocument.mock.calls.length).toBe(1)
  await drawnReady()
  expect(m.all('canonical-document-revealed')).toHaveLength(0)
  openDocument.mockResolvedValueOnce(GONE)
  m.q('canonical-document-browser').click()
  await expect
    .poll(() => m.all('canonical-document-revealed').map(said))
    .toEqual(['File not found. Ask the agent.'])
})

it('sends to the agent at once where BroCrew knows nothing of the file', async () => {
  reads.mockResolvedValueOnce({ ok: false, reason: 'no-such-resource' })
  const m = await answer([shows('doc_menu')])
  m.q('shown-file-open').click()
  await expect
    .poll(() => m.all('shown-file-failed').map(said))
    .toEqual(['File not found. Ask the agent.'])
  expect(reads).toHaveBeenCalledTimes(1)
})

it('gives the keyboard back to the row whose Try again opened the file', async () => {
  reads.mockResolvedValueOnce({ ok: false, reason: 'unreadable' })
  const m = await answer([shows('doc_other'), shows('doc_menu')])
  const row = m.all('shown-file')[1]!
  row.querySelector<HTMLElement>('[data-cy="shown-file-open"]')!.focus()
  await userEvent.keyboard('{Enter}')
  await expect.poll(() => document.activeElement).toBe(m.q('shown-file-again'))
  await userEvent.keyboard('{Enter}')
  await expect.poll(() => m.all('canonical-document-viewer').length).toBe(1)
  await expect.poll(() => m.all('shown-file-again').length).toBe(0)
  await userEvent.keyboard('{Escape}')
  await expect.poll(() => m.all('canonical-document-viewer').length).toBe(0)
  await expect
    .poll(() => document.activeElement)
    .toBe(row.querySelector('[data-cy="shown-file-open"]'))
})

it('a file that is gone says so in its row, opens nothing, and works again once it is back', async () => {
  reads.mockResolvedValueOnce(GONE)
  const m = await answer([shows('doc_menu')])
  m.q('shown-file-open').focus()
  await userEvent.keyboard('{Enter}')
  await expect
    .poll(() => m.all('shown-file-failed').map(said))
    .toEqual(['File not found. Ask the agent.'])
  // The keyboard stays in the row, where a screen reader then says why.
  await expect.poll(() => document.activeElement).toBe(m.q('shown-file-failed'))
  expect(m.all('canonical-document-viewer')).toHaveLength(0)
  expect(m.all('shown-file-again')).toHaveLength(0)
  expect(said(m.q('shown-file'))).toContain('Weekend menu')
  window.dispatchEvent(new Event('focus'))
  await expect.poll(() => m.all('shown-file-open').length).toBe(1)
  m.q('shown-file-open').click()
  await expect.poll(() => m.all('canonical-document-viewer').length).toBe(1)
})

it('a file its server does not let be read is for the agent, and is tried again later', async () => {
  reads.mockResolvedValueOnce({ ok: false, reason: 'not-readable-there' })
  const m = await answer([shows('doc_menu', { server: 'Bakery server' })])
  m.q('shown-file-open').click()
  await expect
    .poll(() => m.all('shown-file-failed').map(said))
    .toEqual(["Couldn't read this file on its server. Ask the agent."])
  expect(m.all('shown-file-again')).toHaveLength(0)
  window.dispatchEvent(new Event('focus'))
  await expect.poll(() => m.all('shown-file-open').length).toBe(1)
})

it('a server that is away leaves the row in place, and Try again asks it once more', async () => {
  reads.mockResolvedValueOnce({ ok: false, reason: 'server-unavailable' })
  const m = await answer([shows('doc_menu', { server: 'Bakery server' })])
  m.q('shown-file-open').focus()
  await userEvent.keyboard('{Enter}')
  await expect.poll(() => m.all('shown-file-failed').map(said)).toEqual(['Server unavailable.'])
  await expect.poll(() => document.activeElement).toBe(m.q('shown-file-again'))
  expect(m.q('shown-file-again').getAttribute('aria-label')).toBe(
    'Server unavailable. Try again: Weekend menu',
  )
  await userEvent.keyboard('{Enter}')
  await expect.poll(() => m.all('canonical-document-viewer').length).toBe(1)
  expect(m.all('shown-file-failed')).toHaveLength(0)
  expect(reads).toHaveBeenCalledTimes(2)
})

it('a picture whose server goes away between its two reads opens nothing, and opens on Try again', async () => {
  reads.mockImplementation(async (resourceId) => ({
    ok: true,
    form: 'image',
    resourceId,
    name: 'shop.svg',
    path: '/fictional/shop.svg',
    text: null,
    bytes: 60,
  }))
  const draws = vi
    .fn<(id: string) => Promise<ResourceDrawing>>()
    .mockResolvedValueOnce({ ok: false, reason: 'server-unavailable' })
    .mockImplementation(async (resourceId) => ({
      ok: true,
      resourceId,
      name: 'shop.svg',
      drawnAs: 'image/svg+xml',
      bytes: new TextEncoder().encode(
        '<svg xmlns="http://www.w3.org/2000/svg" width="8" height="8"></svg>',
      ),
    }))
  const picture = { name: 'shop.svg', form: 'image', server: 'Bakery server' } as const
  const m = await answer([shows('doc_shop', picture)], { onDrawResource: draws })
  m.q('shown-file-open').click()
  await expect.poll(() => m.all('shown-file-failed').map(said)).toEqual(['Server unavailable.'])
  expect(m.all('canonical-document-viewer')).toHaveLength(0)
  m.q('shown-file-again').click()
  await expect.poll(() => m.all('kept-file-picture').length).toBe(1)
  expect(m.all('shown-file-failed')).toHaveLength(0)
})

it('says the same of a file that is gone in its row and where it is open', async () => {
  const m = await answer([shows('doc_menu')])
  m.q('shown-file-open').click()
  await expect.poll(() => m.all('canonical-document-viewer').length).toBe(1)
  reveals.mockResolvedValue(GONE)
  m.q('canonical-document-finder').click()
  m.q('shown-file-reveal').click()
  const gone = ['File not found. Ask the agent.']
  await expect.poll(() => m.all('shown-file-failed').map(said)).toEqual(gone)
  await expect.poll(() => m.all('canonical-document-revealed').map(said)).toEqual(gone)
})

it('shown again: Updated with its note, or its title alone without one', async () => {
  const m = await answer([
    shows('doc_menu', { isNew: false, words: 'Until 3 pm' }),
    shows('doc_photo', { isNew: false, title: 'Shop window', name: 'shop.png' }),
  ])
  expect(m.all('shown-file-mark').map(said)).toEqual(['Updated'])
  expect(m.all('shown-file-words').map(said)).toEqual(['Until 3 pm'])
})

it('keeps to one line: a purpose stands beside the presses where it fits, and is left out where not', async () => {
  const long = 'Prices and opening hours for Saturday and Sunday, and for the holiday on Monday'
  const m = await answer([
    shows('doc_menu'),
    shows('doc_long', { about: long, name: 'long.html', path: '/fictional/long.html' }),
  ])
  const [short, other] = m.all('shown-file')
  const seen = (row: Element): boolean => {
    const words = row.querySelector('.words')!.getBoundingClientRect()
    return words.bottom <= row.querySelector('.purpose')!.getBoundingClientRect().bottom
  }
  expect([seen(short!), seen(other!)]).toEqual([true, false])
  const height = (row: Element) => row.getBoundingClientRect().height
  expect(height(other!)).toBe(height(short!))
  const titleAt = (row: Element) => row.querySelector('.title')!.getBoundingClientRect().left
  expect(titleAt(other!)).toBe(titleAt(short!))
  const markAt = (row: Element) =>
    row.querySelector('.mark')!.getBoundingClientRect().top - row.getBoundingClientRect().top
  expect(markAt(other!)).toBeCloseTo(markAt(short!), 0)
})

it('keeps to one line for a web address and a note too, whose words are cut and whole under the pointer', async () => {
  const long = 'Prices and opening hours for Saturday and Sunday, and for the holiday on Monday'
  const address = 'https://bakery.example/menu'
  const link = { document: null, name: address, path: address, title: address, form: 'address' }
  const m = await answer(
    [
      shows('doc_menu'),
      shows('', { ...link, about: long } as never),
      shows('', { ...link, path: `${address}/2`, about: 'The way to the shop' } as never),
      shows('doc_changed', { isNew: false, words: long }),
    ],
    {},
    668,
  )
  const rows = m.all('shown-file')
  const words = m.all('shown-file-words')
  expect(rows[1]!.querySelector('.title')!.textContent).toBe('bakery.example/menu')
  expect(new Set(rows.map((row) => row.getBoundingClientRect().height)).size).toBe(1)
  for (const at of [1, 3]) {
    expect(words[at]!.title).toBe(long)
    expect(words[at]!.getBoundingClientRect().width).toBeGreaterThan(60)
    expect(words[at]!.getBoundingClientRect().bottom).toBeLessThanOrEqual(
      rows[at]!.getBoundingClientRect().bottom,
    )
  }
})

it.each([1180, 420, 300])('at %i px a long note of what changed stays inside', async (width) => {
  const words = 'New prices and opening hours for the whole weekend, and for Monday '.repeat(3)
  const m = await answer([shows('doc_menu', { isNew: false, words })], {}, width)
  const row = m.q('shown-file').getBoundingClientRect()
  const box = m.q('shown-file-words').getBoundingClientRect()
  expect(m.q('shown-file-words').title).toBe(words)
  expect(box.width).toBeGreaterThan(40)
  expect(box.right).toBeLessThanOrEqual(row.right + 0.5)
  expect(box.bottom).toBeLessThanOrEqual(row.bottom + 0.5)
})

it('cuts nothing of its mark when a theme makes the text larger', async () => {
  const m = await answer([shows('doc_menu')])
  for (const [name, size] of [
    ['caption', '18px'],
    ['small', '20px'],
    ['body', '22px'],
  ])
    m.q('shown-file').style.setProperty(`--type-${name}`, size!)
  const box = m.q('shown-file').querySelector('.purpose')!.getBoundingClientRect()
  const mark = m.q('shown-file-mark').getBoundingClientRect()
  expect(mark.top).toBeGreaterThanOrEqual(box.top)
  expect(mark.bottom).toBeLessThanOrEqual(box.bottom)
  expect(mark.right).toBeLessThanOrEqual(box.right)
})

it.each([1180, 420, 300])('at %i px a long title stays inside, with its presses', async (width) => {
  const title =
    'Prices and opening hours for the whole weekend, with the holiday on Monday '.repeat(3)
  const m = await answer([shows('doc_menu', { title, about: title })], {}, width)
  const row = m.q('shown-file').getBoundingClientRect()
  expect(m.q('shown-file').querySelector<HTMLElement>('.title')!.title).toBe(title)
  for (const part of m.q('shown-file').querySelectorAll('.title, .mark, button')) {
    const box = part.getBoundingClientRect()
    expect(box.width).toBeGreaterThan(0)
    expect(box.right).toBeLessThanOrEqual(row.right + 0.5)
    expect(box.bottom).toBeLessThanOrEqual(row.bottom + 0.5)
  }
})

it('on the phone, which opens no files, it is the words alone', async () => {
  const m = await answer([shows('doc_menu')], {
    onReadResource: undefined,
    onRevealResource: undefined,
    desktopActions: false,
    touch: true,
  })
  expect(said(m.q('shown-file'))).toBe('MD Weekend menu New Prices for Saturday')
  expect(presses(m)).toEqual([])
})
