import type { WebContents } from 'electron'
import { describe, expect, it, vi } from 'vitest'
import { installPageProtocol, PAGE_SCHEME_PRIVILEGES } from '../src/main/page-protocol'
import { installNavigationGuard, permitsSubframe } from '../src/main/window-navigation'
import { CSP_HEADER, installCspHeaders, rendererCsp } from '../src/shared/content-security-policy'
import { isPageUrl, pageUrl } from '../src/shared/page-url'

const OURS = { indexHtml: '/Applications/BroCrew.app/index.html' }
const PAGE = pageUrl('doc_1', '/Users/ada/my bakery/home.html')

/** The door as the app builds it, over the files given: what each address asks for, and gets. */
function door(files: Record<string, string>) {
  const read = vi.fn(async (_: string, path: string) =>
    path in files ? Buffer.from(files[path]!) : null,
  )
  let handler: ((request: Request) => Promise<Response> | Response) | undefined
  installPageProtocol({ handle: (_, take) => (handler = take) }, () => ({ beside: read }))
  const get = async (url: string) => {
    const answer = await handler!({ url } as Request)
    return [answer.status, answer.headers.get('content-type'), await answer.text()]
  }
  const header = async (url: string, name: string) =>
    (await handler!({ url } as Request)).headers.get(name)
  return { read, get, header }
}

describe('a saved page is served with the files beside it', () => {
  it('names its document and its place, on every system', () => {
    expect(PAGE).toBe('brocrew-page://doc_1/Users/ada/my%20bakery/home.html')
    expect(pageUrl('doc_1', 'C:\\bakery\\home.html')).toBe(
      'brocrew-page://doc_1/C%3A/bakery/home.html',
    )
    expect([PAGE, 'https://bakery.example/', 'blob:x'].map(isPageUrl)).toEqual([true, false, false])
  })

  it('answers the page, a picture beside it and a style above it, and names the types a browser does not know', async () => {
    const { read, get } = door({
      '/Users/ada/my bakery/home.html': '<h1>Bakery</h1>',
      '/Users/ada/my bakery/shop.png': 'png',
      '/Users/ada/look/style.css': 'h1{}',
    })
    expect(await get(PAGE)).toEqual([200, 'text/html; charset=utf-8', '<h1>Bakery</h1>'])
    expect(await get(new URL('shop.png', PAGE).href)).toEqual([200, null, 'png'])
    expect(await get(new URL('../look/style.css?v=2', PAGE).href)).toEqual([
      200,
      'text/css; charset=utf-8',
      'h1{}',
    ])
    expect(read.mock.calls.map(([document]) => document)).toEqual(['doc_1', 'doc_1', 'doc_1'])
  })

  it('sends its policy with it: read, never run', async () => {
    const { header } = door({ '/Users/ada/my bakery/home.html': '<h1>Bakery</h1>' })
    expect(await header(PAGE, CSP_HEADER)).toBe(
      "sandbox allow-popups allow-popups-to-escape-sandbox; frame-src 'none'; object-src 'none'",
    )
    // Its fonts: the sandbox leaves it no origin of its own.
    expect(await header(PAGE, 'Access-Control-Allow-Origin')).toBe('*')
    expect(PAGE_SCHEME_PRIVILEGES.privileges.corsEnabled).toBe(true)
  })

  it('finds a page on a Windows drive', async () => {
    const { get } = door({ 'C:/bakery/home.html': 'here' })
    expect((await get(pageUrl('doc_1', 'C:\\bakery\\home.html')))[0]).toBe(200)
  })

  it('says so of a file that is not there, a server that is away, and an address that is none', async () => {
    const { read, get } = door({})
    const html = 'text/html; charset=utf-8'
    const notFound = [404, html, expect.stringContaining('>File not found.<')]
    expect(await get(PAGE)).toEqual(notFound)
    expect(await get('brocrew-page://doc_1/%E0%A4%A')).toEqual(notFound)
    read.mockRejectedValueOnce(new Error('ssh: connect to host oven port 22: timed out'))
    expect(await get(PAGE)).toEqual([503, html, expect.stringContaining('>Server unavailable.<')])
  })
})

describe('the window lets a saved page into a frame, and nothing else with it', () => {
  it('admits the page itself; what it links to on the web leaves the window', () => {
    expect(permitsSubframe(OURS, PAGE, [])).toBe(true)
    expect(permitsSubframe(OURS, 'https://maps.example/', [PAGE])).toBe(false)
    expect(permitsSubframe(OURS, 'https://bakery.example/', [])).toBe(false)
    expect(permitsSubframe(OURS, PAGE, ['https://bakery.example/'])).toBe(false)
  })

  it('keeps the page when a link in it is pressed, and hands on the page or file it leads to', () => {
    const listeners = new Map<string, (details: object) => void>()
    let openNew: ((asked: { url: string }) => object) | undefined
    const contents = {
      on: (event: string, take: (details: object) => void) => listeners.set(event, take),
      setWindowOpenHandler: (take: typeof openNew) => (openNew = take),
    } as unknown as WebContents
    const outside = vi.fn()
    const beside = vi.fn<(document: string, path: string) => boolean>().mockReturnValue(false)
    installNavigationGuard(contents, OURS, outside, beside)
    const window = { url: 'file:///index.html', parent: null }
    const press = (href: string, from = PAGE): boolean => {
      const preventDefault = vi.fn()
      const url = new URL(href, PAGE).href
      const frame = { url: from, parent: window }
      listeners.get('will-frame-navigate')!({ url, frame, isMainFrame: false, preventDefault })
      return preventDefault.mock.calls.length > 0
    }
    expect([press(PAGE, ''), press(PAGE, 'about:blank')]).toEqual([false, false])
    expect([press('more.html'), press('price%20list.pdf')]).toEqual([true, true])
    expect(press('https://bakery.example/')).toBe(true)
    // A page on a server, which nothing else can show.
    beside.mockReturnValueOnce(true)
    expect(press('week 2.html')).toBe(false)
    expect(openNew!({ url: new URL('notes.md', PAGE).href })).toEqual({ action: 'deny' })
    expect(outside.mock.calls).toEqual([['https://bakery.example/']])
    expect(beside.mock.calls).toEqual([
      ['doc_1', '/Users/ada/my bakery/more.html'],
      ['doc_1', '/Users/ada/my bakery/price list.pdf'],
      ['doc_1', '/Users/ada/my bakery/week 2.html'],
      ['doc_1', '/Users/ada/my bakery/notes.md'],
    ])
  })

  it('keeps the window’s own policy off the page, which is not its document', () => {
    let listen: Parameters<Parameters<typeof installCspHeaders>[0]['onHeadersReceived']>[0]
    installCspHeaders({ onHeadersReceived: (take) => (listen = take) }, rendererCsp())
    const sent = vi.fn()
    listen!({ url: PAGE, responseHeaders: {} }, sent)
    listen!({ url: 'file:///index.html', responseHeaders: {} }, sent)
    expect(sent.mock.calls.map(([answer]) => Object.keys(answer.responseHeaders ?? {}))).toEqual([
      [],
      ['Content-Security-Policy'],
    ])
  })
})
