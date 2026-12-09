import { spawn } from 'node:child_process'
import {
  closeSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  readFileSync,
  rmSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, describe, expect, it, onTestFinished } from 'vitest'
import { provisionCodexAuth } from '../src/codex/auth'
import { provisionProviderHome, withProviderHomeLock } from '../src/internal/provider-home'

/**
 * The provisioning lock, contended by a real second process: `lock-contender.mjs` takes the lock
 * and holds it, and this process asks for the same home.
 */

const CONTENDER = join(dirname(fileURLToPath(import.meta.url)), 'fixtures/lock-contender.mjs')

/** Type stripping is experimental and says so on stderr; the fixture's stderr is for real failures. */
const QUIET = '--disable-warning=ExperimentalWarning'

interface ContenderSaid {
  entered: boolean
  released?: boolean
  pid?: number
  error: string | null
}

/** Run the fixture and read what it says as it says it, while it still holds the lock. */
function contendLive(args: string[]): { said: ContenderSaid[]; stderr: () => string } {
  const child = spawn(process.execPath, [QUIET, CONTENDER, ...args], { env: process.env })
  const said: ContenderSaid[] = []
  let stderr = ''
  let buffer = ''
  child.stdout.setEncoding('utf8')
  child.stderr.setEncoding('utf8')
  child.stdout.on('data', (chunk: string) => {
    buffer += chunk
    let newline: number
    while ((newline = buffer.indexOf('\n')) >= 0) {
      const line = buffer.slice(0, newline)
      buffer = buffer.slice(newline + 1)
      if (line.length > 0) said.push(JSON.parse(line) as ContenderSaid)
    }
  })
  child.stderr.on('data', (chunk: string) => (stderr += chunk))
  onTestFinished(() => {
    child.kill('SIGKILL')
  })
  return { said, stderr: () => stderr }
}

describe('a release lets go of its own lock', () => {
  let root: string
  let home: string
  let lock: string

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'brobot2-lock-240-'))
    home = join(root, 'profile')
    mkdirSync(home, { recursive: true })
    lock = `${home}.lock`
  })
  afterEach(() => rmSync(root, { recursive: true, force: true }))

  it('removes the lock it created', async () => {
    let entered = false
    await withProviderHomeLock(home, () => (entered = true))
    expect(entered).toBe(true)
    expect(existsSync(lock), 'a release must remove its own lock').toBe(false)
  })
})

/**
 * ## 🔴 243 · a contended acquisition must not stop the thread that asked for it
 *
 * ⛔ **`provider-home.ts` used to wait with `Atomics.wait`, under a comment that said *"Node main
 * thread OK"*.** True of a CLI, false of Electron, where that thread is the main process and also
 * the one that pumps the window — which is why `codex/home-boot.ts` built a SECOND, in-process gate
 * rather than use the real lock, in its own words *"the cross-process lock that WOULD cover it …
 * is synchronous"*.
 *
 * ⚠️ **A promise resolving proves nothing about a thread.** `Atomics.wait` blocks the thread and
 * every promise resolves afterwards, on time, looking perfectly healthy — so a test that awaited the
 * acquisition and asserted it succeeded passed identically before and after. The observation has to
 * be something the thread was supposed to DO while it waited, and the only way to owe it something
 * is a timer.
 *
 * ⚑ **So: a real second process takes the real lock and holds it; this process arms a
 * {@link TICK_MS} interval, asks for the same lock, and counts.** Measured with the wait reverted
 * to `Atomics.wait`, the first two `it`s below fail on their tick assertion — `0` ticks recorded
 * across the whole wait, against `137` for the same 1.5 s in the probe's idle control. ⚠️ **The
 * other three in this block are not about the thread**: they guard the `await`s the change had to
 * add, and each was verified separately by reverting the one `await` it names.
 */
