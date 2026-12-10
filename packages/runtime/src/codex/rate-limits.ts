import { limitWindowFromNotice } from '@brobot2/shared'
import type { RuntimeEvent, TurnLimit } from '../events'
import { isRecord, readField, readNumber, readString } from '../wire-values'

/**
 * Walls arrive as their own fields; this only decides when the approach warning starts.
 */
const RATE_LIMIT_WARN_PERCENT = 90

interface CodexWindow {
  readonly slot: 'primary' | 'secondary'
  /** False when the provider sent no window in this slot. */
  readonly present: boolean
  /** A percentage, or undefined when not reported. */
  readonly usedPercent: number | undefined
  /** Epoch seconds, or `0` when absent or unusable. */
  readonly resetsAt: number
  readonly durationMins: number | undefined
}

/**
 * Both slots are always listed, even when one is missing, because fullestWindow reads them as a
 * pair.
 */
interface CodexBucket {
  readonly reached: string
  readonly spendControl: boolean
  readonly limitName: string
  readonly limitId: string
  readonly windows: readonly CodexWindow[]
}

function decodeCodexBucket(snapshot: Record<string, unknown>): CodexBucket {
  return {
    reached: readString(snapshot, 'rateLimitReachedType'),
    spendControl: readField(snapshot, 'spendControlReached') === true,
    limitName: readString(snapshot, 'limitName'),
    limitId: readString(snapshot, 'limitId'),
    windows: (['primary', 'secondary'] as const).map((slot) => {
      const window = readField(snapshot, slot)
      const resetsAt = readNumber(window, 'resetsAt')
      return {
        slot,
        present: isRecord(window),
        usedPercent: readNumber(window, 'usedPercent'),
        resetsAt: resetsAt !== undefined && resetsAt > 0 ? resetsAt : 0,
        durationMins: readNumber(window, 'windowDurationMins'),
      }
    }),
  }
}

type LimitNotice = Extract<RuntimeEvent, { type: 'error' }>

/**
 * The window is parsed from the words (limitWindowFromNotice), matching the key notices fold on.
 */
function notice(
  phrase: 'is rate-limited' | 'has reached its spend control' | 'is approaching its rate limit',
  after: string,
  resetsAt: number,
  usedPercent: number | null,
): LimitNotice {
  return {
    type: 'error',
    message: `codex ${phrase}${after}`,
    fatal: false,
    providerLimit: {
      provider: 'codex',
      window: limitWindowFromNotice(after),
      standing: phrase === 'is approaching its rate limit' ? 'about-to-stop' : 'stopped',
      resetsAt: resetsAt > 0 ? resetsAt * 1000 : null,
      usedPercent,
    },
  }
}

/**
 * Judges one frame alone (RateLimitWatch merges across frames), so it never names the bucket.
 * `credits` is not read: a zero balance is normal.
 */
export function rateLimitPressure(snapshot: unknown): LimitNotice | null {
  if (!isRecord(snapshot)) return null
  return bucketPressure(decodeCodexBucket(snapshot), false)
}

function bucketPressure(bucket: CodexBucket, qualify: boolean): LimitNotice | null {
  const worst = fullestWindow(bucket)
  const when = worst.resetsAt > 0 ? `; resets ${new Date(worst.resetsAt * 1000).toISOString()}` : ''
  const where = bucketWhere(bucket, qualify)
  if (bucket.reached) {
    const after = ` (${bucket.reached})${where} — the turn may stall until it resets${when}`
    return notice('is rate-limited', after, worst.resetsAt, null)
  }
  if (bucket.spendControl) {
    const after = `${where} — the turn may stall until it resets${when}`
    return notice('has reached its spend control', after, worst.resetsAt, null)
  }
  const used = worst.usedPercent ?? -1
  if (used < RATE_LIMIT_WARN_PERCENT) return null
  const figure = Math.round(used)
  const after = `${where} — ${figure}% of ${windowName(worst)} used${when}`
  return notice('is approaching its rate limit', after, worst.resetsAt, figure)
}

function bucketWhere(bucket: CodexBucket, qualify: boolean): string {
  const named = bucket.limitName || bucket.limitId
  return qualify && named ? ` on the ${named} limit` : ''
}

/**
 * Bucket keys come from the wire `limitId`, so the map is capped; past it a frame is judged alone.
 */
const MAX_TRACKED_BUCKETS = 16

