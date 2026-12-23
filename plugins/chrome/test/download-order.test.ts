import fs from 'node:fs'
import path from 'node:path'
import { EventEmitter } from 'node:events'
import { afterEach, expect, it, vi } from 'vitest'
import type { BrowserContext, Page } from 'playwright-core'
import { FakeDownload, harness, removeHarness } from './fakes.js'
import { buildToolDefs, createAgentChromeTools } from '../src/tools/index.js'
import { ChromeBrowser } from '../src/browser/chromeBrowser.js'
import { createKeyedSerializer } from '../src/shared/browser/browser-lease.js'
import { saveDownload, waitForDownload } from '../src/tools/downloads.js'
const fixtures: ReturnType<typeof harness>[] = []
const routedBrowsers: ChromeBrowser[] = []
afterEach(async () => {
  for (const browser of routedBrowsers.splice(0)) await browser.closeAll()
  for (const h of fixtures.splice(0)) {
    await h.browser.close('fern')
    await removeHarness(h)
  }
})
async function setup() {
  const h = harness()
  fixtures.push(h)
  h.profile('fern', { enabled: true })
  const opened = (await h.call('open_tab', { profile: 'fern', url: 'https://fictional.invalid/' }))
    .json as { tabId: string }
  const page = h.browser.pages.get('fern')![0]
  let active = false
  h.browser.captureDownloads = async <T>(_profile: string, _page: Page, fn: () => Promise<T>) => {
    active = true
    try {
      return await fn()
    } finally {
      active = false
    }
  }
  const download = (name: string) => {
    const file = path.join(h.home, name)
    fs.writeFileSync(file, 'fictional bytes')
    return new FakeDownload(name, Buffer.from('fictional bytes'), file)
  }
  return { h, page, tabId: opened.tabId, active: () => active, download }
}
const flush = () => new Promise<void>((resolve) => setImmediate(resolve))
it.each(['close', 'crash'] as const)(
  'releases the download observer when its page emits %s',
  async (event) => {
    const f = await setup()
    const before = Object.fromEntries(
      ['download', 'close', 'crash'].map((name) => [name, f.page.listenerCount(name)]),
    )
    const pending = waitForDownload(f.page as never, 30_000, () => true)
    expect(f.page.listenerCount('download')).toBe(before.download + 1)
    f.page.emit(event)
    await expect(pending).rejects.toThrow('tab closed')
    for (const name of ['download', 'close', 'crash'])
      expect(f.page.listenerCount(name)).toBe(before[name])
  },
)
it('wait_for_download ends at once when its tab closed while the wait was set up', async () => {
  const f = await setup()
  f.h.browser.captureDownloads = async <T>(_profile: string, page: Page, fn: () => Promise<T>) => {
    await page.close()
    return fn()
  }
  await expect(f.h.call('wait_for_download', { tabId: f.tabId, timeoutMs: 3_000 })).rejects.toThrow(
    'the tab closed before its download arrived',
  )
})
it('cancels one private artifact only once when its path wait is revoked', async () => {
  const f = await setup()
  const download = f.download('cancel-once.txt')
  const pathReady = Promise.withResolvers<string | null>()
  const pathCall = vi.spyOn(download, 'path').mockImplementation(() => pathReady.promise)
  const cancelArtifact = vi.spyOn(f.h.browser, 'cancelPrivateDownload')
  const stop = new AbortController()
  const pending = saveDownload({ ...f.h.deps, signal: stop.signal }, 'fern', download as never, 300)
  await vi.waitFor(() => expect(pathCall).toHaveBeenCalledOnce())
  stop.abort()
  await expect(pending).rejects.toBeDefined()
  expect(cancelArtifact).toHaveBeenCalledOnce()
  pathReady.resolve(download.file)
})
it('keeps the tab busy until a revoked download artifact is actually cancelled', async () => {
  const f = await setup()
  f.h.deps.serializer = createKeyedSerializer()
  const tab = f.h.tabs.resolve(f.tabId, (profile) => f.h.browser.state(profile)?.generation ?? null)
  tab.refs = new Set(['e1'])
  const locator = f.page.locator('aria-ref=e1')
  vi.spyOn(f.page, 'locator').mockReturnValue(locator)
  const download = f.download('held-cancel.txt')
  const pathReady = Promise.withResolvers<string | null>()
  const cancelReady = Promise.withResolvers<void>()
  const pathCall = vi.spyOn(download, 'path').mockImplementation(() => pathReady.promise)
  const cancelArtifact = vi
    .spyOn(f.h.browser, 'cancelPrivateDownload')
    .mockImplementation(() => cancelReady.promise)
  vi.spyOn(locator, 'click').mockImplementation(async () => {
    f.page.emit('download', download)
  })
  const stop = new AbortController()
  const tool = createAgentChromeTools(f.h.deps).find((one) => one.definition.name === 'download')!
  const pending = tool.execute({ tabId: f.tabId, ref: 'e1' }, { signal: stop.signal })
  void pending.catch(() => {})
  let oldResult: unknown = 'pending'
  void pending.then(
    () => {
      oldResult = 'completed'
    },
    (error) => {
      oldResult = error
    },
  )
  await vi.waitFor(() => expect(pathCall).toHaveBeenCalledOnce())
  stop.abort()
  await vi.waitFor(() => expect(cancelArtifact).toHaveBeenCalledOnce())
  const next = f.h.call('evaluate', { tabId: f.tabId, expression: 'document.title' })
  let nextResult: unknown = 'pending'
  void next.then(
    () => {
      nextResult = 'completed'
    },
    (error) => {
      nextResult = error
    },
  )
  try {
    await flush()
    expect({ oldResult, nextResult }).toEqual({ oldResult: 'pending', nextResult: 'pending' })
  } finally {
    cancelReady.resolve()
  }
  await expect(pending).rejects.toBeDefined()
  await expect(next).resolves.toBeDefined()
  pathReady.resolve(download.file)
})
it('passes caller cancellation to a combined download click', async () => {
  const f = await setup()
  const tab = f.h.tabs.resolve(f.tabId, (profile) => f.h.browser.state(profile)?.generation ?? null)
  tab.refs = new Set(['e1'])
  const locator = f.page.locator('aria-ref=e1')
  vi.spyOn(f.page, 'locator').mockReturnValue(locator)
  const stop = new AbortController()
  const download = f.download('with-signal.txt')
  const click = vi.spyOn(locator, 'click').mockImplementation(async () => {
    f.page.emit('download', download)
  })
  const tool = createAgentChromeTools(f.h.deps).find((one) => one.definition.name === 'download')!
  await tool.execute({ tabId: f.tabId, ref: 'e1' }, { signal: stop.signal })
  expect(click.mock.calls[0]![0]).toMatchObject({ signal: stop.signal })
})
it('cancelled wait_for_download ends its capture before another download', async () => {
  const f = await setup()
  const tool = createAgentChromeTools(f.h.deps).find(
    (one) => one.definition.name === 'wait_for_download',
  )!
  const cancel = new AbortController()
  const listeners = f.page.listenerCount('download')
  const pending = tool.execute({ tabId: f.tabId, timeoutMs: 300 }, { signal: cancel.signal })
  void pending.catch(() => undefined)
  await vi.waitFor(() => expect(f.active()).toBe(true))
  cancel.abort()
  const ended = await Promise.race([
    pending.then(
      () => true,
      () => true,
    ),
    new Promise<false>((resolve) => setTimeout(() => resolve(false), 100)),
  ])
  await pending.catch(() => undefined)
  expect(ended).toBe(true)
  expect(f.active()).toBe(false)
  expect(f.page.listenerCount('download')).toBe(listeners)
  f.page.emit('download', f.download('after-cancel.txt'))
  expect(f.active()).toBe(false)
})
async function routed() {
  const f = await setup()
  const native = path.join(f.h.home, 'routed-downloads')
  const profile = path.join(f.h.home, 'routed-profiles', 'fern')
  fs.mkdirSync(profile, { recursive: true })
  let stage = ''
  let ended = false
  const session = Object.assign(new EventEmitter(), {
    send: vi.fn(async () => undefined),
  })
  const driver = Object.assign(new EventEmitter(), {
    newBrowserCDPSession: async () => session,
    isConnected: () => !ended,
  })
  const context = Object.assign(new EventEmitter(), {
    browser: () => driver,
    pages: () => [],
    newCDPSession: async () => ({
      send: async () => ({ frameTree: { frame: { id: 'fern-frame' } } }),
      detach: async () => undefined,
    }),
    close: async () => {
      ended = true
      context.emit('close')
    },
  })
  const browser = new ChromeBrowser({
    dirOf: () => profile,
    downloadsRoot: native,
    homedir: () => f.h.home,
    lockHeld: async () => false,
    killChrome: async () => {
      throw new Error('No real browser should be ended')
    },
    launchContext: async (options) => {
      stage = options.downloadsPath!
      return context as unknown as BrowserContext
    },
  })
  routedBrowsers.push(browser)
  await browser.ensure('fern')
  f.h.browser.captureDownloads = browser.captureDownloads.bind(browser)
  f.h.deps.browser.downloadPlacedFile = browser.downloadPlacedFile.bind(browser)
  const begin = (guid: string, name = 'fresh.txt') => {
    fs.writeFileSync(path.join(stage, guid), 'fresh bytes')
    session.emit('Browser.downloadWillBegin', {
      guid,
      frameId: 'fern-frame',
      suggestedFilename: name,
    })
  }
  const complete = (guid: string) =>
    session.emit('Browser.downloadProgress', {
      guid,
      receivedBytes: 11,
      totalBytes: 11,
      state: 'completed',
    })
  return { ...f, stage, native, session, begin, complete, routedBrowser: browser }
}
it.each([false, true])(
  'arms capture before navigation and saves its download (navigation abort=%s)',
  async (aborted) => {
    const f = await setup()
    const download = f.download('paper.txt')
    f.page.goto = vi.fn(async () => {
      expect(f.active()).toBe(true)
      f.page.emit('download', download)
      if (aborted) throw new Error('net::ERR_ABORTED; Download is starting')
      return { status: () => 200 }
    })
    const result = (
      await f.h.call('download', { tabId: f.tabId, url: 'https://fictional.invalid/paper.txt' })
    ).json as { path: string; bytes: number }
    expect(fs.readFileSync(result.path, 'utf8')).toBe('fictional bytes')
    expect(download.deleted).toBe(true)
    expect(f.active()).toBe(false)
  },
)
it('guides agent downloads to one call and reserves waits for independent events', async () => {
  const f = await setup()
  const definition = buildToolDefs().find((d) => d.spec.name === 'wait_for_download')!
  expect(definition.spec.description).toContain('page timer')
  expect(definition.spec.description).toContain('user in a visible window')
  expect(definition.spec.description).toContain('use download with ref or url')
  expect(definition.spec.description).toContain('Only one tool call runs at a time')
  expect(definition.spec.description).not.toMatch(/parallel|start this wait before the action/i)
  await expect(
    f.h.call('download', { tabId: f.tabId, ref: 'e1', url: 'https://fictional.invalid/' }),
  ).rejects.toThrow('give exactly one')
  expect(f.active()).toBe(false)
})

