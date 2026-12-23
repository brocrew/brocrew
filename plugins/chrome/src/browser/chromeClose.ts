import { setTimeout as delay } from 'node:timers/promises'
import type { Browser, BrowserContext } from 'playwright-core'
import { inspectChrome, readChromeProcessList } from '../profiles/chromeLiveness.js'
import type { Logger } from '../logger.js'
import type { SharedCloseTarget } from '../profiles/sharedTypes.js'
import type { requestMacProfileQuit } from './macProfileQuit.js'
import { untilAbort } from './waitForBrowser.js'

export interface ClosingBrowser {
  ctx: BrowserContext | null
  generation: number
  closed: Promise<boolean>
  exited: AbortSignal
  graceful: boolean
  /** It ran out of time. The next call that needs this Chrome gone looks again. */
  failed?: boolean
  foreign?: boolean
  sweep?: Promise<boolean>
}

export function startChromeClose(
  ctx: BrowserContext | null,
  generation: number,
  graceful: (() => Promise<void>) | undefined,
  finish: (closing: ClosingBrowser) => void,
): ClosingBrowser {
  const exit = new AbortController()
  const closing: ClosingBrowser = {
    ctx,
    generation,
    exited: exit.signal,
    graceful: graceful !== undefined,
    closed: Promise.resolve()
      .then(() => (graceful ? graceful() : ctx?.close()))
      .then(
        async () => {
          exit.abort()
          await closing.sweep
          finish(closing)
          return !closing.failed
        },
        () => {
          closing.failed = true
          return false
        },
      ),
  }
  return closing
}

export async function closeChromiumGracefully(
  browser: Browser | null,
  dir: string,
  timeoutMs: number,
): Promise<void> {
  const signal = AbortSignal.timeout(timeoutMs)
  if (browser?.isConnected()) {
    let onDisconnected!: () => void
    const disconnected = new Promise<void>((resolve) => {
      onDisconnected = resolve
      browser.once('disconnected', onDisconnected)
    })
    try {
      const session = await untilAbort(browser.newBrowserCDPSession(), signal, (late) => {
        void late.detach().catch(() => undefined)
      })
      try {
        // Chrome can be gone before it replies; Playwright then never settles this call.
        await Promise.race([untilAbort(session.send('Browser.close'), signal), disconnected])
      } catch (error) {
        if (browser.isConnected() || signal.aborted) throw error
      } finally {
        void session.detach().catch(() => undefined)
      }
      if (browser.isConnected()) await untilAbort(disconnected, signal)
    } finally {
      browser.off('disconnected', onDisconnected)
    }
  }
  await waitForChromeExit(dir, signal)
}

async function waitForChromeExit(dir: string, signal: AbortSignal): Promise<void> {
  for (;;) {
    signal.throwIfAborted()
    const listing = await readChromeProcessList(signal)
    signal.throwIfAborted()
    if (inspectChrome(dir, { list: () => listing }) === 'ended') return
    await delay(500, undefined, { signal })
  }
}

export async function settleManagedChromeClose(
  e: { ctx: BrowserContext | null; closing?: ClosingBrowser; endedHooks: Array<() => void> },
  ctx: BrowserContext | null,
  closing: ClosingBrowser,
  closed: Promise<{ ok: boolean }>,
  options: {
    closeMs: number
    exitGraceMs: number
    logger: Logger
    killChrome(signal: AbortSignal): Promise<void>
  },
  signal?: AbortSignal,
): Promise<void> {
  const { closeMs, exitGraceMs, logger, killChrome } = options
  const { generation } = closing
  let graceTimer: ReturnType<typeof setTimeout> | undefined
  let startGrace!: () => void
  const lingering = new Promise<{
    ok: false
    lingered: true
  }>((resolve) => {
    startGrace = () => {
      graceTimer = setTimeout(() => resolve({ ok: false, lingered: true }), exitGraceMs)
      graceTimer.unref?.()
    }
  })
  if (e.ctx === ctx) e.endedHooks.push(startGrace)
  else startGrace()
  let first: Awaited<typeof closed> | Awaited<typeof lingering>
  try {
    const waiting = Promise.race([closed, lingering])
    first = await (signal ? untilAbort(waiting, signal) : waiting)
  } finally {
    if (graceTimer) clearTimeout(graceTimer)
    const index = e.endedHooks.indexOf(startGrace)
    if (index >= 0) e.endedHooks.splice(index, 1)
  }
  if (!first.ok && e.closing === closing) {
    logger.warn(
      'lingered' in first
        ? 'Chrome disconnected but did not exit, ending the process'
        : 'browser close timed out, ending the Chrome process',
      {
        generation,
        ...('lingered' in first ? { graceMs: exitGraceMs } : { closeMs: closeMs }),
      },
    )
    // One sweep owns this generation. A later caller can resume an aborted sweep
    // only after the earlier listing has settled.
    while (e.closing === closing && !closing.exited.aborted) {
      signal?.throwIfAborted()
      const stopping = signal ? AbortSignal.any([signal, closing.exited]) : closing.exited
      closing.sweep ??= killChrome(stopping).then(
        () => true,
        () => {
          if (stopping.aborted) {
            if (closing.exited.aborted) return true
            closing.sweep = undefined
            return false
          }
          logger.warn('ending the Chrome process failed', { generation })
          return true
        },
      )
      const ended = await (signal ? untilAbort(closing.sweep, signal) : closing.sweep)
      if (ended) break
    }
  }
  const sweep = closing.sweep
  if (sweep) await (signal ? untilAbort(sweep, signal) : sweep)
  // An abandoned caller must not write or delete. A later close can finish the same teardown.
  signal?.throwIfAborted()
}

export function beginForeignChromeClose(
  e: { generation: number; closing?: ClosingBrowser; foreignCloseFailed?: boolean },
  target: SharedCloseTarget,
  quit: typeof requestMacProfileQuit,
  shutdown: AbortSignal,
  closeMs: number,
  finish: (closing: ClosingBrowser) => void,
): void {
  const request = async () => {
    const signal = AbortSignal.any([shutdown, AbortSignal.timeout(closeMs)])
    if (!(await quit(target.dir, target.owner, target.current, signal)))
      throw new Error("Didn't close.")
    await waitForChromeExit(target.dir, signal)
    if (!(await target.release(signal))) throw new Error("Didn't close.")
  }
  const closing = startChromeClose(null, e.generation, request, finish)
  closing.foreign = true
  e.closing = closing
  void closing.closed.then((ok) => {
    if (ok || e.closing !== closing) return
    e.closing = undefined
    e.foreignCloseFailed = true
  })
}
