import { EventEmitter } from 'node:events'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import type { BrowserContext, Page } from 'playwright-core'
import { afterEach, expect, it, onTestFailed, vi } from 'vitest'
import { ChromeBrowser } from '../src/browser/chromeBrowser.js'
import { createChromeBrowser } from '../src/index.js'
import { silentLogger } from '../src/logger.js'
import type { ProfileBrowser } from '../src/browser/profileBrowser.js'
import { fenceBrowserHandles, unwrapBrowserHandle } from '../src/browser/profileBrowser.js'
import { createProfileStore } from '../src/profiles/store.js'
import type { ProfileStore } from '../src/profiles/store.js'
import type { SharedProfileAccess } from '../src/profiles/sharedTypes.js'
import {
  ProfileInUseElsewhereError,
  createSharedProfileStore,
} from '../src/profiles/sharedStore.js'
import { TabRegistry } from '../src/tabs.js'
import { createKeyedSerializer } from '../src/shared/browser/browser-lease.js'
import { buildToolDefs } from '../src/tools/index.js'
import { fenceToolDefs } from '../src/tools/authorization.js'
import { watchWindow } from '../src/tools/showTab.js'
import { describeError } from '../src/tools/common.js'
import type { ToolDeps } from '../src/tools/common.js'
import {
  Context,
  browserFixture,
  deferred,
  home,
  resetSharedBrowserFixture,
  until,
} from './shared-browser-fixture.js'

afterEach(resetSharedBrowserFixture)
function pendingFallback(disconnectFirst = false, holdSweepAfterAbort = false) {
  const entered = deferred()
  const exited = deferred()
  const sweepCanSettle = deferred()
  if (!holdSweepAfterAbort) sweepCanSettle.resolve()
  const sweep = vi.fn(
    (_dir: string, signal?: AbortSignal) =>
      new Promise<void>((_resolve, reject) => {
        signal!.addEventListener(
          'abort',
          () => {
            void sweepCanSettle.promise.then(() => reject(signal!.reason))
          },
          { once: true },
        )
        entered.resolve()
      }),
  )
  const f = browserFixture({
    closeMs: 20,
    killChrome: sweep,
  })
  f.context.close = vi.fn(async () => {
    if (disconnectFirst) f.context.emit('close')
    await exited.promise
    if (!disconnectFirst) f.context.emit('close')
  })
  return { ...f, entered, exited, sweep, sweepCanSettle }
}
it.each(['request cancellation', 'Chrome exit'] as const)(
  'ends a pending fallback process listing on %s',
  async (end) => {
    const request = new AbortController()
    const f = pendingFallback()
    await f.browser.ensure('fern')
    vi.useFakeTimers()
    const mutate = vi.fn()
    const closing = f.browser.exclusive('fern', async () => {
      await f.browser.close('fern', request.signal)
      mutate()
    })
    await vi.advanceTimersByTimeAsync(20)
    await f.entered.promise
    if (end === 'request cancellation') {
      request.abort(new Error('cancelled'))
      await expect(closing).rejects.toThrow('cancelled')
      expect(mutate).not.toHaveBeenCalled()
      expect(f.release).not.toHaveBeenCalled()
      f.exited.resolve()
      await f.browser.exclusive('fern', () => f.browser.close('fern'))
    } else {
      f.exited.resolve()
      await closing
      expect(mutate).toHaveBeenCalledOnce()
    }
    expect(f.context.close).toHaveBeenCalledOnce()
    expect(f.release).toHaveBeenCalledOnce()
  },
)