it('retains an earlier visible-window download without waiting for another event', async () => {
  const f = await setup()
  const saved = f.download('visible.txt')
  const tab = f.h.tabs.resolve(f.tabId, (profile) => f.h.browser.state(profile)?.generation ?? null)
  tab.pendingDownloads.push({ download: saved as never, at: Date.now() })
  const result = (await f.h.call('wait_for_download', { tabId: f.tabId })).json as { path: string }
  expect(fs.readFileSync(result.path, 'utf8')).toBe('fictional bytes')
  expect(saved.deleted).toBe(true)
})

it.each([false, true])(
  'observes an earlier GUID without taking its capture ownership (cancelled=%s)',
  async (cancelled) => {
    const f = await routed()
    const ownerReady = Promise.withResolvers<void>()
    const ownerRelease = Promise.withResolvers<void>()
    const ownerProgress = vi.fn()
    const original = f.routedBrowser.captureDownloads(
      'fern',
      f.page as never,
      async () => {
        f.begin('earlier-guid', 'earlier.txt')
        await flush()
        ownerReady.resolve()
        await ownerRelease.promise
      },
      undefined,
      ownerProgress,
    )
    await ownerReady.promise
    const download = new FakeDownload(
      'earlier.txt',
      Buffer.from('fresh bytes'),
      path.join(f.stage, 'earlier-guid'),
    )
    const pathReady = Promise.withResolvers<void>()
    const pathRelease = Promise.withResolvers<void>()
    vi.spyOn(download, 'path').mockImplementation(async () => {
      pathReady.resolve()
      await pathRelease.promise
      return download.file
    })
    const tab = f.h.tabs.resolve(f.tabId, (name) => f.h.browser.state(name)?.generation ?? null)
    tab.pendingDownloads.push({ download: download as never, at: Date.now() })
    const activity = vi.fn()
    const cancellation = new AbortController()
    const tool = createAgentChromeTools(f.h.deps).find(
      (entry) => entry.definition.name === 'wait_for_download',
    )!
    const waiting = tool.execute({ tabId: f.tabId }, { activity, signal: cancellation.signal })
    try {
      await pathReady.promise
      f.begin('unrelated-guid', 'unrelated.txt')
      await flush()
      for (const bytes of [2, 2, 1, 5])
        f.session.emit('Browser.downloadProgress', {
          guid: 'earlier-guid',
          state: 'inProgress',
          receivedBytes: bytes,
          totalBytes: 11,
        })
      f.session.emit('Browser.downloadProgress', {
        guid: 'unrelated-guid',
        state: 'inProgress',
        receivedBytes: 6,
        totalBytes: 11,
      })
      const count = activity.mock.calls.filter(([stage]) => stage === 'download-received').length
      expect(ownerProgress).toHaveBeenCalledTimes(2)
      expect(count).toBe(2)
      if (cancelled) {
        cancellation.abort()
        f.session.emit('Browser.downloadProgress', {
          guid: 'earlier-guid',
          state: 'inProgress',
          receivedBytes: 6,
          totalBytes: 11,
        })
        expect(activity.mock.calls.filter(([stage]) => stage === 'download-received')).toHaveLength(
          count,
        )
      }
    } finally {
      pathRelease.resolve()
      if (cancelled) await expect(waiting).rejects.toThrow()
      else await waiting
      const afterSave = activity.mock.calls.length
      f.session.emit('Browser.downloadProgress', {
        guid: 'earlier-guid',
        state: 'inProgress',
        receivedBytes: 8,
        totalBytes: 11,
      })
      expect(activity).toHaveBeenCalledTimes(afterSave)
      expect(ownerProgress).toHaveBeenCalledTimes(cancelled ? 4 : 3)
      ownerRelease.resolve()
      await original
    }
  },
)

