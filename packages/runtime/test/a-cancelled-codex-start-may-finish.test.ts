import { mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { CodexRuntime } from '../src/codex'
import { resetCodexHomeBoots } from '../src/codex/home-boot'
import { FakeTransport } from './helpers/fake-codex-transport'

/** Never answers what it `holds`, and is gone only once the test says so. */
class SlowCodex extends FakeTransport {
  readonly closedWithin: (number | undefined)[] = []
  gone!: () => void
  private stopWaiting!: (error: Error) => void
  private readonly closed = new Promise<void>((resolve) => (this.gone = resolve))

  constructor(home: string, holds: string) {
    super()
    this.codexHome = home
    const held = new Promise((_, reject) => (this.stopWaiting = reject))
    held.catch(() => {})
    this.onRequest(holds, () => held)
  }
  asked(method: string): boolean {
    return this.requests.some((request) => request.method === method)
  }
  override close(exitGraceMs?: number): Promise<void> {
    this.closedWithin.push(exitGraceMs)
    this.stopWaiting(new Error('transport closed'))
    void super.close()
    return this.closed
  }
}

describe('a Codex start that is cancelled', () => {
  let home: string
  let spawned: SlowCodex[]
  const stopping = () => new AbortController()

  beforeEach(() => {
    resetCodexHomeBoots()
    home = realpathSync(mkdtempSync(join(tmpdir(), 'brobot2-cancelled-start-')))
    spawned = []
  })
  afterEach(() => {
    for (const codex of spawned) codex.gone()
    resetCodexHomeBoots()
    rmSync(home, { recursive: true, force: true })
  })

  const opened = {
    first: (runtime: CodexRuntime, signal: AbortSignal) =>
      runtime.start({ cwd: home, providerHome: home, approvalMode: 'auto', signal }),
    again: (runtime: CodexRuntime, signal: AbortSignal) =>
      runtime.resume(
        { provider: 'codex', sessionId: 'thread-1', cwd: home, rotation: 0 },
        { providerHome: home, approvalMode: 'auto', signal },
      ),
  }
  /** Starts one that is held at `holds`, and tells how it ended. */
  function begin(how: keyof typeof opened, holds: string, signal: AbortSignal) {
    const runtime = new CodexRuntime(({ providerHome }) => {
      const codex = new SlowCodex(providerHome, holds)
      spawned.push(codex)
      return codex
    })
    let ended = false
    void opened[how](runtime, signal)
      .catch(() => {})
      .finally(() => (ended = true))
    return () => ended
  }
  const aMoment = () => new Promise((resolve) => setTimeout(resolve, 30))

  it.each(['first', 'again'] as const)(
    'before Codex answered (%s time): the start waits 4 s at most, the next one until it is gone',
    async (how) => {
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
      try {
        const cancel = stopping()
        const ended = begin(how, 'initialize', cancel.signal)
        await vi.waitFor(() => expect(spawned[0]?.asked('initialize')).toBe(true))
        cancel.abort()
        await vi.advanceTimersByTimeAsync(3_900)
        expect(ended(), 'a quit waits as long as the start does').toBe(false)
        await vi.advanceTimersByTimeAsync(200)
        expect(ended()).toBe(true)
        // It has time to save a renewed sign-in, and is gone before the next one stops waiting.
        expect(spawned[0]!.closedWithin).toEqual([10_000])

        begin(how, 'initialize', stopping().signal)
        await vi.advanceTimersByTimeAsync(5_000)
        expect(spawned).toHaveLength(1)
        spawned[0]!.gone()
        await vi.waitFor(() => expect(spawned).toHaveLength(2))
      } finally {
        vi.useRealTimers()
      }
    },
  )

  it('one that is gone sooner ends its start then', async () => {
    const cancel = stopping()
    const ended = begin('first', 'initialize', cancel.signal)
    await vi.waitFor(() => expect(spawned[0]?.asked('initialize')).toBe(true))
    cancel.abort()
    spawned[0]!.gone()
    await vi.waitFor(() => expect(ended()).toBe(true))
  })

  it.each([
    ['first', 'thread/start'],
    ['again', 'thread/resume'],
  ] as const)('once it has its conversation (%s time), it is ended as ever', async (how, asks) => {
    const cancel = stopping()
    const ended = begin(how, asks, cancel.signal)
    await vi.waitFor(() => expect(spawned[0]?.asked(asks)).toBe(true))
    cancel.abort()
    await aMoment()
    expect(ended(), 'the start waits until it is gone').toBe(false)
    expect(spawned[0]!.closedWithin[0]).toBeUndefined()
    spawned[0]!.gone()
    await vi.waitFor(() => expect(ended()).toBe(true))
  })
})
