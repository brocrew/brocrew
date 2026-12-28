import {
  constants,
  performance,
  PerformanceObserver,
  type NodeGCPerformanceDetail,
} from 'node:perf_hooks'

/**
 * Logs when the main thread falls behind and what timed work ran meanwhile.
 * A 100 ms interval measures how late each tick fired. The timer can only fire after the
 * blocking work ends, so work is timed as it runs (MainThreadWork).
 * A tick late by STALL_FLOOR_MS or more is reported, and so is a run of back-to-back ticks
 * each late by at least RUN_STEP_MS whose lateness adds up to the floor.
 * A report that used CPU for at least half its lateness is a stall. Otherwise it is a wait,
 * unless the computer slept or the window was out of sight for most of it (the system may
 * have paused the timer), in which case it is only counted.
 * A separate health line (startWatchHealth) shows the watch is still running when nothing
 * is logged.
 */

const STALL_TICK_MS = 100

/** Lateness at or above which a tick is reported. */
const STALL_FLOOR_MS = 500

/** How many kinds of timed work a line names, longest total first. */
const NAMED_AT_MOST = 6

/** How far back collections are kept, for the line of a long stall or run. */
const GC_HORIZON_MS = 30_000

/** A tick late by this much or more, under the floor, joins a run of late ticks. */
const RUN_STEP_MS = 100

const HEALTH_EVERY_MS = 10 * 60_000

/** Write a line; a log that throws loses the line, never the watch. */
function sayingTo(log: (line: string) => void): (line: string) => void {
  return (line) => {
    try {
      log(line)
    } catch {
      // The line is lost; the watch keeps running.
    }
  }
}

interface Tally {
  count: number
  ms: number
  longest: number
}

/** Synchronous main-thread work, totalled by name until the watch takes or clears it. */
export class MainThreadWork {
  private tallies = new Map<string, Tally>()
  private readonly now: () => number

  constructor(now: () => number = () => performance.now()) {
    this.now = now
  }

  /** Run `work`, adding the time its synchronous part took under `what`. */
  timed<T>(what: string, work: () => T): T {
    const finish = this.start(what)
    try {
      return work()
    } finally {
      finish()
    }
  }

  /**
   * Start timing `what`. The returned function records the span once, so a caller can end it
   * before yielding to a promise or timer.
   */
  start(what: string): () => void {
    const started = this.now()
    let finished = false
    return () => {
      if (finished) return
      finished = true
      this.add(what, this.now() - started)
    }
  }

  add(what: string, ms: number): void {
    const tally = this.tallies.get(what)
    if (tally === undefined) this.tallies.set(what, { count: 1, ms, longest: ms })
    else {
      tally.count += 1
      tally.ms += ms
      tally.longest = Math.max(tally.longest, ms)
    }
  }

  clear(): void {
    if (this.tallies.size > 0) this.tallies = new Map()
  }

  /** Everything recorded, longest total first, then starts afresh. */
  take(): { what: string; count: number; ms: number; longest: number }[] {
    const taken = [...this.tallies].map(([what, tally]) => ({ what, ...tally }))
    this.tallies = new Map()
    return taken.sort((a, b) => b.ms - a.ms)
  }
}

export function aStallSays(
  blockedMs: number,
  during: readonly { what: string; count: number; ms: number; longest: number }[],
  gcMs = 0,
): string {
  return `main thread blocked for up to ${Math.round(blockedMs)} ms; frozen; ${whatRanInIt(blockedMs, during, gcMs)}`
}

export function aWaitSays(
  waitedMs: number,
  cpuMs: number,
  during: readonly { what: string; count: number; ms: number; longest: number }[],
  gcMs = 0,
): string {
  return (
    `main thread waited up to ${Math.round(waitedMs)} ms using ${Math.round(cpuMs)} ms of CPU; ` +
    whatRanInIt(waitedMs, during, gcMs)
  )
}