it.each([false, true])(
  'saving a queued download preserves a fresh user download (completed before save=%s)',
  async (completed) => {
    const f = await routed()
    const olderPath = path.join(f.stage, 'older-guid')
    fs.writeFileSync(olderPath, 'older bytes')
    const older = new FakeDownload('older.txt', Buffer.from('older bytes'), olderPath)
    const preparing = Promise.withResolvers<void>()
    const release = Promise.withResolvers<void>()
    vi.spyOn(older, 'path').mockImplementation(async () => {
      preparing.resolve()
      await release.promise
      return olderPath
    })
    const tab = f.h.tabs.resolve(f.tabId, (name) => f.h.browser.state(name)?.generation ?? null)
    tab.pendingDownloads.push({ download: older as never, at: Date.now() })
    const saving = f.h.call('wait_for_download', { tabId: f.tabId })
    try {
      await preparing.promise
      f.begin('fresh-guid')
      await flush()
      if (completed) f.complete('fresh-guid')
    } finally {
      release.resolve()
    }
    const result = (await saving).json as { path: string }
    expect(fs.readFileSync(result.path, 'utf8')).toBe('older bytes')
    if (!completed) f.complete('fresh-guid')
    await vi.waitFor(() =>
      expect(fs.readFileSync(path.join(f.native, 'fresh.txt'), 'utf8')).toBe('fresh bytes'),
    )
    expect(f.session.send).not.toHaveBeenCalledWith('Browser.cancelDownload', {
      guid: 'fresh-guid',
    })
  },
)

