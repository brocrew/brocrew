import { afterEach, describe, expect, it, vi } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import ConversationPane from '../../src/renderer/src/components/ConversationPane.vue'
import RecoveryApp from '../../src/renderer/src/components/RecoveryApp.vue'
import type { HistoryEvent } from '../../src/shared/recovery'
import { mount, paneProps, permission, record, unmountAll, type Mounted } from './harness'
import {
  CONVERSATIONS,
  fakeRecoveryBridge,
  HISTORY_ONLY,
  type FakeRecoveryBridge,
  type RecoveryScript,
} from './recovery-fake'
import {
  HERE,
  FILE_MANAGER,
  said,
  typed,
  found,
  installMain,
  settle,
  tick,
  transcript,
  controls,
  controlFor,
  textOf,
  textFor,
  copyFor,
} from './message-path-world'

/**
 * A path a message names becomes a control once main says it is there: the main control opens it
 * (main decides whether that means opening or showing), the second always shows it, and a press
 * sends the conversation and the text as written, never a path.
 */

afterEach(() => {
  unmountAll()
  delete (window as unknown as { api?: unknown }).api
})

describe('a path main found becomes a control', () => {
  it('links Application Support in prose and inline code without swallowing the sentence', async () => {
    const path = '/Users/fictional/Library/Application Support/BroBot/my report.md'
    const main = installMain({ existing: [path] })
    const text = `See ${path} for details. Then \`${path}\` again.`
    const { view } = await transcript([said(text)])
    const links = controls(view)
    expect(links).toHaveLength(2)
    const texts = view.all('message-path-text')
    expect(texts.map((one) => one.textContent)).toEqual([path, path])
    expect(texts.every((one) => one.title === path)).toBe(true)
    expect(view.q('assistant-markdown').textContent?.trim()).toBe(text.replaceAll('`', ''))
    expect(view.q('assistant-markdown').querySelector('code .message-path-text')?.textContent).toBe(
      path,
    )
    links[0]!.click()
    await settle()
    expect(main.opens).toEqual([{ sessionId: 'sess_1', text: path }])
    expect(main.reveals).toEqual([])
    expect(main.asks).toHaveLength(1)
    expect(main.asks[0]!.texts).toContain(path)
    expect(main.asks[0]!.texts.length).toBeLessThanOrEqual(50)
  })

  it('keeps two spaced paths on one line, leaves missing paths plain and preserves Windows text', async () => {
    const first = '/Users/fictional/Library/Application Support/BroBot/first.md'
    const second = 'C:\\Users\\First Last\\Documents\\second report.md'
    const missing = '/tmp/No Such Folder/missing.md'
    installMain({ existing: [first, second] })
    const text = `Read ${first} and \`${second}\` for details; missing ${missing}.`
    const { view } = await transcript([said(text)])
    expect(controls(view).map((button) => button.dataset.messagePath)).toEqual([first, second])
    expect(controlFor(view, missing)).toBeUndefined()
    expect(view.q('assistant-markdown').textContent?.trim()).toBe(text.replaceAll('`', ''))
  })

  it('keeps candidate IPC bounded for a burst of spaced names', async () => {
    const paths = Array.from({ length: 80 }, (_, i) => `/tmp/Some Folder/report${i}.md`)
    const main = installMain({ existing: paths })
    await transcript([said(paths.join('\n'))])
    expect(main.asks).toHaveLength(1)
    expect(main.asks[0]!.texts).toHaveLength(50)
    expect(main.asks[0]!.texts.every((text) => text.length <= 1024)).toBe(true)
    tick.value += 1
    await settle()
    expect(main.asks).toHaveLength(1)
  })

  it('keeps a long complete spelling after the prefix slots fill with filename-like prose', async () => {
    const path = '/tmp/one two three four five six seven eight/report.md'
    const after = ` and ${Array.from({ length: 20 }, (_, i) => `README${i}.md`).join(' ')}.`
    const main = installMain({ existing: [path] })
    const { view } = await transcript([said(`See ${path}${after}`)])
    expect(main.asks[0]!.texts).toContain(path)
    expect(view.all('message-path-text').map((one) => one.textContent)).toEqual([path])
    expect(view.q('assistant-markdown').textContent?.trim()).toBe(`See ${path}${after}`)
  })
  it('draws the path as written, with the full path in its hover', async () => {
    installMain()
    const { view } = await transcript([said('The message is in projects/x/report.md now.')])
    const control = controlFor(view, 'projects/x/report.md')
    expect(control, 'the found path drew no control').toBeDefined()
    expect(textOf(control!).textContent).toBe('projects/x/report.md')
    expect(textOf(control!).title).toBe(`${HERE}/projects/x/report.md`)
    expect(control!.type).toBe('button')
    // The sentence reads as it did: the full stop stays after the control.
    expect(view.q('assistant-markdown').textContent?.trim()).toBe(
      'The message is in projects/x/report.md now.',
    )
  })

  it('leaves a path main did not find as plain text', async () => {
    installMain({ missing: ['gone/missing.md'] })
    const { view } = await transcript([said('Read projects/x/report.md and gone/missing.md.')])
    expect(controlFor(view, 'gone/missing.md')).toBeUndefined()
    expect(view.q('assistant-markdown').textContent).toContain('gone/missing.md.')
    // The control for the found one beside it shows the missing one was asked about and refused.
    expect(controlFor(view, 'projects/x/report.md')).toBeDefined()
  })

  it('draws plain text, and asks nothing, where the bridge does not carry the calls', async () => {
    ;(window as unknown as { api?: unknown }).api = { runtime: {} }
    const { view } = await transcript([said('Read projects/x/report.md'), typed('see src/a.ts')])
    expect(controls(view)).toHaveLength(0)
    expect(view.q('assistant-markdown').textContent?.trim()).toBe('Read projects/x/report.md')
    expect(view.q('user-message').textContent).toBe('see src/a.ts')
  })

  it("draws the person's own message the same way, with its words unchanged", async () => {
    installMain()
    const { view } = await transcript([typed('Where is projects/x/report.md?')])
    expect(controlFor(view, 'projects/x/report.md')).toBeDefined()
    expect(view.q('user-message').textContent).toBe('Where is projects/x/report.md?')
  })

  it("marks a path in a permission card's scope", async () => {
    installMain()
    const { view } = await transcript([permission('req_1')])
    const control = controlFor(view, '/work')
    expect(control, 'the scope folder drew no control').toBeDefined()
    expect(view.q('permission-card').contains(control!)).toBe(true)
  })
})