describe('243 · a contended acquisition does not stop the thread that asked for it', () => {
  /** The observer's cadence. Small enough to be a frame's worth of work, big enough to be signal. */
  const TICK_MS = 10

  let root: string
  let home: string

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'brobot2-lock-243-'))
    home = join(root, 'profile')
    mkdirSync(home, { recursive: true })
  })
  afterEach(() => {
    rmSync(root, { recursive: true, force: true })
  })

  /** Wait for a condition without blocking — the parent may not use `pause()` in these tests. */
  async function until(pred: () => boolean, timeoutMs: number, what: string): Promise<void> {
    const start = Date.now()
    while (!pred()) {
      if (Date.now() - start > timeoutMs) throw new Error(`timed out waiting for ${what}`)
      await new Promise((r) => setTimeout(r, 5))
    }
  }

  /**
   * Run `body` with an interval armed, and report what the thread managed to do while it ran.
   *
   * ⛔ **`ticks` is the assertion and `elapsed` is the context.** A thread that ran nothing recorded
   * nothing, whatever the clock says.
   */
  async function observing<T>(
    body: () => Promise<T>,
  ): Promise<{ result: T | Error; ticks: number; elapsed: number }> {
    let ticks = 0
    const timer = setInterval(() => (ticks += 1), TICK_MS)
    const started = Date.now()
    let result: T | Error
    try {
      result = await body()
    } catch (error) {
      result = error instanceof Error ? error : new Error(String(error))
    } finally {
      clearInterval(timer)
    }
    return { result, ticks, elapsed: Date.now() - started }
  }

  it('🔴 the waiting process keeps running its timers while another process holds the lock', async () => {
    const ready = join(root, 'held')
    const holder = contendLive(['hold-ms', home, ready, '700'])
    await until(() => existsSync(ready), 30_000, 'the other process to take the lock')

    let entered = false
    const { result, ticks, elapsed } = await observing(() =>
      withProviderHomeLock(home, () => (entered = true), { timeoutMs: 10_000, pollMs: 25 }),
    )

    expect(result, 'the acquisition itself still succeeds').not.toBeInstanceOf(Error)
    expect(entered, 'and the critical section ran, after the holder let go').toBe(true)
    // ⚠️ It really did have to wait — otherwise the tick count below is measuring nothing.
    expect(elapsed, 'the holder was still holding when we asked').toBeGreaterThan(400)
    // ⛔ **The line that fails before 243.** `Atomics.wait` records zero here, every time.
    expect(ticks, 'the thread ran nothing at all while it waited').toBeGreaterThan(20)
    await until(() => holder.said.length > 0, 5_000, 'the holder to report')
    expect(holder.said[0]?.entered, 'the other process really held it').toBe(true)
  })

  it('⚑ …and so does a wait that ends in the honest refusal', async () => {
    // ⚠️ The failing path is a wait too, and before 243 it was the LONGEST one the product could
    // reach: `LOCK_TIMEOUT_MS` is ten seconds, and that was ten seconds of dead window.
    const ready = join(root, 'held')
    const holder = contendLive(['hold-ms', home, ready, '3000'])
    await until(() => existsSync(ready), 30_000, 'the other process to take the lock')

    const { result, ticks } = await observing(() =>
      withProviderHomeLock(home, () => {}, { timeoutMs: 600, pollMs: 25 }),
    )

    expect(result, 'a live holder is still honoured').toBeInstanceOf(Error)
    expect((result as Error).message).toMatch(/timed out acquiring provisioning lock/)
    expect(ticks, 'a refusal must not be a freeze either').toBeGreaterThan(20)
    expect(holder.said.length, 'and the holder was never disturbed').toBe(0)
  })

  /**
   * 🔴 **A body that returns a promise is HELD, not silently let go.**
   *
   * ⛔ **The signature admits one now** — `fn: () => T | Promise<T>` — and that is a footgun unless
   * the lock `await`s it. The old code did `return fn()` and released in `finally` the moment `fn`
   * RETURNED, which for an `async` body is the moment it first suspends. ⚠️ **After 243 that call
   * type-checks perfectly and reads correctly**, so nothing but this test stands between the
   * signature and a lock that lets go while its critical section is still running.
   *
   * ⚑ **`O_EXCL` is the overlap detector**, the same instrument the `rounds` fixture uses: if a
   * second body is inside the critical section, the file is already there. Measured with
   * `await fn()` reverted to `fn()`: `overlapped` is **true**, both bodies run together, and the
   * lockfile is gone before either has finished.
   */
  it('🔴 the lock is held across an `await` inside fn(), not released when it suspends', async () => {
    const critical = join(root, 'critical')
    let overlapped = false
    const enter = (): Promise<void> =>
      withProviderHomeLock(
        home,
        async () => {
          try {
            closeSync(openSync(critical, 'wx'))
          } catch {
            overlapped = true // somebody else is inside the critical section right now
            return
          }
          await new Promise((r) => setTimeout(r, 60))
          unlinkSync(critical)
        },
        { timeoutMs: 5_000, pollMs: 10 },
      )

    await Promise.all([enter(), enter()])

    expect(overlapped, 'two bodies were inside one home at the same time').toBe(false)
    expect(existsSync(critical), 'and each body ran to its end before the next started').toBe(false)
    expect(existsSync(`${home}.lock`), 'both releases ran').toBe(false)
  })
  /**
   * ⛔ **The cascade's `await`s, made killable.**
   *
   * `provisionProviderHome` and `provisionCodexAuth` wrap their whole body in the lock, so when the
   * lock became a promise they had to `await` it. ⚠️ **An UNCONTENDED call cannot tell the
   * difference**: `withProviderHomeLock` runs synchronously as far as its first suspension, which is
   * `await fn()` — so the directory and the credential are already on disk before the caller could
   * have awaited anything. The missing `await` only shows itself when the lock is genuinely held by
   * somebody else, which is what these two ask for.
   *
   * ⛔ **Each asserts its own premise, and that is not decoration** (review). The holder writes its
   * ready file INSIDE the critical section and then sleeps; if it died any time after that write it
   * would leave a lockfile naming a dead pid, `ownerIsGone` would break it, and the `continue` that
   * follows a break **skips the poll** — so the acquisition would run synchronously as far as
   * `await fn()` and the row would go green over a dropped `await`. `elapsed` and the holder's own
   * report are what make "contended" a fact rather than an intention.
   */
  it('🔴 a contended provisionProviderHome has made the home by the time it resolves', async () => {
    const managed = join(root, 'managed')
    const target = join(managed, 'proj', 'profile', 'codex')
    mkdirSync(dirname(target), { recursive: true })
    const ready = join(root, 'held-provision')
    const holder = contendLive(['hold-ms', target, ready, '400'])
    await until(() => existsSync(ready), 30_000, 'the other process to take the home lock')

    const started = Date.now()
    await provisionProviderHome(managed, target)
    const elapsed = Date.now() - started

    expect(existsSync(target), 'it resolved before it had made the directory').toBe(true)
    expect(lstatSync(target).isDirectory()).toBe(true)
    // Windows uses access lists; chmod does not supply POSIX permission bits.
    if (process.platform !== 'win32') expect(lstatSync(target).mode & 0o777).toBe(0o700)
    // ⚠️ The premise: this really did wait for another process, rather than breaking a corpse.
    expect(elapsed, 'the holder was still holding when we asked').toBeGreaterThan(300)
    await until(() => holder.said.length > 0, 5_000, 'the holder to report')
    expect(holder.said[0]?.entered, 'the other process really held the lock').toBe(true)
  })

  it('🔴 a contended provisionCodexAuth has copied the credential by the time it resolves', async () => {
    const source = join(root, 'personal-auth.json')
    writeFileSync(source, '{"tokens":{"access_token":"contended"}}')
    const ready = join(root, 'held-auth')
    const holder = contendLive(['hold-ms', home, ready, '400'])
    await until(() => existsSync(ready), 30_000, 'the other process to take the home lock')

    const started = Date.now()
    await provisionCodexAuth(home, { sourceAuthPath: source })
    const elapsed = Date.now() - started

    const dest = join(home, 'auth.json')
    expect(existsSync(dest), 'it resolved before it had written the credential').toBe(true)
    expect(readFileSync(dest, 'utf8')).toContain('contended')
    // Windows uses access lists; chmod does not supply POSIX permission bits.
    if (process.platform !== 'win32') expect(lstatSync(dest).mode & 0o777).toBe(0o600)
    expect(elapsed, 'the holder was still holding when we asked').toBeGreaterThan(300)
    await until(() => holder.said.length > 0, 5_000, 'the holder to report')
    expect(holder.said[0]?.entered, 'the other process really held the lock').toBe(true)
  })
  /**
   * ⚠️ **An asserted GAP, not a feature** — the one thing the new signature makes easy and that must
   * not be done (review, measured).
   *
   * Since `fn` may return a promise, `await withProviderHomeLock(home, async () => { await
   * provisionCodexAuth(home) })` type-checks and reads correctly. It is a self-deadlock:
   * {@link ownerIsGone} refuses to break a lockfile stamped with our own pid, so the inner
   * acquisition polls until `timeoutMs` and then throws *"held by pid <ours>"* — the least
   * actionable sentence this app can print. ⛔ **There is deliberately no re-entrant grant**: one
   * would let an inner body run outside the exclusion the outer body was promised. This test exists
   * so the cost is a recorded fact rather than a discovery, and so that anyone who adds re-entrancy
   * has to delete an assertion that says why it was refused.
   */
  it('⚠️ a NESTED acquisition of the same home self-deadlocks and says so — an asserted gap', async () => {
    let inner: unknown = null
    await withProviderHomeLock(
      home,
      async () => {
        inner = await withProviderHomeLock(home, () => 'got in', {
          timeoutMs: 200,
          pollMs: 20,
        }).catch((error: unknown) => error)
      },
      { timeoutMs: 5_000, pollMs: 20 },
    )

    expect(inner, 'nesting must not quietly succeed').toBeInstanceOf(Error)
    expect((inner as Error).message).toMatch(/timed out acquiring provisioning lock/)
    // ⛔ The part that makes it unactionable, asserted so the sentence is not a surprise later.
    expect((inner as Error).message).toContain(`held by pid ${process.pid}`)
    expect(existsSync(`${home}.lock`), 'the outer release still ran').toBe(false)
  })
})