it.each([
  ['report.pdf', 'report.pdf', 'report (1).pdf'],
  [`${'e\u0301'.repeat(110)}.pdf`, `${'é'.repeat(98)}.pdf`, `${'é'.repeat(98)} (1).pdf`],
])('wait_for_download reports the placed file for %s', async (suggested, placed, duplicate) => {
  const f = await routed()
  // The tools and the router share one plugin downloads folder, as in the app.
  f.h.deps.downloadsRoot = f.native
  const ownStage = path.join(f.stage, 'own-guid')
  const own = new FakeDownload(suggested, Buffer.from('fresh bytes'), ownStage)
  await f.routedBrowser.agentCall(['fern'], async () => {
    f.begin('own-guid', suggested)
    f.page.emit('download', own)
    f.complete('own-guid')
  })
  const mine = path.join(f.native, placed)
  await vi.waitFor(() => {
    expect(fs.existsSync(ownStage)).toBe(false)
    expect(fs.readFileSync(mine, 'utf8')).toBe('fresh bytes')
  })
  await f.routedBrowser.agentCall(['fern'], async () => {
    f.begin('other-guid', suggested)
    const otherStage = path.join(f.stage, 'other-guid')
    fs.writeFileSync(otherStage, 'different bytes')
    const later = new Date(Date.now() + 1000)
    fs.utimesSync(otherStage, later, later)
    f.complete('other-guid')
  })
  await vi.waitFor(() =>
    expect(fs.readFileSync(path.join(f.native, duplicate), 'utf8')).toBe('different bytes'),
  )
  const result = (await f.h.call('wait_for_download', { tabId: f.tabId })).json as { path: string }
  expect(result).toMatchObject({ path: mine, bytes: 11, savedBy: 'chrome' })
})