/** The bucket for a frame that names no `limitId` and cannot be attributed. */
const UNNAMED_BUCKET = '(unnamed)'

interface RateLimitBucket {
  /** Everything observed about this bucket. Nulls never clear; sub-objects merge. */
  snapshot: Record<string, unknown>
  /** The last line this bucket showed; `null` again once it returns to quiet. */
  said: string | null
}

/**
 * Holds the provider's sparse rate-limit updates per bucket for one session. A null field keeps
 * the value seen before, so updates merge into the `account/rateLimits/read` baseline.
 */
export class RateLimitWatch {
  private readonly buckets = new Map<string, RateLimitBucket>()

  /** The provider's main bucket: the `limitId` of the read's `rateLimits`. Only seed sets it. */
  private primaryLimitId: string | null = null

  /** The line the over-the-cap path is deduped against. One string, not a map. */
  private overflowSaid: string | null = null

  /** The bucket the last frame merged into; a `null` key means judged alone over the cap ({@link lastReading}). */
  private lastObserved: { readonly key: string | null; readonly frame: unknown } | null = null

  /**
   * Prefers the held, merged snapshot, so a frame that omits a reset does not look like a window
   * without one.
   */
  lastReading(): UsageBucket | null {
    const last = this.lastObserved
    if (last === null) return null
    const bucket = last.key === null ? undefined : this.buckets.get(last.key)
    return { snapshot: bucket?.snapshot ?? last.frame, mainLimitId: this.primaryLimitId }
  }

  heldReadings(): UsageBucket[] {
    return [...this.buckets.values()].map((bucket) => ({
      snapshot: bucket.snapshot,
      mainLimitId: this.primaryLimitId,
    }))
  }

  /**
   * From the read's `ordinaryUsageAllowed`; recovery must not be inferred from percentages or
   * resets. `false` keeps the main wall standing with no reset until a read says `true`. `true`
   * suppresses the main wall until a rolling frame reports one.
   */
  private ordinaryUsageAllowed: boolean | null = null

  /** When a rolling frame last showed the main limit's wall, in ms; see `seed`. */
  private mainWallSeenAt = 0

  private seeded = false

  /** No reset while ordinary usage is disallowed, or for depleted credits, no window resets. */
  reachedLimit(): TurnLimit {
    const key = this.mainKey()
    const snapshot = key === null ? undefined : this.buckets.get(key)?.snapshot
    if (snapshot === undefined) return { provider: 'codex' }
    const bucket = decodeCodexBucket(snapshot)
    const window = bucket.reached || bucket.limitName || bucket.limitId
    const full = bucket.windows.filter((one) => (one.usedPercent ?? 0) >= 100)
    const resets =
      this.ordinaryUsageAllowed === false || window.endsWith('_credits_depleted')
        ? 0
        : full.length > 0
          ? Math.max(...full.map((one) => one.resetsAt))
          : fullestWindow(bucket).resetsAt
    return {
      provider: 'codex',
      ...(window === '' ? {} : { window }),
      ...(resets > 0 ? { resetsAt: resets * 1000 } : {}),
    }
  }

  /** True while the provider's last word was that usage is not allowed; the runtime re-reads before a turn. */
  awaitingTheProvidersWord(): boolean {
    return this.ordinaryUsageAllowed === false
  }

  /**
   * Only the main bucket speaks from a read; the others are held so later frames merge into them.
   */
  seed(response: unknown, now: number = Date.now(), askedAt: number = now): LimitNotice[] {
    const top = readField(response, 'rateLimits')
    const primary = readString(top, 'limitId')
    if (primary !== '') this.primaryLimitId = primary
    const allowed = readField(response, 'ordinaryUsageAllowed')
    if (allowed === true) {
      // A rolling wall on the main limit seen after this read was asked is the newer word.
      this.ordinaryUsageAllowed = this.mainWallSeenAt > askedAt ? null : true
    } else if (allowed === false) {
      this.ordinaryUsageAllowed = false
    }
    // A read with no boolean leaves a held word as it was.
    const seeds = new Map<string, Record<string, unknown>>()
    const byId = readField(response, 'rateLimitsByLimitId')
    if (isRecord(byId)) {
      for (const [key, value] of Object.entries(byId)) if (isRecord(value)) seeds.set(key, value)
    }
    // A server that filled only the backward-compatible view still gives us one bucket.
    if (isRecord(top) && !seeds.has(primary || UNNAMED_BUCKET)) {
      seeds.set(primary || UNNAMED_BUCKET, top)
    }
    for (const [key, snapshot] of seeds) {
      if (!this.buckets.has(key) && this.buckets.size >= MAX_TRACKED_BUCKETS) continue
      const bucket = this.buckets.get(key) ?? { snapshot: {}, said: null }
      // The first read runs alongside session start, so frames held are newer and go on top;
      // a later read was asked after them and goes on top.
      bucket.snapshot = this.seeded
        ? mergeSparse(bucket.snapshot, snapshot)
        : mergeSparse(snapshot, bucket.snapshot)
      this.buckets.set(key, bucket)
    }
    this.seeded = true
    this.dropExpired(now)
    const key = this.mainKey()
    const bucket = key === null ? undefined : this.buckets.get(key)
    if (key === null || bucket === undefined) return []
    const line = this.speak(key, bucket)
    return line === null ? [] : [line]
  }