describe('asking main', () => {
  it('🔴 a file made after its approval was asked opens from the answer that names it', async () => {
    const missing = ['lists/shopping.txt']
    const main = installMain({ missing })
    const { view, add } = await transcript([
      { ...permission('req_1'), detail: 'printf Milk > lists/shopping.txt' } as never,
    ])
    expect(main.asks[0]!.texts).toContain('lists/shopping.txt')
    expect(controlFor(view, 'lists/shopping.txt')).toBeUndefined()

    missing.length = 0
    await add(said('The list is in lists/shopping.txt.'))
    view.q('assistant-message').querySelector<HTMLElement>('[data-cy="message-path"]')!.click()
    expect(main.opens).toEqual([{ sessionId: 'sess_1', text: 'lists/shopping.txt' }])

    // Found once, it is not asked about again.
    await add(said('Milk is in lists/shopping.txt.'))
    expect(main.asks).toHaveLength(2)
  })

  it('🔴 a file named without its folder opens from the agent’s own words, not from others’', async () => {
    const main = installMain()
    const { view } = await transcript([
      typed('Is it in report.md?'),
      {
        type: 'user_turn',
        attribution: 'app_authored',
        relayedFrom: 'bakery-reviewer',
        text: 'I wrote report.md in my own folder.',
      } as never,
      said('The list is in shopping.txt.'),
    ])
    expect(main.asks.flatMap((ask) => ask.texts)).toEqual(['shopping.txt'])
    controlFor(view, 'shopping.txt')!.click()
    expect(main.opens).toEqual([{ sessionId: 'sess_1', text: 'shopping.txt' }])
    expect(textFor(view, 'shopping.txt')!.title).toBe(`${HERE}/shopping.txt`)
    expect(view.q('assistant-markdown').innerText.match(/The list is in/g)).toHaveLength(1)
  })

  it('asks once per message with the sessionId, and not again when the message redraws', async () => {
    const main = installMain()
    const { view, add } = await transcript([
      typed('see src/a.ts'),
      said('Done in src/b.ts and `src/c.ts`.'),
    ])
    expect(main.asks).toEqual([
      { sessionId: 'sess_1', texts: ['src/a.ts'] },
      { sessionId: 'sess_1', texts: ['src/b.ts', 'src/c.ts'] },
    ])
    tick.value += 1
    await settle()
    tick.value += 1
    await settle()
    // A real wait too, so an ask put off to a timer would have landed by now.
    await new Promise((done) => setTimeout(done, 100))
    await settle()
    expect(view.all('assistant-author').map((el) => el.textContent)).toEqual([
      `Agent ${tick.value}`,
    ])
    expect(main.asks).toHaveLength(2)
    // A new message with a new path is asked about, so the count above can move.
    await add(said('And src/d.ts.'))
    expect(main.asks).toHaveLength(3)
    expect(main.asks[2]).toEqual({ sessionId: 'sess_1', texts: ['src/d.ts'] })
  })

  it('does not ask about, or mark, a path in a fenced block or a link', async () => {
    const main = installMain()
    const { view } = await transcript([
      said(
        '```\ncat inside/fence.md\n```\n[inside/link.md](https://example.com/x)\nbut src/out.md',
      ),
    ])
    const texts = main.asks.flatMap((ask) => ask.texts)
    expect(texts).toEqual(['src/out.md'])
    expect(view.q('assistant-markdown').querySelector('pre button')).toBeNull()
    expect(view.q('assistant-markdown').querySelector('a button')).toBeNull()
    expect(controlFor(view, 'src/out.md')).toBeDefined()
  })
})