it('wait_for_download does not report a placed file whose name was reused', async () => {
  const f = await routed()
  f.h.deps.downloadsRoot = f.native
  const destination = path.join(f.native, 'report.pdf')
  const ownStage = path.join(f.stage, 'own-guid')
  const own = new FakeDownload('report.pdf', Buffer.from('fresh bytes'), ownStage)
  await f.routedBrowser.agentCall(['fern'], async () => {
    f.begin('own-guid', 'report.pdf')
    f.page.emit('download', own)
    f.complete('own-guid')
  })
  await vi.waitFor(() => {
    expect(fs.existsSync(ownStage)).toBe(false)
    expect(fs.readFileSync(destination, 'utf8')).toBe('fresh bytes')
  })
  fs.renameSync(destination, path.join(f.native, 'moved.pdf'))

  await f.routedBrowser.agentCall(['fern'], async () => {
    f.begin('other-guid', 'report.pdf')
    fs.writeFileSync(path.join(f.stage, 'other-guid'), 'different bytes')
    f.complete('other-guid')
  })
  await vi.waitFor(() => expect(fs.readFileSync(destination, 'utf8')).toBe('different bytes'))
  expect(await f.h.callError('wait_for_download', { tabId: f.tabId })).toContain(
    'the file was not found in the plugin downloads folder',
  )
})

