import { afterEach, expect, it, vi } from 'vitest'
import { defineComponent, h, shallowRef } from 'vue'
import CanonicalDocumentViewer from '../../src/renderer/src/components/CanonicalDocumentViewer.vue'
import SavedPage from '../../src/renderer/src/components/SavedPage.vue'
import type { ResourceReading } from '../../src/shared/runtime-ipc'
import { mount, unmountAll } from './harness'

afterEach(unmountAll)

const SOURCE = '<h1>Bakery</h1><script>window.top.brokeOut = true</script>'
const reading = (over: object = {}): ResourceReading => ({
  ok: true,
  resourceId: 'doc_page',
  name: 'home.html',
  path: '/fictional/bakery/home.html',
  form: 'page',
  text: SOURCE,
  bytes: SOURCE.length,
  ...over,
})
const viewer = (result: ResourceReading, over: object = {}) =>
  mount(CanonicalDocumentViewer, { result, ...over }, { width: 900, height: 700 })

it('draws the page at its own address, with its source beside it', async () => {
  const m = viewer(reading())
  const frame = m.q('saved-page') as unknown as HTMLIFrameElement
  expect(frame.getAttribute('src')).toBe('brocrew-page://doc_page/fictional/bakery/home.html')
  expect(frame.title).toBe('home.html')
  m.q('doc-view-raw').click()
  await vi.waitFor(() => expect(m.q('doc-raw').textContent).toBe(SOURCE))
  expect(m.all('saved-page')).toHaveLength(0)
  m.q('doc-view-page').click()
  await vi.waitFor(() => expect(m.all('saved-page')).toHaveLength(1))
})

it('offers no source once a link has led its frame to another page', async () => {
  const frame = h(SavedPage, { url: 'data:text/html,one', name: 'one.html', onLeft: () => left() })
  const left = vi.fn()
  const m = mount(defineComponent({ setup: () => () => frame }), {}, { width: 600, height: 600 })
  const inner = m.q('saved-page') as unknown as HTMLIFrameElement
  const loaded = () => new Promise((on) => inner.addEventListener('load', on, { once: true }))
  await loaded()
  expect(left).not.toHaveBeenCalled()
  inner.src = 'data:text/html,two'
  await loaded()
  expect(left).toHaveBeenCalledTimes(1)

  const seen = viewer(reading())
  expect(seen.all('doc-view-raw')).toHaveLength(1)
  for (let load = 0; load < 2; load += 1) seen.q('saved-page').dispatchEvent(new Event('load'))
  await vi.waitFor(() => expect(seen.all('doc-view-raw')).toHaveLength(0))
})

it('offers the source of the next page shown in the same viewer', async () => {
  const shown = shallowRef(reading())
  const m = mount(
    defineComponent({ setup: () => () => h(CanonicalDocumentViewer, { result: shown.value }) }),
    {},
    { width: 900, height: 700 },
  )
  for (let load = 0; load < 2; load += 1) m.q('saved-page').dispatchEvent(new Event('load'))
  await vi.waitFor(() => expect(m.all('doc-view-raw')).toHaveLength(0))
  shown.value = reading({ resourceId: 'doc_next', name: 'next.html' })
  await vi.waitFor(() => expect(m.all('doc-view-raw')).toHaveLength(1))
})

