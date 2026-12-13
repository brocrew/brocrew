import { afterEach, describe, expect, it, vi } from 'vitest'
import { FakeRuntime, type FakeSessionHandle } from '@brobot2/runtime/testing'
import { NO_DISCOVERY } from '../src/main/adopt/discover-sessions'
import { NULL_SESSION_STORE } from './lib/null-session-store'
import {
  LimitsReaderLifetime,
  type LimitsReader,
} from '../src/main/database/limits-reader-lifetime'
import type { LimitsReadInput, LimitsReadResult } from '../src/main/database/limits-read-protocol'
import { RuntimeHost } from '../src/main/runtime/runtime-host'
import { executeRuntimeCommand } from '../src/main/runtime/ipc'
import { providerConditions } from '../src/shared/provider-limit'
import { usageSays } from '../src/renderer/src/lib/usage-limit'

class Reader implements LimitsReader {
  readonly calls: LimitsReadInput[] = []
  readonly whenExited: Promise<void>
  private exit!: () => void
  private resolve!: (value: LimitsReadResult) => void
  constructor() {
    this.whenExited = new Promise((resolve) => {
      this.exit = resolve
    })
  }
  execute(input: LimitsReadInput): Promise<LimitsReadResult> {
    this.calls.push(input)
    return new Promise((resolve) => {
      this.resolve = resolve
    })
  }
  finish(rows: LimitsReadResult['display']['rows'] = []) {
    const input = this.calls.at(-1)!
    const walk = {
      walk: 'every-provider-wall-recently-recorded' as const,
      rows,
      ledgers: 1,
      rowsUnread: 0,
    }
    this.resolve({
      ...input,
      inputCapturedAt: input.capturedAt,
      readStartedAt: 20,
      snapshotPinStartedAt: 21,
      snapshotPinnedAt: 22,
      evaluatedAt: 23,
      readFinishedAt: 24,
      canonical: walk,
      display: walk,
      measured: { rows: 0, bytes: 0, statements: 1 },
    })
  }
  stop(): Promise<void> {
    this.exit()
    return this.whenExited
  }
}

const hosts: RuntimeHost[] = []
afterEach(async () => {
  for (const host of hosts.splice(0)) await host.closeAll()
  vi.restoreAllMocks()
})
const drain = async () => {
  for (let n = 0; n < 8; n++) await new Promise<void>((resolve) => setImmediate(resolve))
}

function fixture(runtime = new FakeRuntime('claude')) {
  const reader = new Reader()
  const lifetime = new LimitsReaderLifetime('fictional.sqlite', () => reader)
  const canonical = vi.fn(() => {
    throw new Error('a display call must not read the writer')
  })
  let clock = 10
  const host = new RuntimeHost({
    store: { ...NULL_SESSION_STORE, providerLimitsSeen: canonical },
    limitsReader: lifetime,
    now: () => ++clock,
    discoverSessions: NO_DISCOVERY,
    createRuntime: () => runtime,
    resolveCwd: () => '/fictional',
    prepareProviderHome: () => '/fictional',
    providerHomePath: () => '/fictional',
    nativeTranscriptPath: () => null,
    exportDirectory: () => '/fictional',
    newSessionId: () => 'fictional',
    readProviderConfig: () => ({
      home: '/fictional',
      homeEnv: 'CLAUDE_CONFIG_DIR',
      model: 'fictional',
      authNote: null,
      files: [],
    }),
  })
  hosts.push(host)
  const sink = {
    ownerId: 'fictional-window',
    alive: true,
    aPersonIsBehindIt: true,
    send: () => {},
    sendLiveness: () => {},
  }
  return { host, reader, lifetime, canonical, sink }
}

