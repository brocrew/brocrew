/**
 * How a UI live smoke step runs and is recorded, and the DevTools connections every step drives.
 */

import { spawn } from 'node:child_process'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { priceRun, describePrice } from '../lib/smoke-price.mjs'
import {
  matrixRunExitCode,
  MATRIX_NOT_MEASURED_EXIT,
  productFailuresRecordedIn,
  keepMatrixRecord,
} from '../lib/matrix-record.mjs'
import { outcomeVerdict, notPerformed, summarize } from '../lib/smoke-verdicts.mjs'
import { assertTabFlow } from '../lib/tab-flow.mjs'
import { EVIDENCE, inTier, TIER, ONLY, PERMISSION_MATRIX_STEP, RUN_ID } from './settings.mjs'
import { waitFor, probe, sleep } from './waits.mjs'
import { ensureHistoryAvailable } from './window-gestures.mjs'

/**
 * Every step token this file offers, whether it ran or was skipped, so a typo cannot report itself as
 * a clean run and a real step is never reported as a typo. Some steps skip themselves before `step()`
 * sees them (the `ATTACH_MODE` branches, the RAM guard on 26), so they are registered here from both
 * doors.
 */
const known = new Set()

const results = []

/**
 * `true` → PASS · `false` → FAIL · **or the verdict itself**, which is how the other three arrive.
 *
 * ⛔ **The third verdict is 196 H1** and ⛔ **the fifth is 420 §4** (`NOT PERFORMED` — a step whose
 * gesture the product no longer offers, or whose bounded wait ran out).
 * `scripts/lib/smoke-verdicts.mjs` carries the reasoning and the arithmetic — there so that both
 * are testable, since `pnpm run ci` cannot run a live smoke.
 */
function record(ok, name, detail, claimed) {
  // ⚑ **A verdict STRING passes through** (420). `step()` now hands `outcomeVerdict`'s answer
  // straight here, because there are five of them and a boolean-plus-sentinel encoding was
  // already one cell past what it could say. The two booleans stay for the callers outside
  // `step()` — step 0's precondition, and the `catch`.
  const verdict = typeof ok === 'string' ? ok : ok ? 'PASS' : 'FAIL'
  const line = `${verdict} ${name}${detail ? ` — ${detail}` : ''}`
  // ⛔ **The claims travel with the result** (206 H1). Without them `summarize` can only count
  // steps, which is what let a step carrying "3 NOT ASSERTED" inside its string sum as one PASS.
  // A FAIL contributes none: the step did not finish, so what it would have claimed is unknown,
  // and inventing an unasserted claim for it would put a number on something nobody measured.
  // ⛔ **`ok: ok === true` is GONE** (420). It was already read by nothing, and the moment a
  // verdict string arrives here it would have answered `false` for every PASS — a dead field that
  // had quietly become a wrong one, which is worse than either.
  results.push({ verdict, line, name, claims: claimed ?? [] })
  console.log(line)
  writeFileSync(join(EVIDENCE, 'smoke.log'), results.map((r) => r.line).join('\n') + '\n')
}

/**
 * Steps that got past BOTH filters and actually ran — which is not the same as `results.length`.
 *
 * Step 0 is a `record()` of its own, made before any step and outside `step()`, because "the thing
 * I am about to drive is this tree's app" is a precondition rather than a selected check. It means
 * a run whose filters select NOTHING still prints `1/1 passed`, so the count that answers "did the
 * selection do anything?" has to be this one.
 */
let ran = 0

/**
 * The step being driven right now, so a CDP request that never comes back can name it. A lost reply
 * surfaces wherever the run happened to be, so the harness must know which step is open. Never
 * cleared: if the wedge lands between steps, "after 39" is still the truth.
 */
let currentStep = 'before any step'

/**
 * A page deadline is process-fatal, even if the step body catches the immediate evaluate error.
 * The losing page-side promise keeps running after `Promise.race`; allowing a later step to start
 * would let that abandoned work mutate its DOM and turn every later observation into a race.
 */
let fatalPageStall = null

class LiveRunDeadline extends Error {
  constructor(message, deadlineMs, onDeadline) {
    super(message)
    this.name = 'LiveRunDeadline'
    this.deadlineMs = deadlineMs
    this.onDeadline = onDeadline
  }
}