it('cancels a download policy fallback without running the tool', async () => {
  const f = pendingFallback()
  const request = new AbortController()
  const send = vi.fn().mockResolvedValueOnce({}).mockRejectedValue(new Error('policy failed'))
  f.context.driver.newBrowserCDPSession = async () => ({ on() {}, send })
  await f.browser.ensure('fern')
  vi.useFakeTimers()
  const tool = vi.fn(async () => {})
  const call = f.browser.agentCall(['fern'], tool, request.signal)
  await vi.advanceTimersByTimeAsync(20)
  await f.entered.promise
  request.abort(new Error('cancelled'))
  await expect(call).rejects.toThrow('cancelled')
  expect(tool).not.toHaveBeenCalled()
  f.exited.resolve()
  await f.browser.close('fern')
})
it('shares one process sweep and lets a queued download caller cancel', async () => {
  const f = pendingFallback()
  const send = vi.fn().mockResolvedValueOnce({}).mockRejectedValue(new Error('policy failed'))
  f.context.driver.newBrowserCDPSession = async () => ({ on() {}, send })
  await f.browser.ensure('fern')
  vi.useFakeTimers()
  const tool = vi.fn(async () => {})
  const first = f.browser.agentCall(['fern'], tool)
  const failed = expect(first).rejects.toThrow('policy failed')
  await vi.advanceTimersByTimeAsync(20)
  await f.entered.promise
  const closing = f.browser.close('fern')
  const request = new AbortController()
  const queued = f.browser.agentCall(['fern'], tool, request.signal)
  await vi.advanceTimersByTimeAsync(20)
  request.abort(new Error('cancelled'))
  await expect(queued).rejects.toThrow('cancelled')
  expect(tool).not.toHaveBeenCalled()
  expect(f.sweep).toHaveBeenCalledOnce()
  expect(f.release).not.toHaveBeenCalled()
  f.exited.resolve()
  await Promise.all([failed, closing])
  expect(f.release).toHaveBeenCalledOnce()
})
it('Settings deletion waits for a pending close after the context disconnects', async () => {
  const f = pendingFallback(true)
  const request = new AbortController()
  await f.browser.ensure('fern')
  vi.useFakeTimers()
  const closing = f.browser.close('fern', request.signal)
  await vi.advanceTimersByTimeAsync(20)
  await f.entered.promise
  expect(f.browser.state('fern')).toBeNull()
  request.abort(new Error('cancelled'))
  await expect(closing).rejects.toThrow('cancelled')
  const remove = vi.fn()
  const deleting = f.browser.removeWhenIdle('fern', remove)
  await vi.advanceTimersByTimeAsync(0)
  expect(remove).not.toHaveBeenCalled()
  f.exited.resolve()
  await deleting
  expect(remove).toHaveBeenCalledOnce()
  expect(f.context.close).toHaveBeenCalledOnce()
})
it('an overlapping close cannot release the lease while an aborted sweep is settling', async () => {
  const f = pendingFallback(false, true)
  const send = vi.fn().mockResolvedValueOnce({}).mockRejectedValue(new Error('policy failed'))
  f.context.driver.newBrowserCDPSession = async () => ({ on() {}, send })
  await f.browser.ensure('fern')
  vi.useFakeTimers()
  const first = expect(f.browser.agentCall(['fern'], async () => {})).rejects.toThrow(
    'policy failed',
  )
  await vi.advanceTimersByTimeAsync(20)
  await f.entered.promise
  const second = f.browser.close('fern')
  await vi.advanceTimersByTimeAsync(0)
  f.exited.resolve()
  await vi.advanceTimersByTimeAsync(20)
  expect(f.sweep).toHaveBeenCalledOnce()
  expect(f.release).not.toHaveBeenCalled()
  f.sweepCanSettle.resolve()
  await Promise.all([first, second])
  expect(f.release).toHaveBeenCalledOnce()
})
it('acquires before lock awaits and retains a slow launch lease until Chrome ends', async () => {
  const lock = deferred<boolean>()
  const f = browserFixture({ lockHeld: () => lock.promise })
  const opening = f.browser.ensure('fern')
  await until(() => f.acquire.mock.calls.length === 1)
  expect(f.launch).not.toHaveBeenCalled()
  expect(f.release).not.toHaveBeenCalled()
  vi.useFakeTimers()
  await vi.advanceTimersByTimeAsync(11_000)
  expect(f.release).not.toHaveBeenCalled()
  vi.useRealTimers()
  lock.resolve(false)
  await opening
  expect(f.release).not.toHaveBeenCalled()
  await f.browser.close('fern')
  expect(f.release).toHaveBeenCalled()
})
it('does not launch when authorization changes during lock inspection', async () => {
  const lock = deferred<boolean>()
  let epoch = 'allowed'
  const f = browserFixture({
    authorization: () => epoch,
    lockHeld: () => lock.promise,
  })
  const opening = f.browser.ensure('fern')
  await until(() => f.acquire.mock.calls.length === 1)
  epoch = 'revoked'
  lock.resolve(false)
  await expect(opening).rejects.toThrow('authorization changed')
  expect(f.launch).not.toHaveBeenCalled()
  expect(f.release).toHaveBeenCalled()
})
it('closes a context returned after revocation without admitting a generation', async () => {
  const launch = deferred<BrowserContext>()
  let epoch = 'allowed'
  let launching = false
  const f = browserFixture({
    authorization: () => epoch,
    launchContext: () => {
      launching = true
      return launch.promise
    },
  })
  const opening = f.browser.ensure('fern')
  await until(() => launching)
  epoch = 'revoked'
  launch.resolve(f.context as unknown as BrowserContext)
  await expect(opening).rejects.toThrow('authorization changed')
  expect(f.context.closed).toBe(true)
  expect(f.browser.state('fern')).toBeNull()
})
it('old disconnected callbacks cannot release a successor launch lease', async () => {
  const releases = [vi.fn(() => true), vi.fn(() => true)]
  const contexts = [new Context(), new Context()]
  let acquired = 0,
    launched = 0
  const f = browserFixture({
    acquireLease: () => ({ release: releases[acquired++] }),
    launchContext: async () => contexts[launched++] as unknown as BrowserContext,
  })
  await f.browser.ensure('fern')
  await f.browser.close('fern')
  await f.browser.ensure('fern')
  const calls = releases[1].mock.calls.length
  contexts[0].driver.emit('disconnected')
  contexts[0].emit('close')
  expect(releases[1]).toHaveBeenCalledTimes(calls)
  await f.browser.closeAll()
})
it('preserves the cross-workspace refusal message', () => {
  expect(describeError(new ProfileInUseElsewhereError('Fictional'))).toContain(
    'Fictional workspace',
  )
})