export function aRunSays(
  spanMs: number,
  ticks: number,
  lateMs: number,
  cpuMs: number,
  during: readonly { what: string; count: number; ms: number; longest: number }[],
  gcMs = 0,
): string {
  return (
    `main thread fell behind ${ticks} times in a row over ${Math.round(spanMs)} ms, ` +
    `${Math.round(lateMs)} ms late in all, using ${Math.round(cpuMs)} ms of CPU; ` +
    whatRanInIt(lateMs, during, gcMs)
  )
}

/**
 * How much of a gap the timed work accounts for. Timed work nests (a command's time includes its
 * store calls), so the longest single total says how much of it is covered.
 */
function timedWorkCovers(
  during: readonly { what: string; count: number; ms: number; longest: number }[],
  gcMs: number,
): number {
  return Math.max(gcMs, ...during.map((work) => work.ms))
}

function whatRanInIt(
  lateMs: number,
  during: readonly { what: string; count: number; ms: number; longest: number }[],
  gcMs: number,
): string {
  const named = during
    .filter((work) => work.ms >= 1)
    .slice(0, NAMED_AT_MOST)
    .map(
      (work) =>
        `${work.what} ${Math.round(work.ms)} ms` +
        (work.count > 1 ? ` (${work.count}×, longest ${Math.round(work.longest)} ms)` : ''),
    )
  if (gcMs >= 1) named.push(`garbage collection ${Math.round(gcMs)} ms`)
  const untimed =
    timedWorkCovers(during, gcMs) < lateMs / 2
      ? '; most of it ran outside the timed work (event delivery or a timer)'
      : ''
  return (
    (named.length === 0 ? 'no timed work ran in it' : `during it: ${named.join(', ')}`) + untimed
  )
}

/** Why a late tick was not a wait anyone saw. */
export type QuietBecause = 'asleep' | 'out-of-sight'
/** What the app was doing over a span; in sight only when it was so all along. */
export type AppDuring = QuietBecause | 'partly-in-sight' | 'in-sight'

/**
 * Tracks the latest sleep and the latest time out of sight, so a late timer then can be told
 * apart from a wait someone saw (the system may pause timers then).
 * main feeds it from powerMonitor suspend/resume and from window state: in sight means
 * visible, not minimised, focused, the page visible and the screen unlocked.
 */
export class WhatTheAppWasDoing {
  /**
   * The latest sleep and time out of sight; `to` is null while it lasts, and the field is
   * null when there has been none.
   */
  private slept: { from: number; to: number | null } | null = null
  private hidden: { from: number; to: number | null } | null
  private readonly now: () => number

  constructor(inSight: boolean, now: () => number = () => performance.now()) {
    this.now = now
    this.hidden = inSight ? null : { from: now(), to: null }
  }

  asleep(): void {
    if (this.slept === null || this.slept.to !== null) this.slept = { from: this.now(), to: null }
  }

  awake(): void {
    if (this.slept !== null && this.slept.to === null)
      this.slept = { ...this.slept, to: this.now() }
  }

  outOfSight(): void {
    if (this.hidden === null || this.hidden.to !== null)
      this.hidden = { from: this.now(), to: null }
  }

  inSight(): void {
    if (this.hidden !== null && this.hidden.to === null)
      this.hidden = { ...this.hidden, to: this.now() }
  }

  /** Whether the computer slept, or the window was out of sight, for most of `from` to `to`. */
  quietBetween(from: number, to: number): QuietBecause | null {
    const most = (span: { from: number; to: number | null } | null): boolean => {
      if (span === null) return false
      const overlap = Math.min(to, span.to ?? to) - Math.max(from, span.from)
      return overlap > 0 && overlap >= (to - from) / 2
    }
    if (most(this.slept)) return 'asleep'
    if (most(this.hidden)) return 'out-of-sight'
    return null
  }

  /** The last `ms`. When the latest time away ended before them, every earlier one did too. */
  overTheLast(ms: number): AppDuring {
    const to = this.now()
    const from = to - ms
    const touched = [this.slept, this.hidden].some((span) => span && (span.to ?? to) > from)
    return this.quietBetween(from, to) ?? (touched ? 'partly-in-sight' : 'in-sight')
  }
}

