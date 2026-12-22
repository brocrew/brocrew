import { getHeapSpaceStatistics } from 'node:v8'
import { memoryDiagnostic } from './worker-memory'
import { pruneDatabaseMemory } from './database-memory'
/**
 * Logs a line each time memory crosses a new step above a floor: one line for the app's own
 * processes (main, window, helpers) with a per-process breakdown and its agents' total said
 * apart, and a separate line for the agents only past a floor a runaway reaches. It never
 * kills anything and shows nothing in the UI; a normal run logs nothing.
 */

import { describeSpawned, totalBytes, type SpawnedProcess } from './process-tree'

export interface MemoryWatchOptions {
  /** The figure the line counts; injected so tests can drive it. */
  sample: () => number
  /** Appended to the line: the per-process breakdown that says which process grew. */
  detail?: () => string
  confirm?: () => Promise<{ bytes: number; detail: string } | null>
  footprintCounts?: () => string | undefined
  log: (message: string) => void
  /**
   * Defaults to theAppItselfHeadline and is ignored when confirm is set; passing one also drops
   * the memoryDiagnostic() suffix.
   */
  headline?: (bytes: number) => string
  setInterval: (fn: () => void, ms: number) => unknown
  clearInterval: (handle: unknown) => void
  floorBytes?: number
  stepBytes?: number
  /**
   * When the figure falls below this, the resident-step record resets so the next climb is logged
   * from the floor; set for the agents, whose processes come and go, and left out for the app
   * itself. The footprint step record resets below half a step under the floor either way.
   */
  rearmBelowBytes?: number
  intervalMs?: number
}

/**
 * Well above what the app's own processes normally hold (about 1 GB), yet low enough to show
 * the shape of a climb; crossing it only writes a log line.
 */
const MEMORY_FLOOR_BYTES = 2 * 1024 ** 3
const MEMORY_STEP_BYTES = 1024 ** 3

/**
 * Well above what agents' test runs reach (about 10 GB), so only a runaway writes the agents'
 * line.
 */
export const AGENTS_MEMORY_FLOOR_BYTES = 16 * 1024 ** 3
export const AGENTS_MEMORY_STEP_BYTES = 4 * 1024 ** 3

/**
 * Capped at three quarters of machine memory because ps counts only resident memory, so on a
 * smaller Mac a 16 GiB floor could never be reached.
 */
export function agentsMemoryFloorFor(machineBytes: number): number {
  return Math.min(AGENTS_MEMORY_FLOOR_BYTES, Math.floor(machineBytes * 0.75))
}

/**
 * The app's line refreshes the spawned-process listing each tick (ps is cut off at
 * PS_TIMEOUT_MS), so the agents' line starts this much later to read that tick's listing.
 */
export const AGENTS_LINE_LAG_MS = 5_000
/** Every 30s: fine enough to catch a climb of minutes, coarse enough to cost nothing. */
const MEMORY_INTERVAL_MS = 30_000

export interface MemoryWatch {
  stop(): void
}