function toolFixture(sharedStore?: ProfileStore) {
  const dir = home()
  const store = sharedStore ?? createProfileStore({ home: dir })
  store.create('fern', 'panel')
  store.setFlags('fern', { enabled: true })
  store.create('hidden', 'panel', { description: 'private off metadata' })
  store.setFlags('hidden', { enabled: false })
  let epoch = 1,
    closed = false,
    generation: number | null = 1
  const leaving = deferred<(error: Error) => void>()
  store.shared ??= {
    identity: () => String(epoch),
    admission: () => ({ identity: String(epoch) }),
  } as SharedProfileAccess
  const filled = deferred()
  const filling = deferred()
  const press = vi.fn(async () => {})
  const cookies = vi.fn(async () => [])
  class FakePage extends EventEmitter {
    isClosed() {
      return closed
    }
    url() {
      return 'https://fictional.invalid/'
    }
    goto() {
      return new Promise((_resolve, reject) => {
        leaving.resolve(reject)
      })
    }
    context() {
      return { cookies }
    }
    locator() {
      return {
        fill: async () => {
          filling.resolve()
          await filled.promise
        },
        press,
      }
    }
    async title() {
      return 'fictional'
    }
  }
  const page = new FakePage() as unknown as Page
  const tabs = new TabRegistry({ start: 1 })
  const tab = tabs.add('fern', 1, page)
  tab.refs = new Set(['e1'])
  const serializer = createKeyedSerializer()
  const browser = {
    state: () => (generation === null ? null : { generation }),
    operate: async (_name: string, fn: () => Promise<unknown>) => fn(),
    exclusive: async (_name: string, fn: () => Promise<unknown>) => fn(),
    usePage: vi.fn(async () => {}),
    windowId: async () => 7,
    dir: store.dirOf,
  } as unknown as ProfileBrowser
  const deps: ToolDeps = {
    store,
    tabs,
    browser,
    serializer,
    windows: { open: async () => {} },
    downloadsRoot: path.join(dir, 'downloads'),
    guard: () => ({ roots: [], hostHome: dir, mount: dir, maxBytes: 1024 }),
  }
  const call = (name: string, args: Record<string, unknown>) =>
    buildToolDefs()
      .find((d) => d.spec.name === name)!
      .run(args, deps)
  return {
    deps,
    call,
    filled,
    filling,
    press,
    cookies,
    tab,
    revoke: () => {
      epoch++
    },
    replace: () => {
      generation = 2
    },
    /** Chrome goes away under a navigation: Playwright's own error arrives after the tab closed. */
    closeChromeWhileNavigating: async () => {
      const fail = await leaving.promise
      generation = null
      closed = true
      fail(new Error('page.goto: Target page, context or browser has been closed'))
    },
    refuseNavigation: async () => {
      const fail = await leaving.promise
      epoch++
      fail(new Error('page.goto: net::ERR_ABORTED'))
    },
  }
}
const CHECK_SETTINGS = 'profile is unavailable — check Settings → Plugins → Chrome'
const PAGE_CLOSED = 'the page was closed — call open_tab again'
it.each([
  ['target replacement', CHECK_SETTINGS],
  ['generation', PAGE_CLOSED],
] as const)('fences submit after fill awaits a %s change, and says why', async (change, words) => {
  const f = toolFixture()
  const call = f.call('fill', { tabId: f.tab.id, ref: 'e1', text: 'fictional', submit: true })
  await f.filling.promise
  if (change === 'target replacement') f.revoke()
  else f.replace()
  f.filled.resolve()
  await expect(call).rejects.toMatchObject({ message: words })
  expect(f.press).not.toHaveBeenCalled()
})
it('says that the page was closed when Chrome goes away during navigate', async () => {
  const f = toolFixture()
  const call = f.call('navigate', { tabId: f.tab.id, url: 'https://fictional.invalid/next' })
  await f.closeChromeWhileNavigating()
  await expect(call).rejects.toMatchObject({ message: PAGE_CLOSED })
})
it('still names Settings when the profile stops being allowed during navigate', async () => {
  const f = toolFixture()
  const call = f.call('navigate', { tabId: f.tab.id, url: 'https://fictional.invalid/next' })
  await f.refuseNavigation()
  await expect(call).rejects.toMatchObject({ message: CHECK_SETTINGS })
})
it('says that the page was closed when Chrome goes away while open_tab makes it', async () => {
  const f = toolFixture()
  const made = deferred<Page>()
  const making = deferred()
  f.deps.browser.ensure = async () => ({ generation: 1 })
  f.deps.browser.onPage = () => () => {}
  f.deps.browser.newPage = () => {
    making.resolve()
    return made.promise
  }
  const call = f.call('open_tab', { profile: 'fern', url: 'https://fictional.invalid/' })
  await making.promise
  f.replace()
  made.resolve(f.tab.page)
  await expect(call).rejects.toMatchObject({ message: PAGE_CLOSED })
})
it('says that there is no profile yet, or none of that name, instead of sending the person to Settings', async () => {
  const f = toolFixture()
  const open = () => f.call('open_tab', { profile: 'fren', url: 'https://fictional.invalid/' })
  // As the shared store does for a name it does not have.
  f.deps.store.shared!.identity = (name) => {
    if (!f.deps.store.get(name)) throw new Error('no such profile')
    return 'fictional'
  }
  await expect(open()).rejects.toThrow(
    'no profile named "fren" — list_browser_profiles shows the profiles that exist',
  )
  const list = vi.spyOn(f.deps.store, 'list')
  list.mockReturnValue([])
  await expect(open()).rejects.toThrow(
    'there is no Chrome profile yet — create_browser_profile makes one, or the user presses Create profile in Settings → Plugins → Chrome',
  )
  list.mockImplementation(() => {
    throw new Error('the list cannot be read')
  })
  await expect(open()).rejects.toThrow(CHECK_SETTINGS)
})
it('fences queued work when its admitted target is replaced before the queue drains', async () => {
  const f = toolFixture()
  const blocker = deferred()
  const blocking = f.deps.serializer.runExclusive(f.tab.id, () => blocker.promise)
  const call = f.call('fill', { tabId: f.tab.id, ref: 'e1', text: 'fictional', submit: true })
  await until(() => vi.mocked(f.deps.browser.usePage).mock.calls.length === 0)
  await Promise.resolve()
  f.revoke()
  blocker.resolve()
  await blocking
  await expect(call).rejects.toThrow('unavailable')
  expect(f.deps.browser.usePage).not.toHaveBeenCalled()
})
it('includes off profiles in listings and direct-name operations', async () => {
  const f = toolFixture()
  const out = await f.call('list_browser_profiles', {})
  expect(JSON.stringify(out)).toContain('hidden')
  expect(JSON.stringify(out)).toContain('private off metadata')
  await expect(
    f.call('set_browser_profile_description', { profile: 'hidden', description: 'probe' }),
  ).resolves.toBeDefined()
  expect(f.deps.store.get('hidden')?.description).toBe('probe')
})
it('blocks a download request when cookies finish after revocation', async () => {
  const f = toolFixture()
  const cookieRead = deferred<never[]>()
  f.cookies.mockImplementation(() => cookieRead.promise)
  const fetching = vi
    .spyOn(globalThis, 'fetch')
    .mockRejectedValue(new Error('fictional blocked request'))
  const call = f.call('download_url', { tabId: f.tab.id, url: 'https://fictional.invalid/file' })
  await until(() => f.cookies.mock.calls.length === 1)
  f.revoke()
  cookieRead.resolve([])
  await expect(call).rejects.toThrow('unavailable')
  expect(fetching).not.toHaveBeenCalled()
})
it('fences internal CDP continuations after session acquisition', async () => {
  const opening = deferred<{ send: ReturnType<typeof vi.fn> }>()
  const send = vi.fn(async () => {})
  let allowed = true
  const context = fenceBrowserHandles({ newCDPSession: () => opening.promise }, () => {
    if (!allowed) throw new Error('revoked')
  })
  const use = (async () => {
    const session = await context.newCDPSession()
    await session.send('Target.createTarget')
  })()
  allowed = false
  opening.resolve({ send })
  await expect(use).rejects.toThrow('revoked')
  expect(send).not.toHaveBeenCalled()
})