describe('the path and its two icons', () => {
  it('Open asks main to open the text as written, in this conversation', async () => {
    const main = installMain()
    const { view } = await transcript([said('See projects/x/report.md')])
    controlFor(view, 'projects/x/report.md')!.click()
    await settle()
    expect(main.opens).toEqual([{ sessionId: 'sess_1', text: 'projects/x/report.md' }])
    expect(main.reveals).toEqual([])
    expect(view.all('message-path-failure')).toHaveLength(0)
  })

  it('the path itself reads as a link and does what Open does', async () => {
    const main = installMain()
    const { view } = await transcript([said('See projects/x/report.md')])
    const text = textFor(view, 'projects/x/report.md')!
    const { color, cursor, textDecorationLine } = getComputedStyle(text)
    expect(color).not.toBe(getComputedStyle(view.q('assistant-markdown')).color)
    expect([cursor, textDecorationLine]).toEqual(['pointer', 'underline'])
    text.click()
    await settle()
    expect(main.opens).toEqual([{ sessionId: 'sess_1', text: 'projects/x/report.md' }])
    expect(main.reveals).toEqual([])
  })

  it('Copy writes the resolved absolute path, then says Copied on the icon', async () => {
    const main = installMain()
    const written = vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue()
    try {
      const { view } = await transcript([said('See projects/x/report.md')])
      const copy = copyFor(view, 'projects/x/report.md')
      expect(copy.getAttribute('aria-label')).toBe('Copy path')
      expect(copy.title).toBe('Copy path')
      copy.querySelector('svg')!.dispatchEvent(new MouseEvent('click', { bubbles: true }))
      await settle()
      expect(written).toHaveBeenCalledWith(`${HERE}/projects/x/report.md`)
      expect(copy.getAttribute('aria-label')).toBe('Copied')
      expect(copy.querySelector('use')!.getAttribute('href')).toBe('#i-check')
      expect(main.opens).toEqual([])
    } finally {
      written.mockRestore()
    }
  })

  it.each<[string, string, boolean?]>([
    ['./notes.md', '/Users/someone/work/notes.md'],
    ['~/notes.md', '/Users/someone/notes.md'],
    ['C:\\Work\\notes.md', 'C:\\Resolved Work\\notes.md'],
    ['projects/x/report.md', `${HERE}/projects/x/report.md`, true],
  ])(
    'copies the resolved path and opens the original %s once each',
    async (text, absolute, isPermission) => {
      const main = installMain({ existing: [text], resolved: { [text]: absolute } })
      const written = vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue()
      try {
        const request = isPermission
          ? { ...permission('req_1'), action: `Read **${text}**` }
          : typed(`Read ${text}`)
        const { view } = await transcript([request])
        expect(textFor(view, text)?.textContent).toBe(text)
        copyFor(view, text).click()
        await settle()
        controlFor(view, text)!.click()
        await settle()
        expect({ copies: written.mock.calls, opens: main.opens }).toEqual({
          copies: [[absolute]],
          opens: [{ sessionId: 'sess_1', text }],
        })
      } finally {
        written.mockRestore()
      }
    },
  )

  it('keeps Copied for its whole time after a second copy, then puts Copy back', async () => {
    installMain()
    const written = vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue()
    const { view } = await transcript([said('See projects/x/report.md')])
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    try {
      const copy = copyFor(view, 'projects/x/report.md')
      copy.click()
      await settle()
      vi.advanceTimersByTime(1000)
      copy.click()
      await settle()
      // Past the first copy's 1600 ms, inside the second's.
      vi.advanceTimersByTime(700)
      expect(copy.getAttribute('aria-label')).toBe('Copied')
      expect(copy.querySelector('use')!.getAttribute('href')).toBe('#i-check')
      vi.advanceTimersByTime(1000)
      expect(copy.getAttribute('aria-label')).toBe('Copy path')
      expect(copy.title).toBe('Copy path')
      expect(copy.querySelector('use')!.getAttribute('href')).toBe('#i-copy')
      expect(written).toHaveBeenCalledTimes(2)
    } finally {
      vi.useRealTimers()
      written.mockRestore()
    }
  })

  it('says what to do when the clipboard refuses the copy', async () => {
    installMain()
    const written = vi.spyOn(navigator.clipboard, 'writeText').mockRejectedValue(new Error('no'))
    try {
      const { view } = await transcript([said('See projects/x/report.md')])
      copyFor(view, 'projects/x/report.md').click()
      await settle()
      expect(view.q('message-path-failure').textContent?.trim()).toBe(
        "That path didn't copy. Select its text and copy it instead.",
      )
    } finally {
      written.mockRestore()
    }
  })

  it('a click on the glyph inside Open lands on it', async () => {
    const main = installMain()
    const { view } = await transcript([said('See projects/x/report.md')])
    const icon = controlFor(view, 'projects/x/report.md')!.querySelector('svg')!
    icon.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    await settle()
    expect(main.opens).toHaveLength(1)
  })

  it('Tab reaches the path, then Copy, and Enter presses them', async () => {
    const main = installMain()
    const written = vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue()
    try {
      const { view } = await transcript([typed('Look at projects/x/report.md')])
      view.q('before').focus()
      await userEvent.tab()
      expect(document.activeElement).toBe(textFor(view, 'projects/x/report.md'))
      await userEvent.keyboard('{Enter}')
      await settle()
      expect(main.opens).toEqual([{ sessionId: 'sess_1', text: 'projects/x/report.md' }])
      await userEvent.tab()
      expect(document.activeElement).toBe(copyFor(view, 'projects/x/report.md'))
      await userEvent.keyboard('{Enter}')
      await settle()
      expect(written).toHaveBeenCalledWith(`${HERE}/projects/x/report.md`)
      // Open does what the path does, so the keyboard and a screen reader meet it once.
      const open = controlFor(view, 'projects/x/report.md')!
      expect([open.tabIndex, open.getAttribute('aria-hidden')]).toEqual([-1, 'true'])
      expect(main.opens).toHaveLength(1)
    } finally {
      written.mockRestore()
    }
  })

  it('names Open "Open file" where main opens it, and "Show in" the file manager where it only shows', async () => {
    installMain()
    const { view } = await transcript([said('Read projects/x/report.md, then run bin/go.command')])
    const opens = controlFor(view, 'projects/x/report.md')!
    expect(opens.getAttribute('aria-label')).toBe('Open file')
    expect(opens.title).toBe('Open file')
    const shows = controlFor(view, 'bin/go.command')!
    expect(shows.getAttribute('aria-label')).toBe(`Show in ${FILE_MANAGER}`)
    expect(shows.title).toBe(`Show in ${FILE_MANAGER}`)
  })

  it('a press on a path that is gone says so, and what to do', async () => {
    installMain({ opened: { ok: false, reason: 'gone' } })
    const { view } = await transcript([said('See projects/x/report.md')])
    expect(view.all('message-path-failure')).toHaveLength(0)
    controlFor(view, 'projects/x/report.md')!.click()
    await settle()
    expect(view.q('message-path-failure').textContent?.trim()).toBe(
      'That file is gone. Ask the agent where it is.',
    )
  })
})