async function withinLiveDeadline(pending, { deadlineAt, deadlineMs, why, onDeadline }) {
  if (!Number.isFinite(deadlineAt)) return await pending
  let timer
  const expired = new Promise((_, reject) => {
    timer = setTimeout(
      () => {
        try {
          onDeadline?.()
        } finally {
          reject(new LiveRunDeadline(why, deadlineMs, onDeadline))
        }
      },
      Math.max(0, deadlineAt - Date.now()),
    )
  })
  try {
    return await Promise.race([pending, expired])
  } finally {
    clearTimeout(timer)
  }
}

/**
 * The main app's connection, so a step that threw can be tidied up after it. Set by `main()` once
 * attached; null before that, and steps that drive their own app are their own business.
 */
let mainCdp = null

/**
 * Put the drawer back where the next step expects it (Events, the resting position every counter is
 * read from). A reset, not a retry: the failing step still fails and is not run again. Without it one
 * step's throw left later steps failing on a drawer they had not touched. Best-effort, since the step
 * may have failed because the app is gone (25 closes the last window, 44 SIGKILLs one), and a
 * throwing cleanup would replace the real failure message.
 */
async function resetAfterFailure() {
  if (!mainCdp) return
  try {
    const hasDrawer = await mainCdp.evaluate(
      `return Boolean(document.querySelector('[data-cy=toggle-session-panel]'))`,
    )
    if (!hasDrawer) return // no conversation on screen: there is no drawer to put anywhere
    await ensureHistoryAvailable(mainCdp)
  } catch (error) {
    console.log(
      `     (the drawer could not be restored after the failure: ` +
        `${error instanceof Error ? error.message : String(error)})`,
    )
  }
}

async function step(name, fn) {
  const token = name.split(' ')[0]
  known.add(token)
  if (!inTier(token)) return skip(name, `not in the ${TIER} tier`)
  if (ONLY && !ONLY.includes(token)) return skip(name, 'not selected by BROBOT_SMOKE_ONLY')
  ran += 1
  currentStep = name
  try {
    // A step that answered `notAsserted(…)` ran and checked nothing it exists to check: neither a pass
    // nor a failure. A step that answered `claims(…)` reports per claim; a step with any asserted claim
    // is a PASS, and the claims are carried through to the headline.
    const outcome = await fn()
    if (fatalPageStall) throw fatalPageStall
    const { verdict, detail, claims: claimed } = outcomeVerdict(outcome)
    record(verdict, name, detail, claimed)
  } catch (error) {
    if (error instanceof LiveRunDeadline) {
      error.onDeadline?.()
      const outcome = notPerformed(error.message, { deadlineMs: error.deadlineMs })
      const missed = outcomeVerdict(outcome)
      record(missed.verdict, name, missed.detail, missed.claims)
      return
    }
    record(false, name, error instanceof Error ? error.message : String(error))
    // The abandoned page work has not been cancelled. Exit the sequence immediately; even the ordinary
    // drawer reset would be a later page mutation racing the work that timed out.
    if (fatalPageStall) throw fatalPageStall
    await resetAfterFailure()
    // A reset can itself encounter the page deadline, and its best-effort catch must not unpoison
    // the run. No later step may start after that either.
    if (fatalPageStall) throw fatalPageStall
  }
}

/** Not run, and counted as such — a PASS for something we did not check would be a lie. */
const skipped = []
function skip(name, why) {
  known.add(name.split(' ')[0])
  skipped.push(name)
  console.log(`SKIP ${name} — ${why}`)
}

/** Every isolated provider-home root created by this run, including short-lived owned apps. */
const PRICE_HOMES = new Set()

// --- CDP ---

/**
 * How long one CDP request may go unanswered before it becomes a failing step. The socket's
 * `close`/`error` guard cannot see a socket that stays established at both ends while a single reply
 * is lost (one run sat inside step `40` for 17 minutes at 0% CPU). 90 s clears the slowest legitimate
 * round trip on a loaded machine (step `40` completed in under ten seconds on retry; the heaviest
 * requests are page work bounded by the same event loop) and still turns a sit like that into a named
 * step.
 */
const CDP_SEND_BUDGET_MS = 90_000