it('discards an interrupted download stream after permission revocation', async () => {
  const f = toolFixture()
  const reading = deferred()
  const resume = deferred()
  let chunks = 0
  const body = new ReadableStream(
    {
      async pull(controller) {
        if (chunks++ === 0) controller.enqueue(new TextEncoder().encode('fictional first chunk'))
        else {
          reading.resolve()
          await resume.promise
          controller.enqueue(new TextEncoder().encode('forbidden next chunk'))
          controller.close()
        }
      },
    },
    { highWaterMark: 0 },
  )
  vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(body, { status: 200 }))
  const call = f.call('download_url', {
    tabId: f.tab.id,
    url: 'https://fictional.invalid/file.txt',
  })
  await reading.promise
  expect(fs.existsSync(f.deps.downloadsRoot)).toBe(true)
  f.revoke()
  resume.resolve()
  await expect(call).rejects.toThrow('unavailable')
  const root = f.deps.downloadsRoot
  if (fs.existsSync(root))
    for (const folder of fs.readdirSync(root))
      expect(fs.readdirSync(path.join(root, folder))).toEqual([])
})

it('retains uncertain failed-launch leases and retries release before later admission', async () => {
  let ended = false
  let launches = 0
  const release = vi.fn(() => ended)
  const acquire = vi.fn(() => ({ release }))
  const context = new Context()
  const f = browserFixture({
    acquireLease: acquire,
    launchContext: async () => {
      if (launches++ === 0) throw new Error('fictional launch failure')
      return context as unknown as BrowserContext
    },
  })
  await expect(f.browser.ensure('fern')).rejects.toThrow('fictional launch failure')
  await expect(f.browser.ensure('fern')).rejects.toThrow('another Chrome')
  expect(acquire).toHaveBeenCalledTimes(1)
  ended = true
  await f.browser.ensure('fern')
  expect(acquire).toHaveBeenCalledTimes(2)
  await f.browser.closeAll()
})
it('retains the lease between context close and confirmed Chrome end', async () => {
  const closing = deferred()
  const finish = deferred()
  let ended = false
  const release = vi.fn(() => ended)
  const context = new Context()
  context.close = async () => {
    context.emit('close')
    closing.resolve()
    await finish.promise
    ended = true
  }
  const f = browserFixture({
    acquireLease: () => ({ release }),
    launchContext: async () => context as unknown as BrowserContext,
  })
  await f.browser.ensure('fern')
  const close = f.browser.close('fern')
  await closing.promise
  expect(release).not.toHaveBeenCalled()
  finish.resolve()
  await close
  expect(release).toHaveLastReturnedWith(true)
})