describe('through the conversation pane', () => {
  it('the pane hands its own conversation to the presses', async () => {
    const main = installMain()
    const view = mount(
      ConversationPane,
      paneProps({ record: record([said('See projects/x/report.md')], 'sess_pane') }),
      { width: 1200, height: 808 },
    )
    await settle()
    expect(main.asks).toEqual([{ sessionId: 'sess_pane', texts: ['projects/x/report.md'] }])
    controlFor(view, 'projects/x/report.md')!.click()
    await settle()
    expect(main.opens).toEqual([{ sessionId: 'sess_pane', text: 'projects/x/report.md' }])
  })
})

describe('a pane with a panel', () => {
  /** The pane, whose agent names `text`; main reads it for the panel under `doc_1`. */
  async function pane(text: string, did: 'opened' | 'panel' = 'panel') {
    const main = installMain({
      opened: did === 'panel' ? { ok: true, did, resourceId: 'doc_1' } : { ok: true, did },
    })
    const read = vi.fn(async (resourceId: string) => ({
      ok: true as const,
      resourceId,
      name: 'report.md',
      path: `${HERE}/${text}`,
      form: 'markdown' as const,
      text: 'What the report says',
      bytes: 20,
    }))
    const props = paneProps({ record: record([said(`See ${text}.`)]), onReadResource: read })
    const view = mount(ConversationPane, props, { width: 1200, height: 800 })
    await settle()
    return { main, view, read }
  }

  it('shows a file in it from its name, and Open still opens the file itself', async () => {
    const { main, view } = await pane('projects/x/report.md')
    const open = controlFor(view, 'projects/x/report.md')!
    textOf(open).click()
    await expect.poll(() => view.all('panel-preview').length).toBe(1)
    expect(view.q('panel-preview').textContent).toContain('What the report says')
    expect(main.opens.at(-1)).toMatchObject({ text: 'projects/x/report.md', panel: true })
    // The two differ, so each is a stop of its own for the keyboard.
    expect([open.tabIndex, open.hasAttribute('aria-hidden')]).toEqual([0, false])
    open.click()
    await settle()
    expect(main.opens.at(-1)).not.toHaveProperty('panel')
  })

  it('leaves a file it has no preview of to its own app, with one stop for both', async () => {
    const { main, view, read } = await pane('projects/x/plan.docx', 'opened')
    const open = controlFor(view, 'projects/x/plan.docx')!
    expect([open.tabIndex, open.getAttribute('aria-hidden')]).toEqual([-1, 'true'])
    textOf(open).click()
    await settle()
    expect(main.opens).toHaveLength(1)
    expect(read).not.toHaveBeenCalled()
    expect(view.all('panel-preview')).toHaveLength(0)
  })
})

describe('the recovery window', () => {
  const events: readonly HistoryEvent[] = [
    { event: said('The draft is in projects/x/report.md'), at: Date.parse('2026-09-01T10:00:00Z') },
  ]

  async function history(
    over: Partial<RecoveryScript> = {},
  ): Promise<{ view: Mounted; bridge: FakeRecoveryBridge }> {
    const bridge = fakeRecoveryBridge({
      verdict: HISTORY_ONLY,
      conversations: CONVERSATIONS,
      transcripts: { 'conv-header': events },
      ...over,
    })
    const view = mount(RecoveryApp, { bridge }, { width: 1200, height: 800 })
    await settle()
    view.all('recovery-conversation')[1]!.click()
    await settle()
    return { view, bridge }
  }

  it('only ever shows a path, in words that say so', async () => {
    const { view, bridge } = await history({
      paths: (ask) => ask.texts.map((text) => found(text, { opens: false })),
    })
    expect(bridge.pathAsks).toEqual([{ sessionId: 'conv-header', texts: ['projects/x/report.md'] }])
    const control = controlFor(view, 'projects/x/report.md')
    expect(control, 'the found path drew no control').toBeDefined()
    expect(control!.getAttribute('aria-label')).toBe(`Show in ${FILE_MANAGER}`)
    control!.click()
    await settle()
    expect(bridge.pathsShown).toEqual([{ sessionId: 'conv-header', text: 'projects/x/report.md' }])
  })

  it('is named Show even where main would say a file opens', async () => {
    // Planted: this window has no open call, so an `opens: true` cannot make it one.
    const { view } = await history({ paths: (ask) => ask.texts.map((text) => found(text)) })
    expect(controlFor(view, 'projects/x/report.md')!.getAttribute('aria-label')).toBe(
      `Show in ${FILE_MANAGER}`,
    )
  })

  it('draws plain text, and no error, when main refuses to read the copy', async () => {
    const { view, bridge } = await history({
      pathsError: new Error('There is no restored copy to read now.'),
    })
    expect(bridge.pathAsks).toHaveLength(1)
    expect(view.host.textContent).toContain('The draft is in projects/x/report.md')
    expect(controls(view)).toHaveLength(0)
    expect(view.all('message-path-failure')).toHaveLength(0)
    expect(view.host.textContent).not.toContain('There is no restored copy')
  })
})