class Cdp {
  #socket
  #id = 0
  #pending = new Map()
  /** Whether {@link Sentinel} is watching THIS app, so a timeout only quotes it when it is. */
  watched = false

  static async attach(port) {
    const target = await waitFor(
      'the renderer target',
      async () => {
        try {
          const targets = await probe(`http://127.0.0.1:${port}/json/list`).then((r) => r.json())
          return targets.find((t) => t.type === 'page' && t.webSocketDebuggerUrl)
        } catch {
          return undefined // the app is not listening yet
        }
      },
      60_000,
    )
    const cdp = new Cdp()
    await cdp.#connect(target.webSocketDebuggerUrl)
    await cdp.send('Page.enable')
    await cdp.send('Runtime.enable')
    return cdp
  }

  #connect(url) {
    this.#socket = new WebSocket(url)
    this.#socket.addEventListener('message', ({ data }) => {
      const message = JSON.parse(data)
      const pending = this.#pending.get(message.id)
      if (!pending) return
      this.#pending.delete(message.id)
      if (message.error) pending.reject(new Error(message.error.message))
      else pending.resolve(message.result)
    })
    // ⚠️ **A dead socket must FAIL the step, not hang the run** (066).
    //
    // Every reply is matched by id out of `#pending`, and nothing else ever touched that map — so
    // when the connection went away, every promise waiting in it simply never settled. There is no
    // timeout in `send`, so `waitFor`'s deadline never got a chance to fire either: the whole smoke
    // stopped, at 0% CPU, with no output and no failing step.
    //
    // That is exactly what batch #2 hit at step 25 — the step that closes the app's last window,
    // which is the one place a page target is expected to disappear. The run sat there for 24
    // minutes and had to be killed, losing the 24 steps that would have run after it. A harness
    // that hangs is worse than one that fails: a failure names a step, and this named nothing.
    const die = (why) => {
      for (const [, pending] of this.#pending) pending.reject(new Error(`CDP ${why}`))
      this.#pending.clear()
    }
    this.#socket.addEventListener('close', () => die('connection closed'))
    this.#socket.addEventListener('error', () => die('connection errored'))
    return new Promise((resolve, reject) => {
      this.#socket.addEventListener('open', resolve, { once: true })
      this.#socket.addEventListener('error', reject, { once: true })
    })
  }

  send(method, params = {}) {
    const id = ++this.#id
    return new Promise((resolve, reject) => {
      // A send on an already-dead socket throws synchronously in some states and silently does
      // nothing in others; both become this rejection rather than a promise nobody will settle.
      if (this.#socket.readyState !== WebSocket.OPEN) {
        reject(
          new Error(
            `CDP send on a socket that is not open (readyState ${this.#socket.readyState})`,
          ),
        )
        return
      }
      // The deadline names the step and the method. It reports what it measured and stops there:
      // socket-open alone cannot separate a lost message from a renderer that has stopped running
      // JavaScript. Three measurements travel with it: what the same socket does when asked something
      // trivial at the deadline, what a second client saw over the whole window, and which expression was
      // outstanding. None retries the request (see {@link Sentinel}). `die()` below rejects through this
      // same wrapper, so a closing socket still clears its timers.
      const sentAt = Date.now()
      const timer = setTimeout(async () => {
        if (!this.#pending.delete(id)) return
        const expression =
          method === 'Runtime.evaluate'
            ? String(params.expression ?? '')
                .replace(/\s+/g, ' ')
                .trim()
                .slice(0, 180)
            : ''
        const same = await this.#ping()
        const second = this.watched && sentinel ? sentinel.report(sentAt, Date.now()) : null
        reject(
          new Error(
            `CDP ${method} sent no reply in ${CDP_SEND_BUDGET_MS / 1000}s during step ` +
              `"${currentStep}" — the socket is still ${this.#socket.readyState === WebSocket.OPEN ? 'OPEN' : `readyState ${this.#socket.readyState}`}, ` +
              `which is the only thing this guard knows about the connection (162 §2, 175 §1)` +
              (expression ? ` · outstanding expression: "${expression}"` : '') +
              ` · a trivial evaluate on this SAME socket, issued at the deadline, ` +
              (same === null ? 'went unanswered too' : `answered in ${same} ms`) +
              (second ? ` · ${second}` : ''),
          ),
        )
      }, CDP_SEND_BUDGET_MS)
      timer.unref?.()
      const settle = (fn) => (value) => {
        clearTimeout(timer)
        fn(value)
      }
      this.#pending.set(id, { resolve: settle(resolve), reject: settle(reject) })
      try {
        this.#socket.send(JSON.stringify({ id, method, params }))
      } catch (error) {
        this.#pending.delete(id)
        clearTimeout(timer)
        reject(error)
      }
    })
  }

  /**
   * Ask this same socket something trivial, once, at the deadline, and never the request that timed
   * out. A retry that succeeds would turn a genuine wedge into a silent pass; this is a new question on
   * a new id, whose answer appears only as a sentence in the failure. The step still fails.
   *
   * Resolves to the round-trip in ms, or null if nothing came back inside its own short budget.
   */
  #ping(budgetMs = 10_000) {
    const id = ++this.#id
    const at = Date.now()
    return new Promise((resolve) => {
      if (this.#socket.readyState !== WebSocket.OPEN) {
        resolve(null)
        return
      }
      const timer = setTimeout(() => {
        this.#pending.delete(id)
        resolve(null)
      }, budgetMs)
      timer.unref?.()
      const settle = (value) => {
        clearTimeout(timer)
        resolve(value?.result?.value === 2 ? Date.now() - at : null)
      }
      this.#pending.set(id, { resolve: settle, reject: () => settle(null) })
      try {
        this.#socket.send(
          JSON.stringify({
            id,
            method: 'Runtime.evaluate',
            params: { expression: '1+1', returnByValue: true },
          }),
        )
      } catch {
        this.#pending.delete(id)
        clearTimeout(timer)
        resolve(null)
      }
    })
  }

  /**
   * Evaluate in the page and return the value; a page-side throw becomes a rejection.
   *
   * The wrapper is async so step bodies can use `await` (in a sloppy-mode script it would parse as an
   * identifier and die with "await is only valid in async functions"). `awaitPromise: true` unwraps the
   * promise an async IIFE returns, and a rejection still arrives as `exceptionDetails`.
   */
  async evaluate(expression) {
    await this.#walkTabFlow(expression)
    return await this.#evaluateRaw(expression)
  }

  async #evaluateRaw(expression) {
    const result = await this.send('Runtime.evaluate', {
      expression: withPageDeadline(expression),
      awaitPromise: true,
      returnByValue: true,
    })
    if (result.exceptionDetails) {
      throw new Error(result.exceptionDetails.exception?.description ?? 'page threw')
    }
    const value = result.result.value
    // A page-side promise that never settles is its own failure, see {@link withPageDeadline}. Thrown
    // rather than returned, so a caller cannot mistake the marker for an answer.
    if (value?.[PAGE_STALL] === true) {
      fatalPageStall ??= new Error(
        `the page-side expression did not settle in ${PAGE_BUDGET_MS / 1000}s — ` +
          `document.visibilityState was "${value.visibility}" and the page answered a trivial ` +
          `evaluate throughout, so nothing was lost in transit: this expression was waiting on ` +
          `something the page was never going to do. ` +
          (value.visibility === 'hidden'
            ? '⛔ A HIDDEN document runs no animation frames and fetches no lazy images (175 §1). '
            : '') +
          `Expression: ${String(expression).replace(/\s+/g, ' ').trim().slice(0, 200)}`,
      )
      throw fatalPageStall
    }
    return value
  }

  /**
   * The tab-flow walk, on the one path every read takes: before an expression runs, if it names a hook
   * that lives in the drawer body, the selected tab must be the one that owns it. Otherwise the read
   * would find `null`, and a step would assert against an absence it caused itself.
   *
   * It lives here rather than in `clickWhenReady` because that would miss hooks a step only reads,
   * including inline `document.querySelector` one-liners. The active tab costs one extra round trip,
   * only for expressions naming an owned hook, and is asked fresh each time since a click can change
   * the tab from inside the page.
   */
  async #walkTabFlow(expression) {
    await assertTabFlow(expression, (probe) => this.#evaluateRaw(probe))
  }

  async screenshot(name) {
    const { data } = await this.send('Page.captureScreenshot', { format: 'png' })
    const path = join(EVIDENCE, `${name}.png`)
    writeFileSync(path, Buffer.from(data, 'base64'))
    return path
  }

  close() {
    this.#socket.close()
  }
}