function realSharedFixture(readVolumeIdentity?: () => string) {
  const root = home()
  const shared = path.join(root, 'shared')
  const local = path.join(root, 'workspace-a')
  fs.mkdirSync(shared)
  fs.mkdirSync(local)
  const store = createSharedProfileStore({
    home: local,
    shared,
    workspaceId: 'a',
    workspaceLabel: 'Fictional A',
    chromeState: () => 'ended',
    ownerState: () => 'alive',
    processIdentity: { pid: process.pid, birth: 'fictional' },
    ...(readVolumeIdentity ? { readVolumeIdentity } : {}),
  })
  return { ...toolFixture(store), shared, store }
}
it.each(['off-on', 'permission'] as const)(
  'rereads a real shared registry after external %s while queued',
  async (change) => {
    const startedAt = performance.now()
    const timings: { stage: string; elapsedMs: number }[] = []
    const mark = (stage: string) => {
      timings.push({ stage, elapsedMs: Math.round(performance.now() - startedAt) })
    }
    if (change === 'off-on') {
      onTestFailed(() => {
        console.error(
          'Chrome queued registry change',
          JSON.stringify({
            lastStage: timings.at(-1)?.stage,
            elapsedMs: Math.round(performance.now() - startedAt),
            timings,
          }),
        )
      })
    }
    mark('fixture start')
    const f = realSharedFixture()
    mark('fixture ready')
    const blocker = deferred()
    const blocking = f.deps.serializer.runExclusive(f.tab.id, () => blocker.promise)
    mark('admission start')
    const call = f.call('fill', { tabId: f.tab.id, ref: 'e1', text: 'fictional', submit: true })
    // The queued operation is admitted; an independent process changes only the fictional registry.
    mark('writer start')
    const child = spawnSync(
      process.execPath,
      [
        '--input-type=module',
        '-e',
        `
    import fs from 'node:fs';
    const file = process.argv[1];
    const data = JSON.parse(fs.readFileSync(file, 'utf8'));
    const profile = data.profiles.find(p => p.name === 'fern');
    if (process.argv[2] === 'off-on') {
      profile.perWorkspace.a.enabled = true;
      profile.perWorkspace.a.enabled = false;
      profile.perWorkspace.a.accessEpoch = Number(profile.perWorkspace.a.accessEpoch ?? 0) + 1;
      fs.writeFileSync(file, JSON.stringify(data));
      profile.perWorkspace.a.enabled = true;
      profile.perWorkspace.a.accessEpoch++;
    } else {
      profile.allowExtensions = false;
      profile.permissionRevision++;
    }
    data.revision++;
    fs.writeFileSync(file, JSON.stringify(data));
  `,
        path.join(f.shared, 'registry.json'),
        change,
      ],
      { encoding: 'utf8', windowsHide: true },
    )
    mark('writer returned')
    expect(child.status, child.stderr).toBe(0)
    mark('queue release')
    blocker.resolve()
    await blocking
    mark('blocker settled')
    await until(() => vi.mocked(f.deps.browser.usePage).mock.calls.length > 0)
    mark('page use entered')
    await f.filling.promise
    mark('fill entered')
    f.filled.resolve()
    mark('fill released')
    await expect(call).resolves.toBeDefined()
    mark('tool settled')
    expect(f.press).toHaveBeenCalledOnce()
    mark('assertions complete')
  },
)
it('launches against the real facade without treating lease or helper bookkeeping as revocation', async () => {
  const f = realSharedFixture()
  const before = f.store.shared!.authorization('fern')
  const browser = new ChromeBrowser({
    dirOf: f.store.dirOf,
    downloadsRoot: f.deps.downloadsRoot,
    acquireLease: f.store.shared!.acquire,
    authorization: f.store.shared!.authorization,
    lockHeld: async () => false,
    launchContext: async () => new Context() as unknown as BrowserContext,
  })
  try {
    await browser.ensure('fern')
    expect(f.store.shared!.authorization('fern')).toBe(before)
    f.store.setHelper('fern', 'off')
    expect(f.store.shared!.authorization('fern')).toBe(before)
    await browser.close('fern')
    expect(f.store.shared!.authorization('fern')).toBe(before)
  } finally {
    await browser.closeAll()
  }
})