describe('a link to a file on this computer offers the same controls as a path in the text', () => {
  /** The link a fictional agent wrote, and the destination it names, exactly as written. */
  const link = (label: string, destination: string): string => `See [${label}](${destination}).`
  const anchors = (view: Mounted): HTMLAnchorElement[] => [
    ...view.q('assistant-markdown').querySelectorAll<HTMLAnchorElement>('a[href]'),
  ]
  const previousPlatform = Object.getOwnPropertyDescriptor(navigator, 'platform')
  afterEach(() => {
    if (previousPlatform) Object.defineProperty(navigator, 'platform', previousPlatform)
    else Reflect.deleteProperty(navigator, 'platform')
  })
  function onPlatform(value: string): void {
    Object.defineProperty(navigator, 'platform', { value, configurable: true })
  }

  async function capture(view: Mounted, name: string): Promise<void> {
    const phase = import.meta.env.VITE_W4454_CAPTURE
    if (phase) {
      const target = view.q('assistant-markdown').querySelector<HTMLElement>('button, a')!
      const original = { width: window.innerWidth, height: window.innerHeight }
      try {
        await page.viewport(1200, 800)
        await userEvent.hover(target)
        console.info(
          'file-link-hover',
          JSON.stringify({
            phase,
            name,
            title: target.title,
            href: target.getAttribute('href'),
            text: target.textContent,
          }),
        )
        await page.screenshot({
          element: view.q('assistant-markdown'),
          path: `__screenshots__/file-link-${phase}-${name}.png`,
        })
      } finally {
        await page.viewport(original.width, original.height)
      }
    }
  }

  describe('on Windows', () => {
    function onWindows(): void {
      onPlatform('Win32')
    }

    it('keeps a drive path whole, backslashes and `\\@` included, and opens it by its destination', async () => {
      onWindows()
      const path = 'C:\\Users\\fictional\\AppData\\Roaming\\@brobot2\\desktop\\out\\app.apk'
      const main = installMain({ existing: [path] })
      const { view } = await transcript([said(link('The app, version 1.2.3', path))])
      await capture(view, 'windows')
      expect(main.asks.flatMap((ask) => ask.texts)).toContain(path)
      const control = controlFor(view, path)
      expect(control, 'the link drew no control').toBeDefined()
      expect(textOf(control!).textContent).toBe('The app, version 1.2.3')
      expect(textOf(control!).title).toBe(path)
      expect(control!.getAttribute('data-opens')).toBe('false')
      expect(view.q('assistant-markdown').textContent).toContain('The app, version 1.2.3')
      expect(control!.getAttribute('aria-label')).toBe('Show in Explorer')
      expect(anchors(view)).toHaveLength(0)
      control!.click()
      await settle()
      expect(main.opens).toEqual([{ sessionId: 'sess_1', text: path }])
    })

    it('copies a drive path with its backslashes, never as %5C', async () => {
      onWindows()
      const path = 'C:\\Users\\fictional\\AppData\\Roaming\\@brobot2\\desktop\\out\\app.apk'
      installMain({ existing: [path] })
      const written = vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue()
      try {
        const { view } = await transcript([said(link('The app', path))])
        copyFor(view, path).click()
        await settle()
        expect(written).toHaveBeenCalledWith(path)
        expect(written.mock.calls[0]![0]).not.toContain('%5C')
      } finally {
        written.mockRestore()
      }
    })

    it('keeps `\\_` and spaces in an angle-bracketed destination', async () => {
      onWindows()
      const path = 'C:\\Users\\fictional\\My Files\\a\\_b\\notes.md'
      installMain({ existing: [path] })
      const { view } = await transcript([said(link('notes', `<${path}>`))])
      expect(textFor(view, path)?.textContent).toBe('notes')
      expect(textFor(view, path)?.title).toBe(path)
      expect(controlFor(view, path)?.getAttribute('aria-label')).toBe('Open file')
    })

    it('takes a forward-slash drive path the same way', async () => {
      onWindows()
      const path = 'C:/Users/fictional/out/report.md'
      const absolute = 'C:\\Users\\fictional\\out\\report.md'
      const main = installMain({ existing: [path], resolved: { [path]: absolute } })
      const { view } = await transcript([said(link('the report', path))])
      expect(textFor(view, path)?.textContent).toBe('the report')
      expect(textFor(view, path)?.title).toBe(absolute)
      controlFor(view, path)!.click()
      await settle()
      expect(main.opens).toEqual([{ sessionId: 'sess_1', text: path }])
    })

    it('draws a share with Copy and a disabled Open that says why: main opens no share', async () => {
      onWindows()
      const path = '\\\\fileserver\\team\\out\\report.md'
      const main = installMain()
      const written = vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue()
      try {
        const { view } = await transcript([said(link('the report', path))])
        expect(main.asks.flatMap((ask) => ask.texts)).not.toContain(path)
        expect(controls(view)).toHaveLength(0)
        expect(anchors(view)).toHaveLength(0)
        const share = view.q('message-path-network')
        const text = share
          .closest('.message-path')!
          .querySelector<HTMLElement>('.message-path-text, .message-path-label')!
        expect(text.textContent).toBe('the report')
        expect(text.title).toBe(path)
        expect(share.getAttribute('aria-disabled')).toBe('true')
        expect(share.title).toBe("Network paths can't be opened here.")
        share.click()
        text.click()
        await settle()
        expect(main.opens).toEqual([])
        expect(main.reveals).toEqual([])
        share
          .closest('.message-path')!
          .querySelector<HTMLButtonElement>('[data-cy="message-path-copy"]')!
          .click()
        await settle()
        expect(written).toHaveBeenCalledWith(path)
      } finally {
        written.mockRestore()
      }
    })
  })

  it('on the Mac, a rooted link opens as a path in the text does', async () => {
    onPlatform('MacIntel')
    const path = '/Users/fictional/out/report.md'
    const main = installMain({ existing: [path] })
    const { view } = await transcript([said(link('the report', path))])
    await capture(view, 'mac')
    expect(textFor(view, path)?.textContent).toBe('the report')
    expect(textFor(view, path)?.title).toBe(path)
    expect(controlFor(view, path)?.getAttribute('aria-label')).toBe('Open file')
    controlFor(view, path)!.click()
    await settle()
    expect(main.opens).toEqual([{ sessionId: 'sess_1', text: path }])
  })

  it.each([
    ['the findings board', 'a label that differs from the path'],
    [
      '/Users/fictional/Library/Application Support/app/findings/README.md',
      'a label that is the path',
    ],
  ])('reads %s with %%20 in its destination as the path with spaces (%s)', async (label) => {
    onPlatform('MacIntel')
    const written = '/Users/fictional/Library/Application%20Support/app/findings/README.md'
    const path = '/Users/fictional/Library/Application Support/app/findings/README.md'
    const main = installMain({ existing: [path] })
    const clip = vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue()
    const { view } = await transcript([said(link(label!, written))])
    expect(main.asks.flatMap((ask) => ask.texts)).toEqual([path])
    const control = controlFor(view, path)!
    expect(textOf(control).textContent).toBe(label)
    expect(view.q('assistant-markdown').textContent).not.toContain('%20')
    if (label !== path) expect(view.q('assistant-markdown').textContent).toContain(label)
    copyFor(view, path).click()
    await settle()
    expect(clip).toHaveBeenCalledWith(path)
    control.click()
    await settle()
    expect(main.opens).toEqual([{ sessionId: 'sess_1', text: path }])
  })

  it('keeps a destination that is not valid percent-encoding as written', async () => {
    onPlatform('MacIntel')
    const path = '/Users/fictional/out/100%.md'
    const main = installMain({ existing: [path] })
    const { view } = await transcript([said(link('the report', path))])
    expect(main.asks.flatMap((ask) => ask.texts)).toEqual([path])
    expect(controlFor(view, path)).toBeDefined()
  })

  it.each([
    ['reports/x.md', `${HERE}/reports/x.md`],
    ['./x', `${HERE}/x`],
    ['../x', '/Users/someone/x'],
  ])('keeps the label with main’s resolved destination on hover for %s', async (path, absolute) => {
    onPlatform('MacIntel')
    const main = installMain({ existing: [path!], resolved: { [path!]: absolute! } })
    const { view } = await transcript([said(link('report.pdf', path!))])
    expect(main.asks.flatMap((ask) => ask.texts)).toEqual([path])
    const control = controlFor(view, path!)!
    expect(textOf(control).textContent).toBe('report.pdf')
    expect(textOf(control).title).toBe(absolute)
    expect(view.q('assistant-markdown').textContent).toContain('report.pdf')
    control.click()
    await settle()
    expect(main.opens).toEqual([{ sessionId: 'sess_1', text: path }])
  })

  it('preserves literal percent and escaped HTML characters in a local destination', async () => {
    const path = '/Users/fictional/My Files/100%20 & quoted.md'
    const main = installMain({ existing: [path] })
    const { view } = await transcript([said(link('notes', `<${path}>`))])
    expect(main.asks.flatMap((ask) => ask.texts)).toEqual([path])
    expect(textFor(view, path)?.textContent).toBe('notes')
    expect(textFor(view, path)?.title).toBe(path)
  })

  it.each(['report.md', 'notes/x.md', 'x'])(
    'resolves the explicit relative destination %s',
    async (path) => {
      const absolute = `${HERE}/${path}`
      const main = installMain({ existing: [path], resolved: { [path]: absolute } })
      const { view } = await transcript([said(link('the report', path))])
      expect(main.asks.flatMap((ask) => ask.texts)).toEqual([path])
      expect(textFor(view, path)?.textContent).toBe('the report')
      expect(textFor(view, path)?.title).toBe(absolute)
      controlFor(view, path)!.click()
      await settle()
      expect(main.opens).toEqual([{ sessionId: 'sess_1', text: path }])
    },
  )

  it.each(['report.md', 'x'])(
    'keeps the missing basename %s behind its plain label',
    async (path) => {
      const main = installMain({ missing: [path] })
      const { view } = await transcript([said(link('the report', path))])
      expect(main.asks.flatMap((ask) => ask.texts)).toEqual([path])
      expect(controls(view)).toHaveLength(0)
      expect(anchors(view)).toHaveLength(0)
      expect(view.q('assistant-markdown').textContent?.trim()).toBe('See the report.')
    },
  )

  it('keeps schemes, fragments and empty destinations outside the local route', async () => {
    const main = installMain()
    const { view } = await transcript([
      said(
        '[web](https://example.com/a) [mail](mailto:test@example.com) [anchor](#part) [empty]() [other](custom:thing) [script](javascript:alert(1))',
      ),
    ])
    expect(main.asks).toEqual([])
    expect(controls(view)).toHaveLength(0)
    expect(view.all('message-link-text').map((one) => one.title)).toEqual(['https://example.com/a'])
    expect(anchors(view).map((a) => a.getAttribute('href'))).toEqual([
      'mailto:test@example.com',
      '#part',
      '',
      'custom:thing',
    ])
  })

  it('leaves a name in ordinary prose plain unless such a file is in the folder', async () => {
    const main = installMain({ existing: [] })
    const { view } = await transcript([said('Read report.md and x.')])
    expect(main.asks.map((ask) => ask.texts)).toEqual([['report.md']])
    expect(controls(view)).toHaveLength(0)
    expect(view.q('assistant-markdown').innerText.trim()).toBe('Read report.md and x.')
  })

  it('never turns a known path in the link label into a second target', async () => {
    const label = 'docs/private.md'
    const path = '/tmp/report.md'
    const main = installMain({ existing: [label, path] })
    const { view } = await transcript([said(`${label}; [${label}](${path})`)])
    expect(controls(view)).toHaveLength(2)
    expect(controls(view).filter((one) => one.dataset.messagePath === label)).toHaveLength(1)
    const caption = view.q('assistant-markdown').querySelector('.message-path-label')!
    expect(caption.textContent).toBe(label)
    expect(caption.querySelector('button')).toBeNull()
    controlFor(view, path)!.click()
    await settle()
    expect(main.opens).toEqual([{ sessionId: 'sess_1', text: path }])
  })

  it('preserves rich labels while acting only on their destination', async () => {
    const path = '/tmp/report.md'
    const main = installMain({ existing: [path] })
    const { view } = await transcript([said(`[**report** and \`details\`](${path})`)])
    const caption = view.q('assistant-markdown').querySelector('.message-path-label')!
    expect(caption.querySelector('strong')?.textContent).toBe('report')
    expect(caption.querySelector('code')?.textContent).toBe('details')
    expect(controls(view)).toHaveLength(1)
    controlFor(view, path)!.click()
    await settle()
    expect(main.opens).toEqual([{ sessionId: 'sess_1', text: path }])
  })

  it('keeps an image label complete and outside the single local control', async () => {
    const path = '/tmp/report.md'
    const main = installMain({ existing: [path] })
    const { view } = await transcript([
      said(`Before [![badge](data:image/gif;base64,R0lGODlhAQABAAAAACw=)](${path}) after.`),
    ])
    const body = view.q('assistant-markdown')
    expect(controls(view)).toHaveLength(1)
    expect(anchors(view)).toHaveLength(0)
    expect(body.querySelector('.message-path-label img')?.getAttribute('alt')).toBe('badge')
    expect(body.querySelector('button button, a button, button a')).toBeNull()
    controlFor(view, path)!.click()
    await settle()
    expect(main.opens).toEqual([{ sessionId: 'sess_1', text: path }])
  })

  it.each(['$&', '$`', "$'"])(
    'keeps the literal replacement token %s in the destination and action',
    async (token) => {
      const path = `/Users/fictional/${token}.md`
      const main = installMain({ existing: [path] })
      const { view } = await transcript([said(`Before [document](<${path}>) after.`)])
      const control = controlFor(view, path)
      expect(control).toBeDefined()
      expect(textOf(control!).textContent).toBe('document')
      expect(textOf(control!).title).toBe(path)
      expect(anchors(view)).toHaveLength(0)
      expect(view.q('assistant-markdown').textContent?.trim()).toBe('Before document after.')
      control!.click()
      await settle()
      expect(main.opens).toEqual([{ sessionId: 'sess_1', text: path }])
    },
  )

  it.each(['$&', '$`', "$'"])(
    'keeps a literal replacement token %s in the label without copying surrounding markup',
    async (token) => {
      const path = '/Users/fictional/notes.md'
      const main = installMain({ existing: [path] })
      const label = `document ${token}`
      const sourceLabel = label.replaceAll('`', '\\`')
      const { view } = await transcript([said(`Before [${sourceLabel}](<${path}>) after.`)])
      expect(view.q('assistant-markdown').textContent?.trim()).toBe(`Before ${label} after.`)
      expect(anchors(view)).toHaveLength(0)
      expect(textFor(view, path)?.textContent).toBe(label)
      controlFor(view, path)!.click()
      await settle()
      expect(main.opens).toEqual([{ sessionId: 'sess_1', text: path }])
    },
  )

  it('keeps a missing dollar destination as literal plain text', async () => {
    const path = '/Users/fictional/$&.md'
    const main = installMain({ missing: [path] })
    const { view } = await transcript([said(`Before [document](<${path}>) after.`)])
    expect(view.q('assistant-markdown').textContent?.trim()).toBe('Before document after.')
    expect(controls(view)).toHaveLength(0)
    expect(anchors(view)).toHaveLength(0)
    expect(main.opens).toEqual([])
    expect(main.reveals).toEqual([])
  })

  it('draws a link to a file as plain path text while main has not answered, never as a link', async () => {
    const path = '/tmp/report.md'
    let release!: () => void
    const main = installMain({
      existing: [path],
      held: new Promise<void>((done) => (release = done)),
    })
    const { view } = await transcript([said(`See [the report](${path}).`)])
    expect(main.asks.flatMap((ask) => ask.texts)).toEqual([path])
    const body = view.q('assistant-markdown')
    expect(body.querySelector('a')).toBeNull()
    const pending = body.querySelector<HTMLElement>('.message-path-label')!
    expect(pending.textContent).toBe('the report')
    expect(pending.title).toBe(path)
    expect(pending.getAttribute('aria-label')).toBe(path)
    expect(pending.closest('a, button')).toBeNull()
    expect(getComputedStyle(pending).color).toBe(getComputedStyle(body).color)
    expect(view.all('message-path-copy')).toHaveLength(0)
    expect(controls(view)).toHaveLength(0)
    pending.click()
    await settle()
    expect(main.opens).toEqual([])
    release()
    await settle()
    expect(anchors(view)).toHaveLength(0)
    expect(textFor(view, path)?.textContent).toBe('the report')
    expect(copyFor(view, path)).toBeDefined()
    controlFor(view, path)!.click()
    await settle()
    expect(main.opens).toEqual([{ sessionId: 'sess_1', text: path }])
  })

  it('acts on where the link goes, not on what it says, and shows where it goes', async () => {
    const path = '/Users/fictional/private/keys.txt'
    const main = installMain({ existing: [path] })
    const { view } = await transcript([said(`See [report.pdf](${path} "report.pdf").`)])
    const control = controlFor(view, path)!
    expect(textOf(control).textContent).toBe('report.pdf')
    expect(textOf(control).title).toBe(path)
    expect(controlFor(view, 'report.pdf')).toBeUndefined()
    control.click()
    await settle()
    expect(main.opens).toEqual([{ sessionId: 'sess_1', text: path }])
  })

  it('leaves a missing destination as plain text without a control', async () => {
    const path = '/Users/fictional/gone/report.md'
    installMain({ missing: [path] })
    const { view } = await transcript([said(link('the report', path))])
    expect(controls(view)).toHaveLength(0)
    expect(anchors(view)).toHaveLength(0)
    expect(view.q('assistant-markdown').textContent?.trim()).toBe('See the report.')
    expect(view.q('assistant-markdown').querySelector('span[title]')?.getAttribute('title')).toBe(
      path,
    )
  })

  it('does not ask main about a web link or draw a script link as one', async () => {
    const main = installMain()
    const { view } = await transcript([
      said('See [site](https://example.com/a) and [x](javascript:alert(1)).'),
    ])
    expect(controls(view)).toHaveLength(0)
    expect(main.asks.flatMap((ask) => ask.texts)).not.toContain('https://example.com/a')
    expect(anchors(view)).toHaveLength(0)
    expect(view.all('message-link-text').map((one) => one.textContent)).toEqual(['site'])
  })
})