/** How often the second client asks, and how long it waits before calling a ping a miss. */
const SENTINEL_EVERY_MS = 5_000
const SENTINEL_BUDGET_MS = 10_000

/**
 * How long a page-side expression may go unsettled before it becomes a named failure. Deliberately
 * below {@link CDP_SEND_BUDGET_MS}, so this always speaks first.
 */
const PAGE_BUDGET_MS = 45_000
/** The marker a stalled expression comes back as; nothing in this file returns a key like it. */
const PAGE_STALL = '__brobot_smoke_page_stall__'

/**
 * Every page-side expression gets a deadline inside the page. `evaluate` sends `awaitPromise: true`,
 * so from outside "the reply was lost" and "the promise never resolved" look the same. Measured, when
 * the guard fired: a second client answered 18/18 pings at a 1 ms median, `/json/version` 18/18, and
 * a trivial evaluate on the same socket came back in 0–2 ms. The expressions were waiting on
 * `requestAnimationFrame` while the document was `hidden`, where Chromium runs no animation frames
 * (offline, minimised: `1+1` answered in 1 ms, `requestAnimationFrame` never fired in 5 s, and an
 * `<img loading=lazy>` never loaded).
 *
 * So the race is here, where the visibility state can be read when it matters. This settles nothing
 * and retries nothing: the step still fails, but as itself, 45 seconds earlier, naming the expression
 * and the state of the window.
 */