it('reuses the shared launch blank page and unwraps Page handles for native boundaries', async () => {
  const context = new Context()
  const page = Object.assign(new EventEmitter(), {
    isClosed: () => false,
    url: () => 'about:blank',
    context: () => context,
  }) as unknown as Page
  context.pages = () => [page]
  const f = browserFixture({ launchContext: async () => context as unknown as BrowserContext })
  try {
    await f.browser.ensure('fern')
    const reused = await f.browser.newPage('fern', { newWindow: false })
    expect(unwrapBrowserHandle(reused)).toBe(page)
    const session = vi.fn(async (passed: Page) => {
      expect(passed).toBe(page)
      return {}
    })
    const guarded = fenceBrowserHandles({ newCDPSession: session }, () => {})
    await guarded.newCDPSession(unwrapBrowserHandle(reused))
    expect(session).toHaveBeenCalledOnce()
  } finally {
    await f.browser.closeAll()
  }
})

it('drops stale passive events while still draining close observers', () => {
  const raw = new EventEmitter()
  let allowed = true
  const guarded = fenceBrowserHandles(raw, () => {
    if (!allowed) throw new Error('revoked')
  })
  const observation = vi.fn()
  const closed = vi.fn()
  const reused = vi.fn()
  guarded.on('request', observation)
  guarded.on('close', closed)
  guarded.on('request', reused)
  guarded.on('close', reused)
  allowed = false
  expect(() => raw.emit('request', { method: () => 'GET' })).not.toThrow()
  expect(observation).not.toHaveBeenCalled()
  raw.emit('close')
  expect(closed).toHaveBeenCalledOnce()
  expect(reused).toHaveBeenCalledOnce()
})