describe('a web link in a message shows its text, then Copy and Open', () => {
  const url = 'https://docs.example.org/guide?topic=a%20b&page=2#setup'
  const anchors = (view: Mounted): HTMLAnchorElement[] => [
    ...view.q('assistant-markdown').querySelectorAll<HTMLAnchorElement>('a[href]'),
  ]

  it('draws the text with the address on hover, Copy before Open', async () => {
    installMain()
    const { view } = await transcript([said(`Read [the guide](${url}) or ${url}.`)])
    expect(anchors(view)).toHaveLength(0)
    const texts = view.all('message-link-text')
    expect(texts).toHaveLength(2)
    expect(texts[0]!.textContent).toBe('the guide')
    expect(texts.every((one) => one.title === url)).toBe(true)
    const group = texts[0]!.closest('.message-path')!
    const buttons = [...group.querySelectorAll('button')]
    expect(buttons.map((one) => one.getAttribute('aria-label'))).toEqual(['Copy link', 'Open link'])
    expect(buttons.map((one) => one.title)).toEqual(['Copy link', 'Open link'])
  })

  it('copies the exact address, query and fragment included, and says Copied', async () => {
    installMain()
    const written = vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue()
    const { view } = await transcript([said(`Read [the guide](${url}).`)])
    const copy = view.q('message-link-copy') as HTMLButtonElement
    copy.click()
    await settle()
    expect(written).toHaveBeenCalledWith(url)
    expect(copy.getAttribute('aria-label')).toBe('Copied')
  })

  it('says what to do when the clipboard refuses the copy', async () => {
    installMain()
    vi.spyOn(navigator.clipboard, 'writeText').mockRejectedValue(new Error('no'))
    const { view } = await transcript([said(`Read [the guide](${url}).`)])
    ;(view.q('message-link-copy') as HTMLButtonElement).click()
    await settle()
    expect(view.q('message-path-failure').textContent).toBe(
      "That link didn't copy. Select its text and copy it instead.",
    )
  })

  it('opens the address through the window-open route', async () => {
    installMain()
    const opened = vi.spyOn(window, 'open').mockReturnValue(null)
    const { view } = await transcript([said(`Read [the guide](${url}).`)])
    ;(view.q('message-link-open') as HTMLButtonElement).click()
    await settle()
    expect(opened).toHaveBeenCalledWith(url, '_blank', 'noopener')
  })

  it('opens the address from its text, with a click or Enter', async () => {
    installMain()
    const opened = vi.spyOn(window, 'open').mockReturnValue(null)
    opened.mockClear()
    const { view } = await transcript([said(`Read [the **guide**](${url}).`)])
    const text = view.q('message-link-text')
    text.querySelector('strong')!.click()
    expect(opened.mock.calls).toEqual([[url, '_blank', 'noopener']])
    view.q('before').focus()
    await userEvent.tab()
    expect(document.activeElement).toBe(text)
    await userEvent.keyboard('{Enter}')
    expect(opened).toHaveBeenCalledTimes(2)
    const open = view.q('message-link-open')
    expect([open.tabIndex, open.getAttribute('aria-hidden')]).toEqual([-1, 'true'])
  })

  it('draws a linked image as the link text, then Copy and Open', async () => {
    installMain()
    const { view } = await transcript([
      said('[![badge](data:image/gif;base64,R0lGODlhAQABAAAAACw=)](https://site.example.org/)'),
    ])
    expect(anchors(view)).toHaveLength(0)
    expect(view.q('message-link-text').querySelector('img')?.getAttribute('alt')).toBe('badge')
    expect(view.all('message-link-copy')).toHaveLength(1)
    expect(view.all('message-link-open')).toHaveLength(1)
  })
})
