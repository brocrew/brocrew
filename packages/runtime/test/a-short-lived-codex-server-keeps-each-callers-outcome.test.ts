import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { CodexIncoming, CodexTransport } from '../src/codex'
import { AsyncQueue } from '../src/internal/async-queue'
import { StdioExited } from '../src/internal/stdio-transport'
import { startFailureOf } from '../src/runtime'
import {
  changeCodexKeyInHome,
  probeCodexAuthInHome,
  startCodexLogin,
} from '../src/codex/codex-login'
import { CodexRuntime } from '../src/codex/runtime-parts/codex-runtime-class'
import { MODEL_PROBE_TIMEOUT_MS } from '../src/codex/runtime-parts/model-catalogue'
import { beginCodexHomeBoot, resetCodexHomeBoots } from '../src/codex/home-boot'

/**
 * 🔴 **528 · each short-lived Codex server keeps its caller's outcome** — the sign-in start, the
 * sign-in check, the key change and the model list each enter the home's boot gate, spawn an
 * app-server, tie it to the caller's signal, ask it to initialize under a deadline, and let it go.
 * These pin what each caller answers when a step fails, the order its teardown runs in, and the turn
 * each request is sent in, so the steps can be shared without any caller noticing.
 */

/**
 * A scripted app-server: answers what it is given, leaves the rest pending until it is closed, and
 * refuses what is asked after it is closed, as a closed transport does without writing the request.
 */
class ScriptedServer implements CodexTransport {
  private readonly incomingQueue = new AsyncQueue<CodexIncoming>()
  private readonly waiting: ((error: Error) => void)[] = []
  private readonly held = new Map<string, (value: unknown) => void>()
  readonly asked: string[] = []
  readonly told: string[] = []
  /** What reached the server, in order: `ask <method>`, `tell <method>`, `close`. */
  readonly log: string[] = []
  closed = 0
  /** What each close gave it to finish; undefined is the usual time. */
  readonly given: (number | undefined)[] = []
  closing: (() => Promise<void>) | undefined

  constructor(
    private readonly answers: Readonly<Record<string, unknown>>,
    private readonly holding: readonly string[] = [],
  ) {}

  request(method: string): Promise<unknown> {
    if (this.closed > 0) return Promise.reject(new Error('app-server closed'))
    this.asked.push(method)
    this.log.push(`ask ${method}`)
    if (this.holding.includes(method)) {
      return new Promise((resolve, reject) => {
        this.held.set(method, resolve)
        this.waiting.push(reject)
      })
    }
    if (method in this.answers) return Promise.resolve(this.answers[method])
    return new Promise((_, reject) => {
      this.waiting.push(reject)
    })
  }
  /** Answer a held request now. */
  answer(method: string): void {
    this.held.get(method)?.(this.answers[method])
  }
  notify(method: string): void {
    this.told.push(method)
    this.log.push(`tell ${method}`)
  }
  respond(): void {}
  respondError(): void {}
  incoming(): AsyncIterable<CodexIncoming> {
    return this.incomingQueue
  }
  close(exitGraceMs?: number): Promise<void> | void {
    this.closed += 1
    this.given.push(exitGraceMs)
    this.log.push('close')
    for (const reject of this.waiting.splice(0)) reject(new Error('app-server closed'))
    this.incomingQueue.close()
    return this.closing?.()
  }
}

const ANSWERS = {
  initialize: { codexHome: 'fictional' },
  getAuthStatus: { authMethod: 'apikey', authToken: null, requiresOpenaiAuth: true },
  'account/read': { account: null },
  'account/login/start': { loginId: 'login_fictional', authUrl: 'https://auth.example.invalid/x' },
  'account/login/cancel': { status: 'canceled' },
  'account/logout': {},
  'model/list': { data: [], nextCursor: null },
}