export function startMemoryWatch(options: MemoryWatchOptions): MemoryWatch {
  const floor = options.floorBytes ?? MEMORY_FLOOR_BYTES
  const step = options.stepBytes ?? MEMORY_STEP_BYTES
  /**
   * The highest step already logged; it does not reset when memory falls (unless rearmBelowBytes
   * says so), so swinging across one boundary is not logged again and again.
   */
  let reported = 0
  let confirmedStep = 0
  let confirming = false
  let stopped = false

  const tick = (): void => {
    if (stopped) return
    pruneDatabaseMemory()
    const rss = options.sample()
    if (options.rearmBelowBytes !== undefined && rss < options.rearmBelowBytes) reported = 0
    // Halfway between the floor and nothing above it: a fall this far ends a climb, so the next one
    // is said again with its breakdown, though swinging across one boundary is not.
    if (rss < (options.rearmBelowBytes ?? floor - step / 2)) confirmedStep = 0
    if (rss < floor) return
    const crossed = floor + Math.floor((rss - floor) / step) * step
    const confirm = options.confirm
    if (confirming || (confirm === undefined && crossed <= reported)) return
    const detail = options.detail?.()
    if (confirm !== undefined) {
      confirming = true
      void (async () => confirm())()
        .catch(() => null)
        .then((result) => {
          if (stopped) return
          if (result === null) {
            if (crossed <= reported) return
            reported = crossed
            options.log(
              theAppItselfHeadline(rss, 'resident') +
                (detail ? ` ${detail}` : '') +
                ` ${memoryDiagnostic()}`,
            )
            return
          }
          if (result.bytes < floor) return
          const stepReached = floor + Math.floor((result.bytes - floor) / step) * step
          if (stepReached <= confirmedStep) return
          confirmedStep = stepReached
          const { heapUsed, heapTotal, external, arrayBuffers } = process.memoryUsage()
          const counts = options.footprintCounts?.()
          options.log(
            theAppItselfHeadline(result.bytes, 'footprint') +
              ` ${result.detail} [main-thread memory bytes: heapUsed=${heapUsed} heapTotal=${heapTotal}` +
              ` external=${external} arrayBuffers=${arrayBuffers}]` +
              ` [main-thread heap spaces used bytes: ${heapSpacesUsed()}]` +
              (counts === undefined ? '' : ` [held root counts: ${counts}]`) +
              ` ${memoryDiagnostic()}`,
          )
        })
        .finally(() => {
          confirming = false
        })
      return
    }
    reported = crossed
    options.log(
      (options.headline ?? theAppItselfHeadline)(rss) +
        (detail ? ` ${detail}` : '') +
        (options.headline === undefined ? ` ${memoryDiagnostic()}` : ''),
    )
  }

  const handle = options.setInterval(tick, options.intervalMs ?? MEMORY_INTERVAL_MS)
  return {
    stop(): void {
      stopped = true
      options.clearInterval(handle)
    },
  }
}

/**
 * Card 1513: which V8 space holds the main thread's heap; large answers land in
 * large_object_space, many small kept rows in old_space.
 */
function heapSpacesUsed(): string {
  return getHeapSpaceStatistics()
    .filter((space) => space.space_used_size > 0)
    .map((space) => `${space.space_name}=${space.space_used_size}`)
    .join(' ')
}

export function theAppItselfHeadline(bytes: number, metric?: 'footprint' | 'resident'): string {
  const amount =
    metric === 'footprint'
      ? `${gb(bytes)} GB of physical footprint`
      : metric === 'resident'
        ? `${gb(bytes)} GB of resident memory (may include memory the system can reclaim)`
        : `${gb(bytes)} GB`
  return (
    `[memory] BroCrew itself — its main process, its window and their helpers — is holding ` +
    `${amount}, far above what it normally holds (about 1 GB at most). If it keeps climbing, ` +
    'capture a heap snapshot before quitting it: a quit or a kill takes the evidence with it.'
  )
}

export function theAgentsHeadline(bytes: number): string {
  return (
    `[memory] BroCrew's agents and the commands they run are holding ${gb(bytes)} GB, far above ` +
    'what they normally hold (about 10 GB at most, test runs included).'
  )
}

/**
 * Groups spawned processes by agent (head pid), largest first, and asks nameThem only for the
 * top `limit`; a group with no name is described by its own process name.
 */
export function theAgentsDetail(
  spawned: readonly SpawnedProcess[],
  nameThem: (heads: readonly number[]) => ReadonlyMap<number, string>,
  itselfBytes: number,
  limit = 3,
): string {
  const groups = new Map<number, SpawnedProcess[]>()
  for (const one of spawned) {
    const group = groups.get(one.head)
    if (group === undefined) groups.set(one.head, [one])
    else group.push(one)
  }
  const ranked = [...groups].sort(([, a], [, b]) => totalBytes(b) - totalBytes(a))
  const named = ranked.slice(0, limit)
  const names =
    named.length === 0 ? new Map<number, string>() : nameThem(named.map(([head]) => head))
  const said = named.map(([head, group]) => {
    const own = group.find((one) => one.pid === head)
    const who = names.get(head) ?? `a process BroCrew started (${own?.name ?? 'unnamed'})`
    const largest = [...group].sort((a, b) => b.rssBytes - a.rssBytes)
    const parts = largest.slice(0, 3).map((one) => `${one.name} ${gb(one.rssBytes)} GB`)
    const others = largest.slice(3)
    if (others.length > 0) parts.push(`and ${others.length} more ${gb(totalBytes(others))} GB`)
    return `${who} holds ${gb(totalBytes(group))} GB (${parts.join(', ')})`
  })
  const rest = ranked.slice(limit)
  if (rest.length > 0) {
    const held = rest.reduce((sum, [, group]) => sum + totalBytes(group), 0)
    said.push(`${rest.length} more ${rest.length === 1 ? 'holds' : 'hold'} ${gb(held)} GB`)
  }
  const most = said.length === 0 ? '' : `Holding the most: ${said.join('; ')}. `
  return `${most}BroCrew itself holds ${gb(itselfBytes)} GB.`
}

