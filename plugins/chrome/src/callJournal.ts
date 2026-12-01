import fs from 'node:fs'
import path from 'node:path'
import { performance } from 'node:perf_hooks'
import { reportBlockingSteps } from './blockingStep.js'

/**
 * Where a call is. Each phase lasts until the next one starts:
 * - tool: work the tool does before any wait below (and all of it for tools without one)
 * - download-policy: waiting for Chrome to route this profile's downloads to the agent
 * - profile-gate: waiting for the profile's open/show queue (open_tab, show_tab)
 * - browser-start: starting Chrome or confirming it runs (open_tab)
 * - new-tab: Chrome creating the tab and naming its window (open_tab)
 * - tab-turn: waiting for an earlier call on the same tab
 * - window: waiting for the tab's window
 * - action: the page action itself
 * - after-action: reading the title after a navigation
 * - download-policy-release: waiting for Chrome to route downloads back before replying
 */
type CallPhase =
  | 'tool'
  | 'download-policy'
  | 'profile-gate'
  | 'browser-start'
  | 'new-tab'
  | 'tab-turn'
  | 'window'
  | 'action'
  | 'after-action'
  | 'download-policy-release'
type Detail = () => Record<string, number | string | boolean | undefined> | undefined
export interface CallTrace {
  readonly id: number
  phase(phase: CallPhase, detail?: Detail): void
  /** Mark this call as the one running under `key` (for example a tab) until the returned stop. */
  hold(key: string): () => void
  /** Who runs under `key` when the wait starts; its state is read when the record is written. */
  holderOf(key: string): Detail
}
export interface CallJournal {
  begin(
    tool: string,
    args: unknown,
    signal: AbortSignal,
    appCall?: string,
  ): CallTrace & {
    stage(stage: string): void
    end(outcome: { error?: string; isError?: boolean }): void
  }
  close(): void
}
/** A call this long, abandoned or failed is written with its phases. A record, not a limit. */
const SLOW_CALL_MS = 5000
const STALL_MS = 1000
/** One file per UTC day; days older than this are removed when a new day's file starts. */
const KEEP_DAYS = 15
/** Past this a day keeps only its start and hourly lines, so a bad day cannot crowd out others. */
const DAY_BYTES = 4 * 1024 * 1024
const DAY_FILE = /^chrome-calls-(\d{4}-\d{2}-\d{2})\.jsonl$/
const BLOCKING_LINE_MS = 500
const STAGE_PHASE: Partial<Record<string, CallPhase>> = {
  'browser-ready': 'new-tab',
  'page-ready': 'action',
  'page-loaded': 'after-action',
}
/** A fixed category for an error text. The text itself is never kept: it can hold page data. */
export function errorKind(text: string): string {
  const kinds: [RegExp, string][] = [
    [/not ready within/, 'not-ready'],
    [/^(Error: )?cancelled before/, 'cancelled'],
    [/NAVIGATION_FAILED/, 'navigation-failed'],
    [/TAB_CREATED/, 'tab-created-window-unknown'],
    [/is unknown \(|no longer exists/, 'tab-gone'],
    [/being restarted/, 'profile-restarting'],
    [/dialog/, 'dialog'],
    [/in use|another Chrome|registry busy/, 'profile-in-use'],
    [/Plugin unavailable/, 'unavailable'],
    [/[Tt]imeout|timed out/, 'timeout'],
  ]
  return kinds.find(([re]) => re.test(text))?.[1] ?? 'other'
}
function argsShape(args: unknown): Record<string, unknown> {
  const a = (args ?? {}) as Record<string, unknown>
  const tab = typeof a.tabId === 'string' && /^t\d+$/.test(a.tabId) ? a.tabId : undefined
  return {
    ...(tab ? { tab } : {}),
    ...(typeof a.profile === 'string' ? { profile: a.profile } : {}),
    ...(typeof a.timeoutMs === 'number' ? { timeoutMs: a.timeoutMs } : {}),
  }
}
const round = (ms: number) => Math.round(ms)
/** Reads a detail for the record; a detail that throws is left out. */
function look(detail: Detail | undefined): ReturnType<Detail> {
  try {
    return detail?.()
  } catch {
    return undefined
  }
}
/**
 * Keeps, in `dir`, a line for every slow, abandoned or failed call with the time it spent in each
 * phase, a line when the server's thread was stopped, and hourly call counts per tool. One file
 * per UTC day, kept 15 days. No URL, page text, title, selector or error text is written.
 */
export function createCallJournal(opts: {
  dir: string
  version: string
  now?: () => number
  warn?: (msg: string) => void
}): CallJournal {
  const now = opts.now ?? Date.now
  let day = ''
  let file = ''
  let size = 0
  let full = false
  let failed = false
  const startDay = (today: string) => {
    day = today
    file = path.join(opts.dir, `chrome-calls-${today}.jsonl`)
    full = false
    try {
      size = fs.statSync(file).size
    } catch {
      size = 0
    }
    const oldest = new Date(Date.parse(today) - KEEP_DAYS * 86_400_000).toISOString().slice(0, 10)
    for (const name of fs.readdirSync(opts.dir)) {
      const kept = DAY_FILE.exec(name)?.[1]
      if (kept && kept < oldest) fs.rmSync(path.join(opts.dir, name), { force: true })
    }
  }
  const write = (line: Record<string, unknown>) => {
    const at = new Date(now()).toISOString()
    try {
      if (at.slice(0, 10) !== day) startDay(at.slice(0, 10))
      const essential = line.kind === 'start' || line.kind === 'hour'
      if (full && !essential) return
      let text = JSON.stringify({ at, ...line }) + '\n'
      if (!essential && size + Buffer.byteLength(text) > DAY_BYTES) {
        full = true
        text = JSON.stringify({ at, kind: 'day-full' }) + '\n'
      }
      fs.appendFileSync(file, text, { mode: 0o600 })
      size += Buffer.byteLength(text)
    } catch {
      if (!failed) opts.warn?.('call journal could not be written')
      failed = true
    }
  }
  type Holder = { id: number; tool: string; since: number; until?: number; gaveUp: boolean }
  const holders = new Map<string, Holder>()
  type Count = { calls: number; slow: number; gaveUp: number; errors: number }
  let hour = Math.floor(now() / 3_600_000)
  let counts = new Map<string, Count>()
  let loop = { maxLagMs: 0, stalls: 0 }
  type Blocked = { n: number; ms: number; maxMs: number }
  let blocked = new Map<string, Blocked>()
  let blockedTotal = 0
  const flushHour = (closing = false) => {
    const current = Math.floor(now() / 3_600_000)
    if (current === hour && !closing) return
    if (counts.size || loop.stalls || blocked.size)
      write({
        kind: 'hour',
        hour: new Date(hour * 3_600_000).toISOString(),
        ...(closing ? { partial: true } : {}),
        tools: Object.fromEntries(counts),
        loop,
        blocking: Object.fromEntries(blocked),
      })
    hour = current
    counts = new Map()
    loop = { maxLagMs: 0, stalls: 0 }
    blocked = new Map()
  }
  let nextId = 1
  write({ kind: 'start', version: opts.version, pid: process.pid, node: process.version })
  reportBlockingSteps((step, ms, outermost) => {
    if (outermost) blockedTotal += ms
    const b = blocked.get(step) ?? { n: 0, ms: 0, maxMs: 0 }
    b.n++
    b.ms = round(b.ms + ms)
    b.maxMs = Math.max(b.maxMs, round(ms))
    blocked.set(step, b)
    if (ms >= BLOCKING_LINE_MS) write({ kind: 'blocking', step, ms: round(ms) })
  })
  let last = performance.now()
  const timer = setInterval(() => {
    const t = performance.now()
    const lag = t - last - STALL_MS
    last = t
    loop.maxLagMs = Math.max(loop.maxLagMs, round(lag))
    if (lag >= STALL_MS) {
      loop.stalls++
      write({ kind: 'stall', ms: round(lag) })
    }
    flushHour()
  }, STALL_MS)
  timer.unref()
  return {
    begin(tool, args, signal, appCall) {
      const id = nextId++
      const started = now()
      const blockedAtStart = blockedTotal
      const ids = {
        id,
        ...(appCall ? { appCall } : {}),
        tool,
        startedAt: new Date(started).toISOString(),
      }
      type Seen = ReturnType<Detail>
      const phases: [CallPhase, number, Detail | undefined, Seen][] = [
        ['tool', started, undefined, undefined],
      ]
      const held = new Set<string>()
      let gaveUpAt: number | undefined
      const shape = argsShape(args)
      const live = new WeakSet<Detail>()
      const blockedMs = () => round(blockedTotal - blockedAtStart)
      const timeline = (at: number) =>
        phases.map(([phase, from], i) => [
          phase,
          round((i + 1 < phases.length ? phases[i + 1]![1] : at) - from),
        ])
      const current = () => phases[phases.length - 1]!
      const onAbort = () => {
        try {
          gaveUp()
        } catch {
          // A record must never break the call it describes.
        }
      }
      const gaveUp = () => {
        gaveUpAt = now()
        for (const key of held) holders.get(key)!.gaveUp = true
        const [phase, from, detail, seen] = current()
        write({
          kind: 'gave-up',
          ...ids,
          ...shape,
          afterMs: round(gaveUpAt - started),
          blockedMs: blockedMs(),
          phase,
          phaseMs: round(gaveUpAt - from),
          ...(look(detail) ?? seen ?? {}),
          phases: timeline(gaveUpAt),
        })
      }
      if (signal.aborted) onAbort()
      else signal.addEventListener('abort', onAbort, { once: true })
      const trace: ReturnType<CallJournal['begin']> = {
        id,
        phase(phase, detail) {
          phases.push([phase, now(), detail, look(detail)])
        },
        stage(stage) {
          const phase = STAGE_PHASE[stage]
          if (phase) trace.phase(phase)
        },
        hold(key) {
          const holder: Holder = { id, tool, since: now(), gaveUp: gaveUpAt !== undefined }
          holders.set(key, holder)
          held.add(key)
          return () => {
            held.delete(key)
            holder.until ??= now()
            if (holders.get(key) === holder) holders.delete(key)
          }
        },
        holderOf(key) {
          let found: Holder | undefined
          let looked = false
          const detail: Detail = () => {
            if (!looked) {
              looked = true
              const h = holders.get(key)
              found = h && h.id !== id ? h : undefined
            }
            return found
              ? {
                  behindCall: found.id,
                  behindTool: found.tool,
                  behindRunningMs: round((found.until ?? now()) - found.since),
                  behindGaveUp: found.gaveUp,
                }
              : undefined
          }
          live.add(detail)
          return detail
        },
        end(outcome) {
          signal.removeEventListener('abort', onAbort)
          for (const key of [...held]) {
            const h = holders.get(key)
            if (h?.id === id) {
              h.until ??= now()
              holders.delete(key)
            }
          }
          const ended = now()
          const ms = ended - started
          const error = outcome.error !== undefined
          flushHour()
          const count = counts.get(tool) ?? { calls: 0, slow: 0, gaveUp: 0, errors: 0 }
          count.calls++
          if (ms >= SLOW_CALL_MS) count.slow++
          if (gaveUpAt !== undefined) count.gaveUp++
          if (error) count.errors++
          counts.set(tool, count)
          if (ms < SLOW_CALL_MS && gaveUpAt === undefined && !error) return
          const slowest = phases.reduce<{ i: number; ms: number }>(
            (best, [, from], i) => {
              const d = (i + 1 < phases.length ? phases[i + 1]![1] : ended) - from
              return d > best.ms ? { i, ms: d } : best
            },
            { i: 0, ms: -1 },
          )
          const [slowestPhase, , detail, seen] = phases[slowest.i]!
          write({
            kind: 'call',
            ...ids,
            ...shape,
            ms: round(ms),
            blockedMs: blockedMs(),
            outcome: error ? (outcome.isError ? 'error' : 'tool-error') : 'ok',
            ...(error ? { errorKind: errorKind(outcome.error!) } : {}),
            ...(gaveUpAt !== undefined ? { finishedAfterGiveUpMs: round(ended - gaveUpAt) } : {}),
            slowestPhase,
            ...((detail && live.has(detail) ? look(detail) : seen) ?? {}),
            phases: timeline(ended),
          })
        },
      }
      return trace
    },
    close() {
      flushHour(true)
      clearInterval(timer)
      reportBlockingSteps(undefined)
    },
  }
}