  /** `now` is in milliseconds. */
  observe(incoming: unknown, now: number = Date.now()): LimitNotice | null {
    if (!isRecord(incoming)) {
      this.lastObserved = null
      return null
    }
    this.dropExpired(now)
    const key = this.keyFor(incoming)
    this.lastObserved = { key, frame: incoming }
    // Over the cap: judged alone, with no merged memory.
    if (key === null) {
      const said = rateLimitPressure(incoming)
      if (said === null) {
        this.overflowSaid = null
        return null
      }
      if (said.message === this.overflowSaid) return null
      this.overflowSaid = said.message
      return said
    }
    const bucket = this.buckets.get(key) ?? { snapshot: {}, said: null }
    bucket.snapshot = mergeSparse(bucket.snapshot, incoming)
    this.buckets.set(key, bucket)
    // A wall on the main limit reported after the read is the newer word; it overrides a `true` only.
    if (this.isMain(key) && readString(incoming, 'rateLimitReachedType') !== '') {
      this.mainWallSeenAt = now
      if (this.ordinaryUsageAllowed === true) this.ordinaryUsageAllowed = null
    }
    return this.speak(key, bucket)
  }

  private speak(key: string, bucket: RateLimitBucket): LimitNotice | null {
    const decoded = decodeCodexBucket(bucket.snapshot)
    const said = this.isMain(key)
      ? mainLimitPressure(decoded, this.qualifies(key), this.ordinaryUsageAllowed)
      : bucketPressure(decoded, this.qualifies(key))
    // Quiet clears the memory of what was said, so a returning wall is not deduped against an ended one.
    if (said === null) {
      bucket.said = null
      return null
    }
    if (said.message === bucket.said) return null
    bucket.said = said.message
    return said
  }

  private qualifies(key: string): boolean {
    return this.buckets.size > 1 && key !== this.primaryLimitId
  }

  private isMain(key: string): boolean {
    return key === this.mainKey()
  }

  private mainKey(): string | null {
    if (this.primaryLimitId !== null) return this.primaryLimitId
    return this.buckets.size === 1 ? ([...this.buckets.keys()][0] ?? null) : null
  }

  /**
   * A frame without a `limitId` goes to the main or only bucket when one is held, so it is judged
   * against what is held, not an empty bucket.
   */
  private keyFor(incoming: Record<string, unknown>): string | null {
    const named = readString(incoming, 'limitId')
    if (named !== '') return this.buckets.has(named) ? named : this.room(named)
    if (this.primaryLimitId !== null && this.buckets.has(this.primaryLimitId)) {
      return this.primaryLimitId
    }
    if (this.buckets.size === 1) return [...this.buckets.keys()][0] ?? null
    return this.buckets.has(UNNAMED_BUCKET) ? UNNAMED_BUCKET : this.room(UNNAMED_BUCKET)
  }

  private room(key: string): string | null {
    return this.buckets.size < MAX_TRACKED_BUCKETS ? key : null
  }

  /** Dropping a bucket also drops what it said, so a returning wall is news again. */
  private dropExpired(now: number): void {
    for (const [key, bucket] of this.buckets) {
      // Not the main limit while the provider says usage is not allowed; a reset passing is the forbidden inference.
      if (this.ordinaryUsageAllowed === false && this.isMain(key)) continue
      if (snapshotExpired(decodeCodexBucket(bucket.snapshot), now)) this.buckets.delete(key)
    }
  }
}