/** What the watch saw since the health line last read it. */
export interface WatchCounts {
  readonly ticks: number
  readonly stalls: number
  readonly waits: number
  readonly asleep: number
  readonly outOfSight: number
  /** Full garbage collections of the main thread's memory. */
  readonly fullCollections: number
  /** The longest lateness of any tick, logged or not. */
  readonly longestLateMs: number
  /** When the watch last ticked, on its clock, or `null` before its first tick. */
  readonly lastTickAt: number | null
}

export interface StallWatch {
  stop(): void
  takeCounts(): WatchCounts
}

/**
 * Start the watch. A report whose CPU time is at least half its lateness is a stall;
 * otherwise it is a wait unless lifecycle says the computer slept or the window was out of
 * sight for most of it.
 * The line is written a turn later (setImmediate by default) so garbage collections that
 * started inside the span can be counted.
 * Lines also carry this thread's CPU over the same span; classification keeps using process CPU.
 * A thread CPU reading that failed is unknown, never zero.
 */
export function startStallWatch(options: {
  readonly work: MainThreadWork
  readonly log: (line: string) => void
  /** The computer's sleep and the window's sight; none means every low-CPU gap is a wait. */
  readonly lifecycle?: WhatTheAppWasDoing
  readonly now?: () => number
  /** Microseconds of CPU the process has used (`process.cpuUsage`, user + system). */
  readonly cpuMicros?: () => number
  /** This thread's CPU, apart from workers in the same process (`process.threadCpuUsage`). */
  readonly threadCpuMicros?: () => number
  readonly tickMs?: number
  readonly floorMs?: number
  readonly setInterval?: (tick: () => void, ms: number) => unknown
  readonly clearInterval?: (handle: unknown) => void
  readonly later?: (run: () => void) => void
  readonly observeGc?: boolean
}): StallWatch {
  const now = options.now ?? (() => performance.now())
  const cpuMicros =
    options.cpuMicros ??
    (() => {
      const used = process.cpuUsage()
      return used.user + used.system
    })
  const threadCpuMicros = (): number | null => {
    try {
      if (options.threadCpuMicros !== undefined) return options.threadCpuMicros()
      const used = process.threadCpuUsage()
      return used.user + used.system
    } catch {
      return null
    }
  }
  const tickMs = options.tickMs ?? STALL_TICK_MS
  const floorMs = options.floorMs ?? STALL_FLOOR_MS
  const later = options.later ?? ((run: () => void) => void setImmediate(run))
  const say = sayingTo(options.log)
  // Work done before the watch began is not a stall's.
  options.work.clear()
  let last = now()
  let lastCpu = cpuMicros()
  let lastThreadCpu = threadCpuMicros()
  let collections: { startTime: number; duration: number }[] = []
  let counts = {
    ticks: 0,
    stalls: 0,
    waits: 0,
    asleep: 0,
    outOfSight: 0,
    fullCollections: 0,
    longestLateMs: 0,
    lastTickAt: null as number | null,
  }
  // Back-to-back ticks each late by at least RUN_STEP_MS but under the floor: one block of
  // work after another, which looks like a single freeze.
  let run: {
    from: number
    cpuFrom: number
    threadCpuFrom: number | null
    lateMs: number
    ticks: number
  } | null = null
  const report = (span: {
    from: number
    to: number
    cpuMs: number
    threadCpuFrom: number | null
    threadCpuTo: number | null
    lateMs: number
    ticks: number
  }): void => {
    const during = options.work.take()
    later(() => {
      const gcMs = collections
        .filter((entry) => entry.startTime >= span.from && entry.startTime <= span.to)
        .reduce((sum, entry) => sum + entry.duration, 0)
      collections = collections.filter((entry) => entry.startTime > span.to)
      const spanMs = span.to - span.from
      const threadCpu =
        span.threadCpuFrom === null || span.threadCpuTo === null
          ? 'unknown'
          : `${Math.round((span.threadCpuTo - span.threadCpuFrom) / 1000)} ms`
      const cpuSaid = `; main-thread CPU ${threadCpu}; process CPU ${Math.round(span.cpuMs)} ms`
      if (span.cpuMs >= span.lateMs / 2) {
        counts.stalls += 1
        say(
          (span.ticks === 1
            ? aStallSays(spanMs, during, gcMs)
            : aRunSays(spanMs, span.ticks, span.lateMs, span.cpuMs, during, gcMs)) + cpuSaid,
        )
        return
      }
      const quiet = options.lifecycle?.quietBetween(span.from, span.to) ?? null
      // A window out of sight excuses only a gap nothing timed filled: when timed work covers most
      // of it, the thread was held by that work, however the window looked.
      const filled = timedWorkCovers(during, gcMs) >= span.lateMs / 2
      if (quiet === 'asleep') counts.asleep += 1
      else if (quiet === 'out-of-sight' && !filled) counts.outOfSight += 1
      else {
        counts.waits += 1
        say(
          (span.ticks === 1
            ? aWaitSays(spanMs, span.cpuMs, during, gcMs)
            : aRunSays(spanMs, span.ticks, span.lateMs, span.cpuMs, during, gcMs)) + cpuSaid,
        )
      }
    })
  }
  const tick = (): void => {
    const at = now()
    const cpu = cpuMicros()
    const threadCpu = threadCpuMicros()
    const lateMs = at - last - tickMs
    const from = last
    const cpuBefore = lastCpu
    const threadCpuBefore = lastThreadCpu
    last = at
    lastCpu = cpu
    lastThreadCpu = threadCpu
    counts.ticks += 1
    counts.lastTickAt = at
    counts.longestLateMs = Math.max(counts.longestLateMs, lateMs)
    if (lateMs >= floorMs) {
      const started = run ?? {
        from,
        cpuFrom: cpuBefore,
        threadCpuFrom: threadCpuBefore,
        lateMs: 0,
        ticks: 0,
      }
      run = null
      report({
        from: started.from,
        to: at,
        cpuMs: (cpu - started.cpuFrom) / 1000,
        threadCpuFrom: started.threadCpuFrom,
        threadCpuTo: threadCpu,
        lateMs: started.lateMs + lateMs,
        ticks: started.ticks + 1,
      })
      return
    }
    if (lateMs >= RUN_STEP_MS) {
      run ??= {
        from,
        cpuFrom: cpuBefore,
        threadCpuFrom: threadCpuBefore,
        lateMs: 0,
        ticks: 0,
      }
      run.lateMs += lateMs
      run.ticks += 1
      return
    }
    // A tick late by less than RUN_STEP_MS ends a run; the recorded work is dropped unless the
    // run reached the floor.
    if (run !== null && run.lateMs >= floorMs) {
      report({
        from: run.from,
        to: from,
        cpuMs: (cpuBefore - run.cpuFrom) / 1000,
        threadCpuFrom: run.threadCpuFrom,
        threadCpuTo: threadCpuBefore,
        lateMs: run.lateMs,
        ticks: run.ticks,
      })
    } else options.work.clear()
    run = null
  }
  const every =
    options.setInterval ??
    ((run: () => void, ms: number): unknown => {
      const timer = setInterval(run, ms)
      // Never the reason the process stays alive.
      timer.unref()
      return timer
    })
  const handle = every(tick, tickMs)
  let gc: PerformanceObserver | null = null
  if (options.observeGc ?? true) {
    gc = new PerformanceObserver((list) => {
      const horizon = now() - GC_HORIZON_MS
      collections = collections.filter((entry) => entry.startTime >= horizon)
      for (const entry of list.getEntries()) {
        collections.push({ startTime: entry.startTime, duration: entry.duration })
        const { detail } = entry as typeof entry & { readonly detail: NodeGCPerformanceDetail }
        if (detail.kind === constants.NODE_PERFORMANCE_GC_MAJOR) counts.fullCollections += 1
      }
    })
    gc.observe({ entryTypes: ['gc'] })
  }
  return {
    stop: () => {
      ;(options.clearInterval ?? ((timer) => clearInterval(timer as NodeJS.Timeout)))(handle)
      gc?.disconnect()
    },
    takeCounts: () => {
      const taken = counts
      counts = {
        ticks: 0,
        stalls: 0,
        waits: 0,
        asleep: 0,
        outOfSight: 0,
        fullCollections: 0,
        longestLateMs: 0,
        lastTickAt: taken.lastTickAt,
      }
      return taken
    },
  }
}