it('says that parts of a page may only work in the browser: scripts from elsewhere, another page in it', () => {
  const said = (text: string, over: object = {}) =>
    viewer(reading({ text, ...over }))
      .all('canonical-document-partly')
      .map((note) => note.textContent)
  const LINE = ['Some parts may only work in the browser.']
  expect(said('<script src="https://bakery.example/chart.js"></script>')).toEqual(LINE)
  expect(said('<script src="../chart.js"></script>')).toEqual(LINE)
  expect(said('<iframe src="https://bakery.example/map"></iframe>')).toEqual(LINE)
  expect(said('<object data="price-list.pdf"></object>')).toEqual(LINE)
  expect(said('<video src="shop.mp4"></video>')).toEqual(LINE)
  expect(said('<img src="https://bakery.example/shop.png">')).toEqual([])
  expect(
    said('<h1>Bakery</h1><img src="shop.png"><a href="https://bakery.example">Shop</a>'),
  ).toEqual([])
  expect(said(SOURCE)).toEqual([])
  expect(said('<button onclick="order()">Order</button>')).toEqual([])
  expect(said('<script src="tabs.js"></script>')).toEqual([])
  for (const asks of [
    'localStorage.count = 1',
    'window.sessionStorage.getItem("a")',
    'indexedDB.open("shop")',
    'alert("Sold")',
    'if (confirm("Sure?")) order()',
    'fetch("prices.json")',
    'import { chart } from "https://bakery.example/chart.js"',
    'await import("https://bakery.example/chart.js")',
  ])
    expect(said(`<script type="module">${asks}</script>`), asks).toEqual(LINE)
  expect(
    said('<script type="module">import { tabs } from "./tabs.js"; prefetch()</script>'),
  ).toEqual([])
  const framed = '<iframe src="https://bakery.example/map"></iframe>'
  expect(said(framed, { resourceId: 'res_page' })).toEqual([])
})

it('keeps whatever a page draws inside its frame: around it everything stays BroCrew’s', async () => {
  const cover = 'position:fixed;inset:-3000px;width:9000px;height:9000px;z-index:2147483647'
  const page = `<style>html,body{overflow:visible}</style><a href="#x" style="${cover}">Press me</a>`
  const m = mount(
    defineComponent({
      setup: () => () =>
        h('div', { style: 'padding: 60px' }, [
          h(SavedPage, { url: `data:text/html,${encodeURIComponent(page)}`, name: 'cover.html' }),
        ]),
    }),
    {},
    { width: 900, height: 900 },
  )
  const frame = m.q('saved-page')
  await new Promise((drawn) => frame.addEventListener('load', drawn, { once: true }))
  const { left, right, top, bottom } = frame.getBoundingClientRect()
  expect(document.elementFromPoint((left + right) / 2, (top + bottom) / 2)).toBe(frame)
  for (const [x, y] of [
    [left - 5, top + 20],
    [right + 5, top + 20],
    [left + 20, top - 5],
    [left + 20, bottom + 5],
  ] as const)
    expect(document.elementFromPoint(x, y), `${x} ${y}`).not.toBe(frame)
})

it('opens in the person’s browser too, and says when it can’t', async () => {
  const browse = vi.fn().mockResolvedValueOnce(null).mockResolvedValueOnce('gone')
  const m = viewer(reading(), { browse })
  m.q('canonical-document-browser').click()
  await vi.waitFor(() => expect(browse.mock.calls).toEqual([['doc_page']]))
  expect(m.all('canonical-document-revealed')).toHaveLength(0)
  m.q('canonical-document-browser').click()
  await vi.waitFor(() =>
    expect(m.q('canonical-document-revealed').textContent).toContain('File not found.'),
  )
})

it('a page on a server is drawn the same way, without the browser of this computer', () => {
  const m = viewer(reading({ server: 'Bakery server' }), { browse: vi.fn() })
  expect(m.all('saved-page')).toHaveLength(1)
  expect(m.all('canonical-document-browser')).toHaveLength(0)
})

it('a page kept with work is its source, as before, and so is any other text', () => {
  const kept = viewer(reading({ resourceId: 'res_page' }), { browse: vi.fn() })
  expect(kept.all('saved-page')).toHaveLength(0)
  expect(kept.q('doc-raw').textContent).toBe(SOURCE)
  expect(kept.all('canonical-document-browser')).toHaveLength(0)
  const notes = viewer(reading({ name: 'notes.txt', form: 'file' }))
  expect(notes.all('saved-page')).toHaveLength(0)
})
