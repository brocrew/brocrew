import type { BrowserWindow, Session, WebContents } from 'electron'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { installPageProtocol, PAGE_SCHEME_PRIVILEGES } from '../src/main/page-protocol'
import {
  installNavigationGuard,
  permitsSubframe,
  pressesWithoutAMouse,
  refusePermissionsToPages,
} from '../src/main/window-navigation'
import {
  CSP_HEADER,
  installCspHeaders,
  PDF_VIEWER_ORIGIN,
  rendererCsp,
} from '../src/shared/content-security-policy'
import { isPageUrl, mayStandBeside, pageUrl } from '../src/shared/page-url'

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
    expect(await get(new URL('shop.png', PAGE).href)).toEqual([
      200,
      'application/octet-stream',
      'png',
    ])
    expect(await get(new URL('../look/style.css?v=2', PAGE).href)).toEqual([
      200,
      'text/css; charset=utf-8',
      'h1{}',
    ])
    expect(read.mock.calls.map(([document]) => document)).toEqual(['doc_1', 'doc_1', 'doc_1'])
  })

  it('sends its policy with it: its buttons work, and it neither fetches nor sends', async () => {
    const { header } = door({ '/Users/ada/my bakery/home.html': '<h1>Bakery</h1>' })
    expect(await header(PAGE, CSP_HEADER)).toBe(
      "sandbox allow-scripts allow-forms allow-popups allow-popups-to-escape-sandbox; frame-src 'none'; object-src 'none'; script-src brocrew-page: 'unsafe-inline' 'unsafe-eval'; connect-src 'none'",
    )
    // Only a script file runs as one, whatever a page calls it.
    expect(await header(PAGE, 'X-Content-Type-Options')).toBe('nosniff')
    // Its fonts: the sandbox leaves it no origin of its own.
    expect(await header(PAGE, 'Access-Control-Allow-Origin')).toBe('*')
    expect(PAGE_SCHEME_PRIVILEGES.privileges.corsEnabled).toBe(true)
  })

  it('gives it a script from its own folder only, and anything else from where it is', () => {
    const beside = (file: string, page = '/Users/ada/my bakery/home.html') =>
      mayStandBeside(page, file)
    expect(beside('/Users/ada/my bakery/tabs.js')).toBe(true)
    expect(beside('/Users/ada/my bakery/lib/tabs.mjs')).toBe(true)
    expect(beside('/Users/ada/my bakery 2/keys.js')).toBe(false)
    expect(beside('/Users/ada/my bakery/../keys.JS')).toBe(false)
    expect(beside('/Users/ada/look/style.css')).toBe(true)
    expect(beside('C:/bakery/tabs.js', 'C:\\bakery\\home.html')).toBe(true)
    expect(beside('C:/keys.js', 'C:\\bakery\\home.html')).toBe(false)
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

  /** The window as the app guards it, showing the page. */
  function theWindow() {
    const listeners = new Map<string, (details: object, input?: object) => void>()
    let openNew: ((asked: { url: string }) => object) | undefined
    const frames = [{ url: PAGE }]
    const mainFrame = { frames }
    const contents = {
      mainFrame,
      focusedFrame: frames[0] as object,
      on: (event: string, take: (details: object) => void) => listeners.set(event, take),
      setWindowOpenHandler: (take: typeof openNew) => (openNew = take),
    }
    const outside = vi.fn()
    const beside = vi.fn<(document: string, path: string) => boolean>().mockReturnValue(false)
    const says = new Map<number | string, (what: Buffer) => void>()
    const hook = (what: number, take: (said: Buffer) => void) => says.set(what, take)
    const ipc = { on: (channel: string, take: () => void) => says.set(channel, take) }
    const browser = { hookWindowMessage: hook, webContents: { ipc } } as unknown as BrowserWindow
    installNavigationGuard(
      contents as unknown as WebContents,
      OURS,
      outside,
      beside,
      pressesWithoutAMouse(browser, true),
    )
    /** Windows tells of a finger with 0x0246 in the low half, and its number in the high one. */
    const windowsSays = (what: number) => {
      const said = Buffer.alloc(8)
      said.writeUInt32LE(what)
      says.get(0x0210)!(said)
    }
    const click = () => says.get('app:pressed')!(Buffer.alloc(0))
    const window = { url: 'file:///index.html', parent: null }
    /** The page goes somewhere, by itself; true where it is stopped. */
    const go = (href: string, from = PAGE): boolean => {
      const preventDefault = vi.fn()
      const url = new URL(href, PAGE).href
      const frame = { url: from, parent: window }
      listeners.get('will-frame-navigate')!({ url, frame, isMainFrame: false, preventDefault })
      return preventDefault.mock.calls.length > 0
    }
    const mouse = () => listeners.get('before-mouse-event')!({}, { type: 'mouseUp' })
    const key = (name: string) =>
      listeners.get('before-input-event')!({}, { type: 'keyDown', key: name })
    const press = (href: string, from = PAGE): boolean => {
      mouse()
      return go(href, from)
    }
    return {
      frames,
      typeBesideThePage: () => (contents.focusedFrame = mainFrame),
      outside,
      beside,
      go,
      press,
      mouse,
      key,
      click,
      windowsSays,
      open: (url: string) => openNew!({ url }),
    }
  }

  afterEach(() => vi.useRealTimers())

  it('opens nothing the page asks for by itself, and one thing for each press', () => {
    vi.useFakeTimers()
    const { outside, beside, go, press, mouse, key, open, frames, typeBesideThePage } = theWindow()
    const oven = 'https://oven.example/'
    expect([go(oven), go('more.html'), open(oven)]).toEqual([true, true, { action: 'deny' }])
    // The press that opened the page itself.
    mouse()
    go(PAGE, '')
    open(oven)
    mouse()
    vi.advanceTimersByTime(5_000)
    open(oven)
    key('a')
    open(oven)
    expect([outside, beside].flatMap((opens) => opens.mock.calls)).toEqual([])
    press(oven)
    open(oven)
    expect(outside).toHaveBeenCalledTimes(1)
    key('Enter')
    open(oven)
    expect(outside).toHaveBeenCalledTimes(2)
    // A space typed in a message is no press in the page.
    typeBesideThePage()
    key(' ')
    open(oven)
    expect(outside).toHaveBeenCalledTimes(2)
    // With no page showing, whatever asks is the app.
    frames.length = 0
    open(oven)
    expect(outside).toHaveBeenCalledTimes(3)
  })

  it('takes a finger on Windows, and a click in the window itself, for a press', () => {
    const { outside, open, click, windowsSays } = theWindow()
    const oven = 'https://oven.example/'
    windowsSays(0x0001)
    open(oven)
    expect(outside).not.toHaveBeenCalled()
    for (const press of [() => windowsSays(0x0002_0246), click]) {
      press()
      open(oven)
      open(oven)
    }
    expect(outside).toHaveBeenCalledTimes(2)
  })

  it('lets a form without an address send the page to itself', () => {
    const { beside, go } = theWindow()
    expect([go('?bread=2'), go('home.html')]).toEqual([false, false])
    expect(beside).not.toHaveBeenCalled()
  })

  it('keeps the page when a link in it is pressed, and hands on the page or file it leads to', () => {
    const { outside, beside, press, mouse, open } = theWindow()
    expect([press(PAGE, ''), press(PAGE, 'about:blank')]).toEqual([false, false])
    expect([press('more.html'), press('price%20list.pdf')]).toEqual([true, true])
    expect(press('https://bakery.example/')).toBe(true)
    // A page on a server, which nothing else can show.
    beside.mockReturnValueOnce(true)
    expect(press('week 2.html')).toBe(false)
    mouse()
    expect(open(new URL('notes.md', PAGE).href)).toEqual({ action: 'deny' })
    expect(outside.mock.calls).toEqual([['https://bakery.example/']])
    expect(beside.mock.calls).toEqual([
      ['doc_1', '/Users/ada/my bakery/more.html'],
      ['doc_1', '/Users/ada/my bakery/price list.pdf'],
      ['doc_1', '/Users/ada/my bakery/week 2.html'],
      ['doc_1', '/Users/ada/my bakery/notes.md'],
    ])
  })

  it('lets the window and the PDF viewer ask for a permission, and no page or frame of a page', () => {
    type Asked = Parameters<Session['setPermissionRequestHandler']>[0]
    let asked!: NonNullable<Asked>
    const session = { setPermissionRequestHandler: (take: typeof asked) => void (asked = take) }
    refusePermissionsToPages(session as unknown as Session)
    const may = (requestingUrl: string, isMainFrame = false) => {
      const answer = vi.fn()
      asked({} as WebContents, 'notifications', answer, { requestingUrl, isMainFrame })
      return answer.mock.calls
    }
    expect(may('file:///index.html', true)).toEqual([[true]])
    expect(may(`${PDF_VIEWER_ORIGIN}/index.html`)).toEqual([[true]])
    for (const url of [PAGE, 'about:srcdoc', 'about:blank', '']) expect(may(url)).toEqual([[false]])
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