function withPageDeadline(expression) {
  return `(async () => {
    const __work = (async () => { ${expression} })()
    const __stalled = new Promise((resolve) => {
      setTimeout(
        () => resolve({ ${JSON.stringify(PAGE_STALL)}: true, visibility: document.visibilityState }),
        ${PAGE_BUDGET_MS},
      )
    })
    return await Promise.race([__work, __stalled])
  })()`
}

/**
 * The second client: it holds the facts a socket-open check cannot, continuously and from outside the
 * connection the steps use (a renderer blocked for ninety seconds looks like a lost message):
 *
 *  - a second CDP socket to the same page target evaluating `1+1` on a timer. It shares only the
 *    renderer's main thread with the steps, so if it answers while a step's request does not, the
 *    silence belongs to that request.
 *  - an HTTP `GET /json/version`, served by the browser process. A stalled browser main thread stops
 *    both sockets, which tells it apart from a wedged renderer.
 *  - a native stack from `sample(1)` the moment either goes quiet, captured while still true.
 *  - the `brobot-asset:` wire, from a `Network` session no step touches: whether the `<img>` request
 *    was made and whether anything came back.
 *
 * It never retries anything and never settles a step's request; the guard still fires and the step
 * fails, saying what it observed.
 */
class Sentinel {
  #socket = null
  #id = 0
  #pending = new Map()
  #port = 0
  #pid = 0
  #assetIds = new Set()
  #capturing = false
  #stopped = false
  /** One row per tick, for the whole run: `{ at, cdpMs, httpMs }`, `null` for a miss. */
  samples = []
  /** `brobot-asset:` request/response events, capped. */
  assets = []
  /** Where the native stacks were written. */
  stacks = []
  /** The last `document.visibilityState` this client read; see the tick. */
  visibility = null
  /**
   * Ticks on which the document read `visibilityState` `hidden`. That is not the same as off screen: a
   * launched window is never shown and still reads `visible`.
   */
  hiddenTicks = 0

  static async start(port, pid) {
    try {
      const targets = await probe(`http://127.0.0.1:${port}/json/list`).then((r) => r.json())
      const target = targets.find((t) => t.type === 'page' && t.webSocketDebuggerUrl)
      if (!target) return null
      const sentinel = new Sentinel()
      sentinel.#port = port
      sentinel.#pid = pid
      await sentinel.#connect(target.webSocketDebuggerUrl)
      // Best-effort: a sentinel that cannot enable a domain is still a useful pinger.
      await sentinel.#ask('Runtime.enable')
      await sentinel.#ask('Network.enable')
      void sentinel.#loop()
      return sentinel
    } catch {
      return null // never fail a run because the instrument's instrument could not start
    }
  }

