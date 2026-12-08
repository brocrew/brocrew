import type { BrowserContext } from 'playwright-core'
import { afterEach, expect, it, vi } from 'vitest'
import * as chromeLiveness from '../src/profiles/chromeLiveness.js'
import { personProfileWithBrowser } from './person-profile-fixture.js'
import {
  Context,
  browserFixture,
  cleanup,
  deferred,
  resetSharedBrowserFixture,
  until,
} from './shared-browser-fixture.js'

afterEach(resetSharedBrowserFixture)
it.each([true, false])(
  'keeps a queued foreign close attached to its original lease (successor=%s)',
  async (takeOver) => {
    const openMayStart = deferred()
    let foreign = true
    const current = vi.fn(() => foreign)
    const quit = vi.fn(async () => true)
    const f = browserFixture({
      foreignCloseTarget: () =>
        foreign
          ? {
              dir: '/fictional/fern',
              owner: { pid: 120, birth: 'fictional birth' },
              current,
              release: async () => true,
            }
          : undefined,
      requestForeignQuit: quit,
    })
    cleanup.push(() => f.browser.closeAll())
    const open = f.browser.exclusive('fern', async () => {
      await openMayStart.promise
      foreign = false
      return takeOver ? f.browser.ensure('fern') : undefined
    })
    await f.browser.requestClose('fern', new AbortController().signal)
    expect(f.browser.closeStatus('fern')).toBe('closing')
    openMayStart.resolve()
    const successor = await open
    await vi.waitFor(() =>
      expect(f.browser.closeStatus('fern')).toBe(takeOver ? 'unconfirmed' : undefined),
    )
    expect(current).toHaveBeenCalledOnce()
    expect(quit).not.toHaveBeenCalled()
    expect(f.context.closed).toBe(false)
    expect(f.browser.state('fern')?.generation).toBe(successor?.generation)
  },
)
it('uses the observed reservation to report a native refusal after the target changes', async () => {
  const nativeReply = deferred()
  let current = true
  const quit = vi.fn(async () => {
    await nativeReply.promise
    return false
  })
  const f = browserFixture({
    foreignCloseTarget: () =>
      current
        ? {
            dir: '/fictional/fern',
            owner: { pid: 120, birth: 'fictional birth' },
            current: () => current,
            release: async () => true,
          }
        : undefined,
    requestForeignQuit: quit,
  })
  cleanup.push(() => f.browser.closeAll())
  await f.browser.requestClose('fern', new AbortController().signal)
  await vi.waitFor(() => expect(quit).toHaveBeenCalledOnce())
  current = false
  nativeReply.resolve()

  await vi.waitFor(() => expect(f.browser.closeStatus('fern', true)).toBe('unconfirmed'))
  expect(f.browser.closeStatus('fern', false)).toBeUndefined()
  expect(f.browser.closeStatus('fern', true)).toBeUndefined()
  expect(f.launch).not.toHaveBeenCalled()
})
function postClose(
  panel: { url: string; adminToken: string },
  signal: AbortSignal = AbortSignal.timeout(1000),
) {
  return fetch(panel.url + '/v1/configuration', {
    method: 'POST',
    headers: { authorization: 'Bearer ' + panel.adminToken, 'content-type': 'application/json' },
    body: JSON.stringify({
      payload: { action: 'close-profile', profile: 'fern' },
      configRevision: 0,
    }),
    signal,
  })
}
it('requests native graceful close and keeps ordinary Open off that generation until exit proof', async () => {
  const sweep = vi.fn(async () => {})
  const f = browserFixture({ killChrome: sweep })
  const managedClose = vi.spyOn(f.context, 'close')
  const send = vi.fn(async () => ({}))
  const connected = vi.fn(() => true)
  await f.browser.ensure('fern')
  Object.assign(f.context.driver, {
    isConnected: connected,
    newBrowserCDPSession: vi.fn(async () => ({ send, detach: async () => {} })),
  })
  const listing = deferred<string | null>()
  f.release.mockReturnValueOnce(false)
  vi.spyOn(chromeLiveness, 'readChromeProcessList').mockReturnValue(listing.promise)
  vi.spyOn(chromeLiveness, 'inspectChrome').mockReturnValue('ended')
  const tab = deferred()
  const operation = f.browser.operate('fern', () => tab.promise)
  const cancelled = new AbortController()
  cancelled.abort(new Error('close cancelled'))
  await expect(f.browser.requestClose('fern', cancelled.signal)).rejects.toThrow('close cancelled')
  expect(f.browser.closeStatus('fern')).toBeUndefined()
  const held = deferred()
  const serialized = f.browser.exclusive('fern', () => held.promise)
  const panel = await personProfileWithBrowser(cleanup, () => f.browser)
  const accepted = new AbortController()
  let acknowledged = false
  try {
    const response = await postClose(
      panel,
      AbortSignal.any([accepted.signal, AbortSignal.timeout(1000)]),
    )
    expect(await response.json()).toEqual({ applied: true })
    accepted.abort()
    expect(f.browser.closeStatus('fern')).toBe('closing')
    expect(send).not.toHaveBeenCalled()
    held.resolve()
    await serialized
    expect(send).not.toHaveBeenCalled()
    acknowledged = true
  } finally {
    held.resolve()
    tab.resolve()
    await operation
    if (!acknowledged) {
      connected.mockReturnValue(false)
      f.context.emit('close')
      f.context.driver.emit('disconnected')
      listing.resolve('fictional listing')
    }
  }
  await until(() => send.mock.calls.length === 1)
  expect(send).toHaveBeenCalledWith('Browser.close')
  expect(f.browser.closeStatus('fern')).toBe('closing')
  const open = new AbortController()
  const opened = vi.spyOn(open.signal, 'addEventListener')
  const waiting = expect(f.browser.ensure('fern', open.signal)).rejects.toThrow('open cancelled')
  await until(() => opened.mock.calls.some(([event]) => event === 'abort'))
  open.abort(new Error('open cancelled'))
  await waiting
  expect(managedClose).not.toHaveBeenCalled()
  expect(sweep).not.toHaveBeenCalled()
  connected.mockReturnValue(false)
  f.context.emit('close')
  f.context.driver.emit('disconnected')
  expect(f.browser.closeStatus('fern')).toBe('closing')
  expect(f.release).not.toHaveBeenCalled()
  listing.resolve('fictional listing')
  await until(() => f.release.mock.calls.length === 1)
  expect(f.release).toHaveBeenCalledWith('confirmed')
  expect(f.browser.closeStatus('fern')).toBe('unconfirmed')
  await f.browser.requestClose('fern', new AbortController().signal)
  await until(() => f.browser.closeStatus('fern') === undefined)
  expect(f.release).toHaveBeenCalledTimes(2)
  expect(send).toHaveBeenCalledOnce()
})
it.each(['queued', 'launching'])('accepts Close while a local Open is %s', async (phase) => {
  const context = new Context()
  const admitted = deferred<BrowserContext>()
  const entered = deferred()
  const connected = vi.fn(() => true)
  const sendClose = vi.fn(async () => {
    connected.mockReturnValue(false)
    context.emit('close')
    context.driver.emit('disconnected')
  })
  Object.assign(context.driver, {
    isConnected: connected,
    newBrowserCDPSession: async () => ({
      on() {},
      detach: async () => {},
      async send(command: string) {
        if (command === 'Browser.close') await sendClose()
        return {}
      },
    }),
  })
  const { browser } = browserFixture({
    acquireLease: undefined,
    launchContext: () => {
      entered.resolve()
      return admitted.promise
    },
  })
  vi.spyOn(chromeLiveness, 'readChromeProcessList').mockResolvedValue('fictional listing')
  vi.spyOn(chromeLiveness, 'inspectChrome').mockReturnValue('ended')
  const panel = await personProfileWithBrowser(cleanup, () => browser)
  const mayStart = deferred()
  const holding = browser.exclusive('fern', () => mayStart.promise)
  const opening = browser.exclusive('fern', () => browser.ensure('fern'))
  if (phase === 'launching') {
    mayStart.resolve()
    await entered.promise
  }
  try {
    const response = await postClose(panel)
    expect(await response.json()).toEqual({ applied: true })
    expect(browser.closeStatus('fern')).toBe('closing')
    expect(sendClose).not.toHaveBeenCalled()
  } finally {
    mayStart.resolve()
    admitted.resolve(context as unknown as BrowserContext)
    await holding
    await opening
  }
  await until(() => browser.state('fern') === null && browser.closeStatus('fern') === undefined)
  expect(sendClose).toHaveBeenCalledOnce()
  expect(context.closed).toBe(false)
})
it('rolls back a managed launch that resolves after the Open request was cancelled', async () => {
  const context = new Context()
  const admitted = deferred<BrowserContext>()
  const launch = vi.fn(() => admitted.promise)
  const f = browserFixture({ launchContext: launch })
  const request = new AbortController()
  const aborted = expect(f.browser.ensure('fern', request.signal)).rejects.toThrow('open cancelled')
  await vi.waitFor(() => expect(launch).toHaveBeenCalledOnce())
  request.abort(new Error('open cancelled'))
  admitted.resolve(context as unknown as BrowserContext)
  await aborted
  await until(() => f.release.mock.calls.length === 1)
  expect(context.closed).toBe(true)
  expect(f.browser.state('fern')).toBeNull()
})