it('releases a fresh claim after saving that same download', async () => {
  const f = await routed()
  const fresh = new FakeDownload(
    'fresh.txt',
    Buffer.from('fresh bytes'),
    path.join(f.stage, 'fresh-guid'),
  )
  f.page.goto = vi.fn(async () => {
    f.begin('fresh-guid')
    await flush()
    f.page.emit('download', fresh)
    return { status: () => 200 }
  })
  const result = (
    await f.h.call('download', { tabId: f.tabId, url: 'https://fictional.invalid/fresh.txt' })
  ).json as { path: string }
  expect(fs.readFileSync(result.path, 'utf8')).toBe('fresh bytes')
  f.complete('fresh-guid')
  await vi.waitFor(() => expect(fs.existsSync(path.join(f.stage, 'fresh-guid'))).toBe(false))
  expect(fs.existsSync(path.join(f.native, 'fresh.txt'))).toBe(false)
  expect(f.session.send).not.toHaveBeenCalledWith('Browser.cancelDownload', {
    guid: 'fresh-guid',
  })
})

it('reports owned advancing bytes and lets a default download outlast the action budget', async () => {
  const f = await routed()
  const file = path.join(f.stage, 'activity-guid')
  const download = new FakeDownload('fresh.txt', Buffer.from('fresh bytes'), file)
  const ready = Promise.withResolvers<void>()
  const saved = Promise.withResolvers<string>()
  download.path = () => {
    ready.resolve()
    return saved.promise
  }
  const stages: string[] = []
  f.page.goto = vi.fn(async () => {
    f.begin('activity-guid')
    await flush()
    for (const receivedBytes of [5, 5, 4, 11])
      f.session.emit('Browser.downloadProgress', {
        guid: 'activity-guid',
        receivedBytes,
        totalBytes: 11,
        state: 'inProgress',
      })
    expect(stages).toEqual(['page-ready', 'download-received', 'download-received'])
    f.page.emit('download', download)
    return { status: () => 200 }
  })
  const tool = createAgentChromeTools(f.h.deps).find((one) => one.definition.name === 'download')!
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  let ended = false
  const pending = tool.execute(
    { tabId: f.tabId, url: 'https://fictional.invalid/fresh.txt' },
    { activity: (stage) => stages.push(stage) },
  )
  void pending.then(
    () => {
      ended = true
    },
    () => {
      ended = true
    },
  )
  try {
    await ready.promise
    await vi.advanceTimersByTimeAsync(20_000)
    expect(ended).toBe(false)
    f.complete('activity-guid')
    saved.resolve(file)
    await pending
    expect(stages.at(-1)).toBe('download-saved')
  } finally {
    saved.resolve(file)
    vi.useRealTimers()
    await pending.catch(() => undefined)
  }
})

it('keeps a user download when the wait times out before receiving its event', async () => {
  const f = await routed()
  const listeners = f.page.listenerCount('download')
  const failed = expect(
    f.h.call('wait_for_download', { tabId: f.tabId, timeoutMs: 100 }),
  ).rejects.toThrow('timeout')
  await vi.waitFor(() => expect(f.page.listenerCount('download')).toBeGreaterThan(listeners))
  f.begin('fresh-guid')
  await flush()
  await failed
  expect(f.page.listenerCount('download')).toBe(listeners)
  f.complete('fresh-guid')
  await vi.waitFor(() =>
    expect(fs.readFileSync(path.join(f.native, 'fresh.txt'), 'utf8')).toBe('fresh bytes'),
  )
})