describe('the window display door is independent of current and admission facts', () => {
  it('captures the known account life and each reading’s account for the production worker without reading the writer', async () => {
    const runtime = new FakeRuntime('codex')
    const start = runtime.start.bind(runtime)
    let started: FakeSessionHandle | undefined
    vi.spyOn(runtime, 'start').mockImplementation(async (options) => {
      const handle = await start(options)
      Object.defineProperty(handle, 'signInTag', { value: () => 'fern-account' })
      started = handle
      return handle
    })
    const { host, reader, sink, canonical } = fixture(runtime)
    const { sessionId } = await host.createSession({ provider: 'codex' }, sink)
    started!.simulateProviderUsage([{ window: 'a 7-day window', usedPercent: 11, resetsAt: null }])
    await drain()
    const answer = host.readLimitsDisplay()
    await drain()
    expect(reader.calls.at(-1)?.accountLives).toContainEqual({
      sessionId,
      since: expect.any(Number),
      account: 'codex:sign-in:fern-account',
    })
    expect(reader.calls.at(-1)?.usage.codex).toEqual([
      expect.objectContaining({
        window: 'a 7-day window',
        usedPercent: 11,
        account: 'fern-account',
      }),
    ])
    reader.finish()
    expect(await answer).toMatchObject({ is: 'read' })
    expect(canonical).not.toHaveBeenCalled()
  })

  it('projects worker display diagnostics after validation without changing canonical rows', async () => {
    const { host, reader, canonical, sink } = fixture()
    const wall = {
      provider: 'claude' as const,
      window: 'seven_day',
      standing: 'about-to-stop' as const,
      resetsAt: 60_000,
      said: 'claude is approaching its rate limit (seven_day) — 93% used; resets 1970-01-01T00:01:00.000Z',
      at: 10,
    }
    const pending = host.readLimitsDisplay()
    await drain()
    reader.finish([wall])
    const answer = await pending
    expect(answer.is).toBe('read')
    if (answer.is !== 'read') throw new Error('Expected the supplied worker display')
    expect(answer.reading.walked.rows).toEqual([
      { ...wall, meaning: { word: 'weekly', used: 93, untimed: false } },
    ])
    const [condition] = providerConditions(answer.reading.walked.rows, answer.reading.evaluatedAt)
    expect(usageSays(condition!, answer.reading.evaluatedAt)).toContain('weekly limit (93% used)')
    expect(condition?.said).toEqual([wall.said])
    expect(wall).not.toHaveProperty('meaning')
    expect(canonical).not.toHaveBeenCalled()
    const legacy = executeRuntimeCommand(host, sink, { kind: 'limitsForAPerson' })
    await drain()
    reader.finish([wall])
    expect(await legacy).toMatchObject({
      rows: [{ ...wall, meaning: { word: 'weekly', used: 93, untimed: false } }],
    })
    expect(canonical).not.toHaveBeenCalled()
  })

  it('the legacy limits IPC also awaits the worker without reading its writer', async () => {
    const { host, reader, sink, canonical } = fixture()
    const answer = executeRuntimeCommand(host, sink, { kind: 'limitsForAPerson' })
    await drain()
    expect(reader.calls).toHaveLength(1)
    expect(canonical).not.toHaveBeenCalled()
    reader.finish()
    expect(await answer).toEqual({
      walk: 'every-provider-wall-recently-recorded',
      rows: [],
      ledgers: 1,
      rowsUnread: 0,
    })
    expect(canonical).not.toHaveBeenCalled()
  })

  it('the actual IPC door remains pending without opening the writer and returns dated evidence', async () => {
    const { host, reader, canonical, sink } = fixture()
    let settled = false
    const answer = executeRuntimeCommand(host, sink, { kind: 'readLimitsDisplay' }).then(
      (value) => {
        settled = true
        return value
      },
    )
    await drain()
    expect(reader.calls).toHaveLength(1)
    expect(settled).toBe(false)
    expect(canonical).not.toHaveBeenCalled()
    reader.finish()
    expect(await answer).toMatchObject({
      is: 'read',
      reading: {
        operation: 1,
        evaluatedAt: 23,
        pinStartedAt: 21,
        pinFinishedAt: 22,
        walked: { ledgers: 1 },
      },
    })
    expect(canonical).not.toHaveBeenCalled()
  })

  it('coalesced callers carry the actual selected operation and capture time', async () => {
    const { host, reader } = fixture()
    const first = host.readLimitsDisplay()
    await drain()
    const second = host.readLimitsDisplay()
    const third = host.readLimitsDisplay()
    reader.finish()
    expect(await first).toMatchObject({ is: 'read', reading: { operation: 1 } })
    await drain()
    expect(reader.calls.map((input) => input.operation)).toEqual([1, 3])
    reader.finish()
    const expected = { is: 'read', reading: { operation: 3, usageAt: reader.calls[1]!.capturedAt } }
    expect(await second).toMatchObject(expected)
    expect(await third).toMatchObject(expected)
  })

  it('sign-in changes refuse old replies and the following read uses the new scope', async () => {
    const { host, reader, lifetime, canonical } = fixture()
    const old = host.readLimitsDisplay()
    await drain()
    lifetime.signInChanged()
    expect(await old).toEqual({ is: 'unavailable', databaseEpoch: 1, signInEpoch: 2 })
    reader.finish()
    const fresh = host.readLimitsDisplay()
    await drain()
    expect(reader.calls.at(-1)?.signInEpoch).toBe(2)
    reader.finish()
    expect(await fresh).toMatchObject({ is: 'read', reading: { signInEpoch: 2 } })
    expect(canonical).not.toHaveBeenCalled()
  })

  it('quit owns worker exit and the public display door is refused afterwards', async () => {
    const { host, reader, sink } = fixture()
    const stop = vi.spyOn(reader, 'stop')
    const read = host.readLimitsDisplay()
    await drain()
    expect(reader.calls).toHaveLength(1)
    reader.finish()
    expect(await read).toMatchObject({ is: 'read' })
    await host.closeAll()
    expect(stop).toHaveBeenCalledTimes(1)
    await expect(executeRuntimeCommand(host, sink, { kind: 'readLimitsDisplay' })).rejects.toThrow()
  })
})