describe('528 · a short-lived Codex server keeps each caller’s outcome', () => {
  let root: string
  let home: string
  let servers: ScriptedServer[]

  beforeEach(() => {
    resetCodexHomeBoots()
    root = mkdtempSync(join(tmpdir(), 'brobot2-short-lived-'))
    home = join(root, 'codex')
    servers = []
  })
  afterEach(() => {
    vi.useRealTimers()
    resetCodexHomeBoots()
    rmSync(root, { recursive: true, force: true })
  })

  const serving =
    (answers: Readonly<Record<string, unknown>>, closing?: () => Promise<void>) =>
    (): CodexTransport => {
      const server = new ScriptedServer(answers)
      server.closing = closing
      servers.push(server)
      return server
    }
  const failingToSpawn = (): CodexTransport => {
    throw new Error('fictional spawn failure')
  }

  it('a model list whose program exits says the program did not start, with what it printed', async () => {
    const server = new ScriptedServer({})
    server.request = () =>
      Promise.reject(new StdioExited('codex app-server exited', 'no space left on device'))
    const failure: unknown = await new CodexRuntime(() => server)
      .listModels({ providerHome: home })
      .catch((error: unknown) => error)
    expect(startFailureOf(failure)).toMatchObject({
      printed: 'no space left on device',
      programEnded: true,
    })
  })

  /** The gate is free when an already-aborted waiter is still granted it. */
  async function gateIsFree(): Promise<boolean> {
    try {
      ;(await beginCodexHomeBoot(home, { signal: AbortSignal.abort() }))()
      return true
    } catch {
      return false
    }
  }

  describe('a spawn that throws after the gate let it in releases the gate', () => {
    it('the sign-in check answers unknown, with the spawn’s own words', async () => {
      expect(await probeCodexAuthInHome(failingToSpawn, home, home)).toEqual({
        state: 'unknown',
        reason:
          "could not start Codex to ask about this profile's sign-in: fictional spawn failure",
      })
      expect(await gateIsFree()).toBe(true)
    })

    it('the key change says Codex could not be started', async () => {
      expect(await changeCodexKeyInHome(failingToSpawn, home)).toEqual({
        ok: false,
        reason: 'Codex could not be started to log this profile out.',
      })
      expect(await gateIsFree()).toBe(true)
    })

    it('the sign-in start and the model list reject with the spawn’s error', async () => {
      await expect(startCodexLogin(failingToSpawn, home, home)).rejects.toThrow(
        'fictional spawn failure',
      )
      expect(await gateIsFree()).toBe(true)
      await expect(
        new CodexRuntime(failingToSpawn).listModels({ providerHome: home }),
      ).rejects.toThrow('fictional spawn failure')
      expect(await gateIsFree()).toBe(true)
    })
  })

  describe('teardown lets the gate go before the close settles, and waits for the close', () => {
    for (const [path, run] of [
      [
        'the sign-in check',
        (factory: () => CodexTransport) => probeCodexAuthInHome(factory, home, home),
      ],
      ['the key change', (factory: () => CodexTransport) => changeCodexKeyInHome(factory, home)],
      [
        'the model list',
        (factory: () => CodexTransport) =>
          new CodexRuntime(factory).listModels({ providerHome: home }),
      ],
    ] as const) {
      it(path, async () => {
        let letClose = (): void => {}
        const closing = new Promise<void>((resolve) => {
          letClose = resolve
        })
        let settled = false
        const call = run(serving(ANSWERS, () => closing)).then(() => {
          settled = true
        })
        await vi.waitFor(() => expect(servers[0]?.closed).toBe(1))
        expect(await gateIsFree(), 'the gate is free while the close is still running').toBe(true)
        expect(settled, 'the call waits for its close').toBe(false)
        letClose()
        await call
        expect(settled).toBe(true)
        expect(servers[0]!.closed).toBe(1)
      })
    }
  })

  describe('a close that fails is the caller’s answer, even after a successful call', () => {
    const failingClose = (): Promise<void> => Promise.reject(new Error('fictional close failure'))
    it('on the sign-in check, the key change and the model list', async () => {
      await expect(
        probeCodexAuthInHome(serving(ANSWERS, failingClose), home, home),
      ).rejects.toThrow('fictional close failure')
      await expect(changeCodexKeyInHome(serving(ANSWERS, failingClose), home)).rejects.toThrow(
        'fictional close failure',
      )
      await expect(
        new CodexRuntime(serving(ANSWERS, failingClose)).listModels({ providerHome: home }),
      ).rejects.toThrow('fictional close failure')
      expect(await gateIsFree()).toBe(true)
    })
  })

  describe('one that is cut off may finish what it is saving, and nobody waits for it', () => {
    const neverCloses = (): Promise<void> => new Promise(() => {})
    for (const [path, run] of [
      [
        'the sign-in check',
        (factory: () => CodexTransport, signal: AbortSignal) =>
          probeCodexAuthInHome(factory, home, home, signal),
      ],
      [
        'the model list',
        (factory: () => CodexTransport, signal: AbortSignal) =>
          new CodexRuntime(factory).listModels({ providerHome: home, signal }),
      ],
    ] as const) {
      it(path, async () => {
        const stopping = new AbortController()
        const call = Promise.allSettled([
          run(serving({ initialize: ANSWERS.initialize }, neverCloses), stopping.signal),
        ])
        await vi.waitFor(() => expect(servers[0]?.asked.length).toBeGreaterThan(1))
        stopping.abort()
        await call
        expect(servers[0]!.given[0]).toBe(15_000)
        expect(await gateIsFree()).toBe(true)
      })
    }

    it('the sign-in check at its own limit', async () => {
      const answer = await probeCodexAuthInHome(
        serving({ initialize: ANSWERS.initialize }, neverCloses),
        home,
        home,
        undefined,
        50,
      )
      expect(answer).toMatchObject({ state: 'unknown', timedOut: true })
      expect(servers[0]!.given).toEqual([15_000])
    })
  })

  it('an abort while the key change is handshaking closes its server, and says it could not start', async () => {
    const stopping = new AbortController()
    const changing = changeCodexKeyInHome(serving({}), home, stopping.signal)
    await vi.waitFor(() => expect(servers[0]?.asked).toEqual(['initialize']))
    stopping.abort()
    expect(servers[0]!.closed, 'the abort reached the server, not only its awaiter').toBe(1)
    expect(await changing).toEqual({
      ok: false,
      reason: 'Codex could not be started to log this profile out.',
    })
    expect(await gateIsFree()).toBe(true)
  })

  describe('an abort queued between two steps lands after the request it follows', () => {
    const callers = [
      [
        'the sign-in start',
        'ask account/login/start',
        (factory: () => CodexTransport, signal: AbortSignal) =>
          startCodexLogin(factory, home, home, signal),
      ],
      [
        'the sign-in check',
        'ask getAuthStatus',
        (factory: () => CodexTransport, signal: AbortSignal) =>
          probeCodexAuthInHome(factory, home, home, signal),
      ],
      [
        'the key change',
        'ask account/logout',
        (factory: () => CodexTransport, signal: AbortSignal) =>
          changeCodexKeyInHome(factory, home, signal),
      ],
      [
        'the model list',
        'tell initialized',
        (factory: () => CodexTransport, signal: AbortSignal) =>
          new CodexRuntime(factory).listModels({ providerHome: home, signal }),
      ],
    ] as const

    for (const [path, , run] of callers) {
      it(`${path} sends initialize in the turn it spawns`, async () => {
        const stopping = new AbortController()
        const factory = (): CodexTransport => {
          const server = new ScriptedServer({})
          servers.push(server)
          queueMicrotask(() => {
            stopping.abort()
          })
          return server
        }
        await Promise.resolve(run(factory, stopping.signal)).catch(() => {})
        expect(servers[0]!.log.slice(0, 2)).toEqual(['ask initialize', 'close'])
      })
    }

    for (const [path, next, run] of callers) {
      it(`${path} takes its next step in the turn initialize answers`, async () => {
        const stopping = new AbortController()
        const factory = (): CodexTransport => {
          const server = new ScriptedServer(ANSWERS, ['initialize'])
          servers.push(server)
          return server
        }
        const call = Promise.resolve(run(factory, stopping.signal)).catch(() => {})
        await vi.waitFor(() => expect(servers[0]?.asked).toEqual(['initialize']))
        servers[0]!.answer('initialize')
        // Two hops: one for the deadline's own hand-off, one for the caller's await.
        queueMicrotask(() => {
          queueMicrotask(() => {
            stopping.abort()
          })
        })
        await call
        expect(servers[0]!.log.slice(0, 2)).toEqual(['ask initialize', next])
        expect(servers[0]!.log).toContain('close')
      })
    }
  })

  it('a model list whose server never initializes stops at its own deadline and closes it once', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] })
    const listing = new CodexRuntime(serving({})).listModels({ providerHome: home })
    listing.catch(() => {})
    await vi.advanceTimersByTimeAsync(MODEL_PROBE_TIMEOUT_MS)
    await expect(listing).rejects.toThrow(
      `codex initialize did not answer within ${String(MODEL_PROBE_TIMEOUT_MS)}ms`,
    )
    vi.useRealTimers()
    expect(servers[0]!.closed).toBe(1)
    expect(servers[0]!.told, 'nothing is said before it initializes').toEqual([])
    expect(await gateIsFree()).toBe(true)
  })

  it('a model list calls its factory through the runtime that holds it', async () => {
    const calledOn: unknown[] = []
    const make = serving(ANSWERS)
    const runtime = new CodexRuntime(function (this: unknown): CodexTransport {
      calledOn.push(this)
      return make()
    })
    expect(await runtime.listModels({ providerHome: home })).toEqual([])
    expect(calledOn).toEqual([runtime])
  })

  it('a model list tells its server it is initialized, then lists, and closes it', async () => {
    expect(await new CodexRuntime(serving(ANSWERS)).listModels({ providerHome: home })).toEqual([])
    expect(servers[0]!.asked).toEqual(['initialize', 'model/list'])
    expect(servers[0]!.told).toEqual(['initialized'])
    expect(servers[0]!.closed).toBe(1)
  })

  it('a sign-in start keeps its server after it answers, and lets the gate go', async () => {
    const { login, start } = await startCodexLogin(serving(ANSWERS), home, home)
    expect(start).toEqual({ loginId: 'login_fictional', authUrl: 'https://auth.example.invalid/x' })
    expect(servers[0]!.closed, 'the browser reply still needs it').toBe(0)
    expect(await gateIsFree()).toBe(true)
    await login.cancel()
    expect(servers[0]!.closed).toBe(1)
  })
})