it('releases the macOS reservation when Chrome exits after disconnecting', async () => {
  const release = vi.fn(() => true)
  const exited = deferred<boolean>()
  const releaseAfterExit = vi.fn(() => exited.promise)
  const f = browserFixture({ acquireLease: () => ({ release, releaseAfterExit }) })
  vi.stubGlobal('process', Object.create(process, { platform: { value: 'darwin' } }))
  try {
    await f.browser.ensure('fern')
    f.context.emit('close')
    expect(f.browser.state('fern')).toBeNull()
    expect(release).not.toHaveBeenCalled()
    expect(releaseAfterExit).toHaveBeenCalledOnce()
    exited.resolve(true)
    await exited.promise
    expect(f.launch).toHaveBeenCalledOnce()
  } finally {
    await f.browser.closeAll()
  }
  expect(release).not.toHaveBeenCalled()
})

it('keeps one window watcher when separate authorized tool calls use the same browser', async () => {
  const f = toolFixture()
  if (process.platform === 'darwin')
    vi.stubGlobal('process', Object.create(process, { platform: { value: 'linux' } }))
  const pages = deferred<'pages-closed' | 'timeout'>()
  const wait = vi.fn(() => pages.promise)
  const close = vi.fn(async () => {})
  f.deps.browser.state = () => ({ generation: 1 })
  f.deps.browser.waitAllPagesClosed = wait
  f.deps.browser.close = close
  const [tool] = fenceToolDefs([
    {
      spec: { name: 'fixture', description: '', props: {} },
      async run(_args, deps) {
        watchWindow(deps, 'fern')
        return { json: null }
      },
    },
  ])
  await tool.run({ profile: 'fern' }, f.deps)
  await tool.run({ profile: 'fern' }, f.deps)
  expect(wait).toHaveBeenCalledOnce()
  pages.resolve('pages-closed')
  await new Promise<void>((resolve) => setImmediate(resolve))
  expect(close).toHaveBeenCalledOnce()
})