/** The health line: what the watch counted in the period, or that it did not tick. */
export function watchHealthSays(counts: WatchCounts, periodMs: number, at: number): string {
  const minutes = Math.round(periodMs / 60_000)
  if (counts.ticks === 0) {
    const last =
      counts.lastTickAt === null
        ? 'it has never ticked'
        : `it last ticked ${Math.round((at - counts.lastTickAt) / 1000)} s ago`
    return `the stall watch did not tick in the last ${minutes} min; ${last}`
  }
  const quiet = counts.asleep + counts.outOfSight
  return (
    `the stall watch ticked ${counts.ticks} times in the last ${minutes} min: ` +
    `${counts.stalls} ${counts.stalls === 1 ? 'stall' : 'stalls'}, ` +
    `${counts.waits} ${counts.waits === 1 ? 'wait' : 'waits'}, ` +
    `${quiet} late while asleep or out of sight; ` +
    `longest late tick ${Math.round(Math.max(0, counts.longestLateMs))} ms; ` +
    `${counts.fullCollections} full garbage ${counts.fullCollections === 1 ? 'collection' : 'collections'}`
  )
}

/**
 * Write the health line every {@link HEALTH_EVERY_MS}, on a timer of its own: a watch whose timer
 * stopped cannot say so itself.
 */