  #connect(url) {
    this.#socket = new WebSocket(url)
    this.#socket.addEventListener('message', ({ data }) => {
      const message = JSON.parse(data)
      if (message.method) {
        this.#note(message)
        return
      }
      const pending = this.#pending.get(message.id)
      if (!pending) return
      this.#pending.delete(message.id)
      pending(message)
    })
    // A dead sentinel socket must not hang the loop that owns it: every waiter is released with a
    // miss, which is the honest reading of "we asked and nothing came back".
    const die = () => {
      for (const [, pending] of this.#pending) pending(null)
      this.#pending.clear()
    }
    this.#socket.addEventListener('close', die)
    this.#socket.addEventListener('error', die)
    return new Promise((resolve) => {
      this.#socket.addEventListener('open', resolve, { once: true })
      this.#socket.addEventListener('error', resolve, { once: true })
    })
  }

  /** The asset wire, from a session no step drives. */
  #note({ method, params }) {
    if (method === 'Network.requestWillBeSent') {
      const url = params?.request?.url ?? ''
      if (!url.startsWith('brobot-asset:')) return
      this.#assetIds.add(params.requestId)
      this.#push(`requested ${url.slice(0, 80)}`)
      return
    }
    if (!params?.requestId || !this.#assetIds.has(params.requestId)) return
    if (method === 'Network.responseReceived') this.#push(`response ${params.response?.status}`)
    else if (method === 'Network.loadingFinished')
      this.#push(`finished ${params.encodedDataLength}B`)
    else if (method === 'Network.loadingFailed') this.#push(`FAILED ${params.errorText}`)
  }

  #push(what) {
    if (this.assets.length >= 200) return
    this.assets.push({ at: Date.now(), what })
  }

  /** One request, with its own short budget; `null` means nothing came back in time. */
  #ask(method, params = {}) {
    const id = ++this.#id
    return new Promise((resolve) => {
      if (this.#socket?.readyState !== WebSocket.OPEN) {
        resolve(null)
        return
      }
      const timer = setTimeout(() => {
        this.#pending.delete(id)
        resolve(null)
      }, SENTINEL_BUDGET_MS)
      timer.unref?.()
      this.#pending.set(id, (message) => {
        clearTimeout(timer)
        resolve(message)
      })
      try {
        this.#socket.send(JSON.stringify({ id, method, params }))
      } catch {
        clearTimeout(timer)
        this.#pending.delete(id)
        resolve(null)
      }
    })
  }

  async #loop() {
    while (!this.#stopped) {
      const at = Date.now()
      const reply = await this.#ask('Runtime.evaluate', {
        // Also whether anyone can see the window: the state that made four steps hang is a property of the
        // desktop, not a fault the app reports. Read on the same round trip as the ping so a miss and a
        // visibility change cannot be attributed to different moments.
        expression: '[1 + 1, document.visibilityState].join(":")',
        returnByValue: true,
      })
      const answer = reply?.result?.result?.value
      const visibility = typeof answer === 'string' ? answer.split(':')[1] : null
      if (visibility && visibility !== this.visibility) {
        console.log(
          `     (the app's window went ${visibility === 'visible' ? 'BACK ON SCREEN' : `${visibility.toUpperCase()} — no animation frames, no lazy images (175 §1)`} during "${currentStep}")`,
        )
        this.visibility = visibility
      }
      // The VALUE, not merely a reply: a renderer that answers with an error is not running the
      // page's JavaScript, and this ping exists to say that it is.
      const cdpMs = typeof answer === 'string' && answer.startsWith('2:') ? Date.now() - at : null
      const httpAt = Date.now()
      let httpMs
      try {
        await probe(`http://127.0.0.1:${this.#port}/json/version`, 5_000)
        httpMs = Date.now() - httpAt
      } catch {
        httpMs = null
      }
      if (visibility === 'hidden') this.hiddenTicks += 1
      this.samples.push({ at, cdpMs, httpMs, visibility })
      if (cdpMs === null || httpMs === null) {
        this.#capture(httpMs === null ? 'browser' : 'renderer')
      }
      await sleep(SENTINEL_EVERY_MS)
    }
  }

  /**
   * Catch the stall in the act: `sample(1)` on the process that is not answering (the browser process
   * when the debug HTTP endpoint has stopped too, the renderers when it has not). Bounded to six per
   * run: evidence, not a profiler.
   */
  #capture(which) {
    if (this.#capturing || this.stacks.length >= 6 || !this.#pid) return
    this.#capturing = true
    const path = join(EVIDENCE, `stall-${which}-${this.stacks.length + 1}.txt`)
    this.stacks.push(path)
    const targets =
      which === 'browser'
        ? String(this.#pid)
        : `$(pgrep -P ${this.#pid} 2>/dev/null | head -6 | while read p; do ` +
          `ps -o command= -p $p | grep -q -- '--type=renderer' && echo $p; done | head -2)`
    const script =
      `{ date -u; echo "step: ${currentStep.replace(/["`$]/g, '')}"; ` +
      `ps -o pid,ppid,%cpu,rss,command -p ${this.#pid} | cut -c1-160; vm_stat | head -8; ` +
      `for p in ${this.#pid} ${targets}; do echo "--- sample $p ---"; sample $p 2 2>&1 | head -120; done; } ` +
      `> ${JSON.stringify(path)} 2>&1`
    try {
      const child = spawn('sh', ['-c', script], { stdio: 'ignore', detached: true })
      child.on('exit', () => {
        this.#capturing = false
      })
      child.on('error', () => {
        this.#capturing = false
      })
      child.unref()
    } catch {
      this.#capturing = false
    }
  }

  /** What the second client saw between two moments — the sentence a failing guard borrows. */
  report(from, to) {
    const rows = this.samples.filter((s) => s.at >= from - 1_000 && s.at <= to + 1_000)
    if (rows.length === 0) return 'the second client took no sample inside that window'
    const cdpOk = rows.filter((r) => r.cdpMs !== null)
    const httpOk = rows.filter((r) => r.httpMs !== null)
    const median = (values) => {
      const sorted = [...values].sort((a, b) => a - b)
      return sorted.length ? sorted[Math.floor(sorted.length / 2)] : null
    }
    const verdict =
      cdpOk.length === 0 && httpOk.length === 0
        ? 'THE APP ANSWERED NOBODY — not this socket, not a second one, not the debug HTTP endpoint, ' +
          'so the browser process itself was not running'
        : cdpOk.length === 0
          ? 'the browser process answered HTTP while NO JavaScript ran for the second client — ' +
            'the RENDERER was blocked'
          : 'the page ran JavaScript for a second client throughout, so neither the renderer nor ' +
            'the socket layer was stopped — this request alone went unanswered'
    const hidden = rows.filter((r) => r.visibility === 'hidden').length
    return (
      `second client over that window: ${cdpOk.length}/${rows.length} evaluate pings answered` +
      `${cdpOk.length ? ` (median ${median(cdpOk.map((r) => r.cdpMs))} ms)` : ''}, ` +
      `${httpOk.length}/${rows.length} /json/version answered — ${verdict}` +
      (hidden
        ? ` · ⛔ the document was HIDDEN (visibilityState) for ${hidden}/${rows.length} of it`
        : '') +
      (this.stacks.length ? ` · stacks: ${this.stacks.join(', ')}` : '')
    )
  }

  /** The `brobot-asset:` wire since a moment. */
  wire(from) {
    const rows = this.assets.filter((a) => a.at >= from - 1_000)
    if (rows.length === 0) return 'NO asset request reached the wire at all'
    return rows.map((a) => `+${Math.round((a.at - from) / 100) / 10}s ${a.what}`).join('; ')
  }

  /** The whole run, in one line. */
  summary() {
    const misses = this.samples.filter((s) => s.cdpMs === null).length
    const httpMisses = this.samples.filter((s) => s.httpMs === null).length
    const latencies = this.samples.filter((s) => s.cdpMs !== null).map((s) => s.cdpMs)
    const worst = latencies.length ? Math.max(...latencies) : null
    return (
      `second client: ${this.samples.length} ticks, ${misses} evaluate miss(es), ` +
      `${httpMisses} /json/version miss(es), worst answered latency ${worst ?? 'n/a'} ms` +
      (this.stacks.length ? `, ${this.stacks.length} stack(s) captured` : '') +
      // Reported whether zero or not: a run whose document stayed visible the whole time is the only run
      // whose rendering-dependent steps mean what they say. It counts the page's `visibilityState`, not the
      // screen: a window this run launched is never shown and reads `visible` because its throttling is off
      // (`--brobot-hidden`).
      ` · document hidden (visibilityState) for ${this.hiddenTicks}/${this.samples.length} tick(s)`
    )
  }

  stop() {
    this.#stopped = true
    try {
      this.#socket?.close()
    } catch {
      // already gone
    }
  }
}