/** An entry of app.getAppMetrics(): Chromium's own processes only, none the app spawned. */
export interface OwnProcess {
  readonly type: string
  readonly name?: string
  /** ⚠️ In KILOBYTES — Electron's unit. */
  readonly memory: { readonly workingSetSize: number }
}

/**
 * Sums and names the app's own processes (e.g. `main:0.29GB window:0.19GB`), from
 * workingSetSize, or from macOS `footprint` output when given, which returns null unless it
 * holds exactly one phys_footprint per given pid.
 */
export function whatTheAppItselfHolds(processes: readonly OwnProcess[]): {
  bytes: number
  said: string
}
export function whatTheAppItselfHolds(
  processes: readonly (OwnProcess & { pid: number })[],
  footprintOutput: string,
): { bytes: number; said: string } | null
export function whatTheAppItselfHolds(
  processes: readonly (OwnProcess & { pid?: number })[],
  footprintOutput?: string,
): { bytes: number; said: string } | null {
  const footprints = new Map<number, number>()
  if (footprintOutput !== undefined) {
    const expected = new Set(processes.map(({ pid }) => pid))
    if (expected.size !== processes.length || expected.has(undefined)) return null
    const blocks = footprintOutput.split(/^.+? \[(\d+)\]: \d+-bit[ \t]+Footprint:/m)
    if (blocks.length !== 1 + expected.size * 2) return null
    for (let i = 1; i < blocks.length; i += 2) {
      const pid = Number(blocks[i])
      const matches = [...(blocks[i + 1] ?? '').matchAll(/^[ \t]*phys_footprint: (\d+) B[ \t]*$/gm)]
      const bytes = Number(matches[0]?.[1])
      if (!expected.delete(pid) || matches.length !== 1 || !Number.isSafeInteger(bytes)) return null
      footprints.set(pid, bytes)
    }
  }

  let bytes = 0
  const parts: string[] = []
  for (const one of processes) {
    const held =
      footprintOutput === undefined
        ? one.memory.workingSetSize * 1024
        : footprints.get(one.pid ?? 0)
    if (held === undefined) return null
    bytes += held
    parts.push(`${plainNameOf(one)}:${gb(held)}GB`)
  }
  if (footprintOutput !== undefined && !Number.isSafeInteger(bytes)) return null
  return { bytes, said: parts.join(' ') }
}

/** A listing not read yet or unreadable is said as such, never as no agents running. */
export function whatItsAgentsHoldApart(
  spawned: readonly SpawnedProcess[] | 'not-read-yet' | 'unreadable',
): string {
  if (spawned === 'not-read-yet') return 'What its agents hold has not been read yet.'
  if (spawned === 'unreadable') return 'What its agents hold could not be read.'
  if (spawned.length === 0) return 'None of its agents is running.'
  return (
    `Apart from this, its agents and the commands they run hold ${gb(totalBytes(spawned))} GB ` +
    `[${describeSpawned(spawned)}].`
  )
}

function plainNameOf(one: OwnProcess): string {
  if (one.type === 'Browser') return 'main'
  if (one.type === 'Tab') return 'window'
  if (one.type === 'GPU') return 'graphics'
  if (one.type === 'Utility' && one.name !== undefined && one.name !== '') {
    return one.name
      .toLowerCase()
      .replace(/ service$/, '')
      .replace(/\s+/g, '-')
  }
  return one.type.toLowerCase().replace(/\s+/g, '-')
}

const gb = (bytes: number): string => (bytes / 1024 ** 3).toFixed(2)