it('the production factory keeps the same target through permission changes during launch', async () => {
  const f = realSharedFixture()
  f.store.setFlags('fern', { allowExtensions: false, allowSync: false })
  f.store.setHelper('fern', 'off')
  const lock = deferred<boolean>()
  const inspected = deferred()
  const context = new Context()
  const launch = vi.fn(async () => context as unknown as BrowserContext)
  const browser = createChromeBrowser(f.store, silentLogger, undefined, {
    downloadsRoot: f.deps.downloadsRoot,
    lockHeld: () => {
      inspected.resolve()
      return lock.promise
    },
    launchContext: launch,
  })
  try {
    const opening = browser.ensure('fern')
    await inspected.promise
    f.store.setFlags('fern', { enabled: false, allowSettings: true })
    lock.resolve(false)
    await expect(opening).resolves.toBeDefined()
    expect(launch).toHaveBeenCalledOnce()
    expect(context.closed).toBe(false)
  } finally {
    lock.resolve(false)
    await browser.closeAll()
  }
})

it('tool calls make no volume lookup once the plugin has seen the volume, and still refuse a profile change', async () => {
  const lookups = vi.fn(() => 'apfs:11111111-1111-4111-8111-111111111111')
  const f = realSharedFixture(lookups)
  f.filled.resolve()
  lookups.mockClear()
  await f.call('fill', { tabId: f.tab.id, ref: 'e1', text: 'fictional', submit: true })
  await f.call('fill', { tabId: f.tab.id, ref: 'e1', text: 'fictional', submit: true })
  expect(f.press).toHaveBeenCalledTimes(2)
  // Before: a lookup at every check (28 for this fill), each a synchronous osascript on a Mac.
  expect(lookups).not.toHaveBeenCalled()
  // The registry record is still read at every check: a profile change refuses the next call.
  const file = path.join(f.shared, 'registry.json')
  const registry = JSON.parse(fs.readFileSync(file, 'utf8'))
  registry.profiles.find((p: { name: string }) => p.name === 'fern').state = 'deleting'
  registry.revision++
  fs.writeFileSync(file, JSON.stringify(registry))
  await expect(
    f.call('fill', { tabId: f.tab.id, ref: 'e1', text: 'fictional', submit: true }),
  ).rejects.toThrow('unavailable')
  expect(f.press).toHaveBeenCalledTimes(2)
})

it("delivers a running browser's page events without a profile check each, and still checks actions", async () => {
  const lookups = vi.fn(() => 'apfs:11111111-1111-4111-8111-111111111111')
  const f = realSharedFixture(lookups)
  const context = new Context()
  const raw = Object.assign(new EventEmitter(), {
    isClosed: () => false,
    url: () => 'about:blank',
    context: () => context,
    title: async () => 'fictional',
    mainFrame: () => ({}),
  }) as unknown as Page
  context.pages = () => [raw]
  const browser = new ChromeBrowser({
    dirOf: f.store.dirOf,
    downloadsRoot: f.deps.downloadsRoot,
    acquireLease: f.store.shared!.acquire,
    authorization: f.store.shared!.identity,
    lockHeld: async () => false,
    launchContext: async () => context as unknown as BrowserContext,
  })
  try {
    await browser.ensure('fern')
    const page = await browser.newPage('fern', { newWindow: false })
    const seen = vi.fn()
    page.on('console', seen)
    lookups.mockClear()
    for (let i = 0; i < 200; i++) (raw as unknown as EventEmitter).emit('console', { i })
    expect(seen).toHaveBeenCalledTimes(200)
    // Before this change each event ran a full profile check: 200 lookups, each stopping the server.
    expect(lookups).not.toHaveBeenCalled()
    await expect(page.title()).resolves.toBe('fictional')
    // A profile change still refuses the next action on the page.
    const file = path.join(f.shared, 'registry.json')
    const registry = JSON.parse(fs.readFileSync(file, 'utf8'))
    registry.profiles.find((p: { name: string }) => p.name === 'fern').state = 'deleting'
    registry.revision++
    fs.writeFileSync(file, JSON.stringify(registry))
    // The checked handle refuses the call before it reaches Chrome.
    expect(() => page.title()).toThrow('profile authorization changed')
    // A listener that calls into the page after the change drops its event and throws nothing.
    const navigated = vi.fn(() => page.mainFrame())
    page.on('framenavigated', navigated)
    expect(() => (raw as unknown as EventEmitter).emit('framenavigated', {})).not.toThrow()
    expect(navigated).toHaveBeenCalledOnce()
  } finally {
    await browser.closeAll()
  }
})