export function startWatchHealth(options: {
  readonly watch: Pick<StallWatch, 'takeCounts'>
  readonly log: (line: string) => void
  /** More to say on the same line — the page's own recorder, once it reports. */
  readonly andAlso?: () => string | null
  readonly now?: () => number
  readonly everyMs?: number
  readonly setInterval?: (run: () => void, ms: number) => unknown
}): void {
  const now = options.now ?? (() => performance.now())
  const everyMs = options.everyMs ?? HEALTH_EVERY_MS
  const say = sayingTo(options.log)
  const every =
    options.setInterval ??
    ((run: () => void, ms: number): unknown => {
      const timer = setInterval(run, ms)
      timer.unref()
      return timer
    })
  every(() => {
    const said = watchHealthSays(options.watch.takeCounts(), everyMs, now())
    say(withMore(said, options.andAlso))
  }, everyMs)
}

/**
 * The same object, with each string-keyed method timed under `<name>.<method>` inside
 * `around`; one wrapper per method, cached.
 */
export function timedMethods<T extends object>(
  target: T,
  name: string,
  work: MainThreadWork,
  around: <R>(label: string, call: () => R) => R = (_label, call) => call(),
): T {
  const wrappers = new Map<string, (...args: unknown[]) => unknown>()
  return new Proxy(target, {
    get(object, key, receiver) {
      const value: unknown = Reflect.get(object, key, receiver)
      if (typeof value !== 'function' || typeof key !== 'string') return value
      let wrapper = wrappers.get(key)
      if (wrapper === undefined) {
        const label = `${name}.${key}`
        const method = value as (...args: unknown[]) => unknown
        wrapper = (...args: unknown[]) =>
          around(label, () => work.timed(label, () => method.apply(object, args)))
        wrappers.set(key, wrapper)
      }
      return wrapper
    },
  })
}

/** A line with what `more` adds, or the line alone when it adds nothing or throws. */
function withMore(said: string, more: (() => string | null) | undefined): string {
  try {
    const added = more?.() ?? null
    return added === null ? said : `${said}; ${added}`
  } catch {
    return said
  }
}