/** The second client watching the main app, once `main()` has started it. */
let sentinel = null

/**
 * How a selected permission-matrix run ends, on every path: prices the run from its own homes, states
 * the verdict and exit status, and returns the status {@link matrixRunExitCode} gives, so none exits 0
 * unless that step PASSED. The matrix record is kept outside `/tmp` by include-list
 * ({@link keepMatrixRecord}); a failure to keep it is printed and must not change the status.
 */
function finishSelectedRun(ending, { printSpend = true, crashed = false } = {}) {
  const verdict = results.find((one) => one.name === PERMISSION_MATRIX_STEP)?.verdict ?? null
  const failed = results.filter((one) => one.verdict === 'FAIL').length
  // A failure the matrix step recorded still counts when a deadline or stop ended it before it could
  // throw. A record the finisher cannot read counts as one failure.
  let measuredFailures
  try {
    measuredFailures = productFailuresRecordedIn(join(EVIDENCE, 'permission-matrix.json'))
  } catch (error) {
    console.log(
      `  ⛔ permission-matrix.json unreadable: ${error instanceof Error ? error.message : error}`,
    )
    measuredFailures = 1
  }
  // A crash exits 1 whatever was measured, and the record says the status the process returns.
  const exit = crashed ? 1 : matrixRunExitCode({ failed, verdict, measuredFailures })
  const price = priceRun(EVIDENCE, { providerHomes: [...PRICE_HOMES] })
  const spend = describePrice(price)
  if (printSpend) console.log(`  spend: ${spend}`)
  try {
    const kept = keepMatrixRecord({
      evidence: EVIDENCE,
      runId: RUN_ID,
      manifest: { ending, step82: verdict, failed, measuredFailures, exit, spend, price },
    })
    console.log(`  record kept: ${kept.destination} · ${kept.files.length} file(s)`)
  } catch (error) {
    console.log(`  ⛔ record NOT kept: ${error instanceof Error ? error.message : String(error)}`)
  }
  console.log(
    `  step 82 ${verdict ?? 'NEVER RECORDED'} · ${ending} · ` +
      `${measuredFailures} measured product failure(s) in the record · ` +
      `exit ${exit}` +
      (exit === MATRIX_NOT_MEASURED_EXIT ? ' — ⛔ the selected step was NOT MEASURED' : ''),
  )
  return exit
}