it('ignores a delayed public page event while waiting for a fresh private download', async () => {
  const f = await routed()
  Object.assign(f.h.browser, {
    agentCall: f.routedBrowser.agentCall.bind(f.routedBrowser),
    downloadIsPrivate: f.routedBrowser.downloadIsPrivate.bind(f.routedBrowser),
  })
  f.begin('earlier-public', 'public-paper.txt')
  const native = new FakeDownload(
    'public-paper.txt',
    Buffer.from('native bytes'),
    path.join(f.stage, 'earlier-public'),
  )
  const cancel = vi.spyOn(native, 'cancel')
  const listeners = f.page.listenerCount('download')
  const result = f.h.call('wait_for_download', { tabId: f.tabId })
  await vi.waitFor(() => expect(f.page.listenerCount('download')).toBeGreaterThan(listeners))
  f.page.emit('download', native)
  f.begin('fresh-private', 'private-paper.txt')
  const fresh = new FakeDownload(
    'private-paper.txt',
    Buffer.from('fresh bytes'),
    path.join(f.stage, 'fresh-private'),
  )
  f.page.emit('download', fresh)
  f.complete('fresh-private')
  const saved = (await result).json as { path: string }
  expect(fs.readFileSync(saved.path, 'utf8')).toBe('fresh bytes')
  expect(native.deleted).toBe(false)
  expect(cancel).not.toHaveBeenCalled()
})
it('refuses a public item injected into pending recovery without deleting or canceling it', async () => {
  const f = await routed()
  Object.assign(f.h.browser, {
    agentCall: f.routedBrowser.agentCall.bind(f.routedBrowser),
    downloadIsPrivate: f.routedBrowser.downloadIsPrivate.bind(f.routedBrowser),
  })
  f.begin('public-recovery', 'public-paper.txt')
  const normal = new FakeDownload(
    'public-paper.txt',
    Buffer.from('native bytes'),
    path.join(f.stage, 'public-recovery'),
  )
  const cancel = vi.spyOn(normal, 'cancel')
  const tab = f.h.tabs.resolve(f.tabId, (name) => f.h.browser.state(name)?.generation ?? null)
  tab.pendingDownloads.push({ download: normal as never, at: Date.now() })
  await expect(f.h.call('wait_for_download', { tabId: f.tabId })).rejects.toThrow('download failed')
  expect(normal.deleted).toBe(false)
  expect(cancel).not.toHaveBeenCalled()
})

it('refuses a private-attributed artifact whose real path is a native file without copying or cleanup', async () => {
  const f = await routed()
  Object.assign(f.h.browser, {
    agentCall: f.routedBrowser.agentCall.bind(f.routedBrowser),
    downloadIsPrivate: f.routedBrowser.downloadIsPrivate.bind(f.routedBrowser),
    downloadFileIsPrivate: f.routedBrowser.downloadFileIsPrivate.bind(f.routedBrowser),
    deletePrivateDownload: f.routedBrowser.deletePrivateDownload.bind(f.routedBrowser),
    cancelPrivateDownload: f.routedBrowser.cancelPrivateDownload.bind(f.routedBrowser),
  })
  const normal = path.join(f.h.home, 'Downloads', 'fictional-normal.txt')
  fs.mkdirSync(path.dirname(normal))
  fs.writeFileSync(normal, 'fictional native bytes')
  const source = path.join(f.stage, 'private-linked-guid')
  fs.symlinkSync(normal, source)
  const linked = new FakeDownload(
    'fictional-normal.txt',
    Buffer.from('fictional native bytes'),
    source,
  )
  const deletion = vi.spyOn(linked, 'delete'),
    cancel = vi.spyOn(linked, 'cancel')
  f.page.goto = vi.fn(async () => {
    f.session.emit('Browser.downloadWillBegin', {
      guid: 'private-linked-guid',
      frameId: 'fern-frame',
      suggestedFilename: 'fictional-normal.txt',
    })
    f.page.emit('download', linked)
    return { status: () => 200 }
  })
  await expect(
    f.h.call('download', { tabId: f.tabId, url: 'https://fictional.invalid/paper' }),
  ).rejects.toThrow('download failed')
  expect(deletion).not.toHaveBeenCalled()
  expect(cancel).not.toHaveBeenCalled()
  expect(fs.readFileSync(normal, 'utf8')).toBe('fictional native bytes')
})