function mainLimitPressure(
  bucket: CodexBucket,
  qualify: boolean,
  ordinaryUsageAllowed: boolean | null,
): LimitNotice | null {
  if (ordinaryUsageAllowed === null) return bucketPressure(bucket, qualify)
  if (ordinaryUsageAllowed === false) {
    // No reset time, so nothing downstream ends the wall by one; spelled `is rate-limited` so it reads as stopped.
    const reached = bucket.reached || 'included usage not allowed'
    const after = ` (${reached})${bucketWhere(bucket, qualify)} — turns may stall until codex says usage is allowed again`
    return notice('is rate-limited', after, 0, null)
  }
  // Allowed: no wall whatever the marker says; an approach or spend control still speaks.
  return bucketPressure({ ...bucket, reached: '' }, qualify)
}

/** An unknown reset blocks expiry, and a bucket with no window never expires. */
function snapshotExpired(bucket: CodexBucket, now: number): boolean {
  const windows = bucket.windows.filter((window) => window.present)
  if (windows.length === 0) return false
  if (windows.some((window) => window.resetsAt === 0)) return false
  return windows.every((window) => window.resetsAt * 1000 <= now)
}

/**
 * Merge a sparse update into what is held at every level, since `RateLimitWindow` has two nullable
 * fields a rolling update may omit. Arrays replace.
 */
function mergeSparse(
  base: Record<string, unknown>,
  incoming: Record<string, unknown>,
): Record<string, unknown> {
  // Copy the base too: {@link seed} passes the provider's response, which the raw history also
  // holds, so a shallow spread would retain it by reference.
  const merged = copyRecord(base)
  for (const [key, value] of Object.entries(incoming)) {
    if (value === null || value === undefined) continue
    const held = merged[key]
    merged[key] =
      isMergeable(held) && isMergeable(value) ? mergeSparse(held, value) : structuredCopy(value)
  }
  return merged
}

function isMergeable(value: unknown): value is Record<string, unknown> {
  return isRecord(value) && !Array.isArray(value)
}

/** A copy of provider data before it is retained, so held state does not alias the raw history. */
function structuredCopy(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(structuredCopy)
  return isMergeable(value) ? copyRecord(value) : value
}

function copyRecord(value: Record<string, unknown>): Record<string, unknown> {
  const copy: Record<string, unknown> = {}
  for (const [key, inner] of Object.entries(value)) copy[key] = structuredCopy(inner)
  return copy
}

/** The primary wins a tie. */
function fullestWindow(bucket: CodexBucket): CodexWindow {
  const [primary, secondary] = bucket.windows as readonly [CodexWindow, CodexWindow]
  return (secondary.usedPercent ?? -1) > (primary.usedPercent ?? -1) ? secondary : primary
}

export interface UsageBucket {
  readonly snapshot: unknown
  readonly mainLimitId: string | null
}

/** `resetsAt` arrives in seconds and is given in ms. */
export function rateLimitUsage(held: UsageBucket | null): RuntimeEvent | null {
  if (held === null || !isRecord(held.snapshot)) return null
  const { mainLimitId } = held
  const bucket = decodeCodexBucket(held.snapshot)
  // Not keyed on the held-bucket count, so the label does not move as buckets come and go.
  const id = bucket.limitId
  const named =
    bucket.limitName || (mainLimitId !== null && id !== '' && id !== mainLimitId ? id : '')
  const readings = bucket.windows.flatMap((window) => {
    if (!window.present) return []
    const said = windowName(window)
    const name = said === 'this window' ? `its ${window.slot} window` : said
    const used = window.usedPercent
    if ((used === undefined || used < 0) && window.resetsAt === 0) return []
    return [
      {
        window: (named ? `${name} (${named})` : name).slice(0, 120),
        usedPercent: used !== undefined && used >= 0 ? used : null,
        resetsAt: window.resetsAt > 0 ? window.resetsAt * 1000 : null,
      },
    ]
  })
  return readings.length === 0 ? null : { type: 'provider_usage', readings }
}

function windowName(window: CodexWindow): string {
  const mins = window.durationMins
  if (mins === undefined || mins <= 0) return 'this window'
  if (mins % 1440 === 0) return `a ${mins / 1440}-day window`
  if (mins % 60 === 0) return `a ${mins / 60}-hour window`
  return `a ${Math.round(mins)}-minute window`
}