const reportPermissionMatrixDeadline = (error) => {
  error.onDeadline?.()
  known.add('82')
  ran += 1
  currentStep = PERMISSION_MATRIX_STEP
  const outcome = notPerformed(error.message, { deadlineMs: error.deadlineMs })
  const { verdict, detail, claims: claimed } = outcomeVerdict(outcome)
  record(verdict, PERMISSION_MATRIX_STEP, detail, claimed)
  const summary = summarize(results, { skipped: 0, notReached: 0, evidence: EVIDENCE })
  console.log(`\n${summary.line}`)
  for (const line of summary.unperformed) console.log(`  ${line}`)
  // A deadline is a failure, not `process.exit(0)`: a run that measured nothing must not read as a pass.
  process.exit(finishSelectedRun('the selected run hit its deadline'))
}

/** The main window's connection, for the failure path, once the run has attached to it. */
function keepMainCdp(cdp) {
  mainCdp = cdp
}

/** The run's second DevTools client, once it has started. */
function keepSentinel(started) {
  sentinel = started
}

export {
  mainCdp,
  LiveRunDeadline,
  reportPermissionMatrixDeadline,
  record,
  Cdp,
  Sentinel,
  currentStep,
  skip,
  step,
  withinLiveDeadline,
  fatalPageStall,
  sentinel,
  known,
  ran,
  skipped,
  results,
  PRICE_HOMES,
  finishSelectedRun,
  keepMainCdp,
  keepSentinel,
}
