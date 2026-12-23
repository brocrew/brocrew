/**
 * Measures the OS processes this app spawned (agents and their commands), which
 * `app.getAppMetrics()` cannot see because it lists only Chromium's processes. It only reads; it
 * never kills or throttles anything itself.
 * `ps` rss counts shared pages, so it overstates against getAppMetrics' phys_footprint: report
 * the two side by side, never added together.
 */

/**
 * No headers, and the command comes last so it may contain spaces; parseProcessTable relies on
 * this shape.
 */
const PS_COLUMNS = 'pid=,ppid=,rss=,comm='

/**
 * `x` is required: agents spawned by a GUI app have no controlling terminal, so plain `-a` misses
 * them.
 */
export const PS_ARGS: readonly string[] = ['-axo', PS_COLUMNS]

export function psArgsFor(pids: readonly number[]): string[] {
  return ['-o', PS_COLUMNS, '-p', pids.join(',')]
}

/** macOS and Linux both report `rss` in kilobytes. */
const RSS_UNIT_BYTES = 1024

/**
 * Generous because `ps` slows down a lot on a loaded machine (over a second), which is when these
 * readings matter; it exists so a hung `ps` does not stop readings.
 */
export const PS_TIMEOUT_MS = 2_000

/**
 * Far above a normal listing (about 110 KB for 1,100 processes), so overflowing means something
 * is wrong.
 */
export const PS_MAX_BUFFER_BYTES = 8 * 1024 * 1024

/**
 * Backstop for a `ps` that never exits, so its callback never runs. Longer than PS_TIMEOUT_MS and
 * shorter than the 30 s watchdog tick.
 */
export const PS_READ_DEADLINE_MS = 10_000

export interface ProcessRow {
  pid: number
  ppid: number
  rssBytes: number
  /** Basename of the executable, e.g. `codex`, `node`. */
  name: string
}

export interface SpawnedProcess {
  pid: number
  rssBytes: number
  name: string
  /**
   * The pid of the process directly under ours that this one descends from (itself if we started
   * it), so an agent's memory can be grouped with its commands'.
   */
  head: number
}

/**
 * The command is the last field because it can contain spaces. Lines that do not parse are
 * skipped, since a process can exit mid-listing.
 */
export function parseProcessTable(text: string): ProcessRow[] {
  const rows: ProcessRow[] = []
  for (const line of text.split('\n')) {
    const match = /^\s*(\d+)\s+(\d+)\s+(\d+)\s+(.*)$/.exec(line)
    if (match === null) continue
    const [, pid, ppid, rss, command] = match
    const name = (command ?? '').trim()
    rows.push({
      pid: Number(pid),
      ppid: Number(ppid),
      rssBytes: Number(rss) * RSS_UNIT_BYTES,
      name: name.slice(name.lastIndexOf('/') + 1) || 'unknown',
    })
  }
  return rows
}

/**
 * Returns null when `ps` produced no listing (failed to start, overflowed, or was killed). A
 * numeric exit code still counts as a listing, because `ps -p` exits 1 with no output when none of
 * the pids is alive.
 */
export function residentSizesIn(
  error: { readonly code?: unknown } | null,
  listing: string,
): ReadonlyMap<number, number> | null {
  if (error !== null && typeof error.code !== 'number') return null
  return new Map(parseProcessTable(listing).map((row) => [row.pid, row.rssBytes]))
}

/**
 * Pids in alreadyCounted (Chromium's own, counted by getAppMetrics) are walked through but not
 * returned, to avoid counting them twice. The seen set guards against cycles from pid reuse in a
 * non-atomic snapshot. Processes reparented to ppid 1 after their parent dies (agents are spawned
 * detached) are not seen.
 */
export function spawnedDescendants(
  rows: readonly ProcessRow[],
  rootPid: number,
  alreadyCounted: ReadonlySet<number>,
): SpawnedProcess[] {
  const childrenOf = new Map<number, ProcessRow[]>()
  for (const row of rows) {
    const siblings = childrenOf.get(row.ppid)
    if (siblings === undefined) childrenOf.set(row.ppid, [row])
    else siblings.push(row)
  }

  const found: SpawnedProcess[] = []
  const seen = new Set<number>([rootPid])
  const queue: number[] = [rootPid]
  const headOf = new Map<number, number>()
  while (queue.length > 0) {
    const pid = queue.shift() as number
    for (const child of childrenOf.get(pid) ?? []) {
      if (seen.has(child.pid)) continue
      seen.add(child.pid)
      queue.push(child.pid)
      // A child of a Chromium process heads its own group, because the Chromium process is never
      // named.
      const head =
        pid === rootPid || alreadyCounted.has(pid) ? child.pid : (headOf.get(pid) ?? child.pid)
      headOf.set(child.pid, head)
      // Walk THROUGH a counted process — a Chromium utility could itself have spawned something,
      // and skipping its subtree would reopen the same blindness one level down.
      if (alreadyCounted.has(child.pid)) continue
      found.push({ pid: child.pid, rssBytes: child.rssBytes, name: child.name, head })
    }
  }
  return found
}

export const totalBytes = (spawned: readonly Pick<SpawnedProcess, 'rssBytes'>[]): number =>
  spawned.reduce((sum, p) => sum + p.rssBytes, 0)

/**
 * Largest first; only `limit` are named and the rest are summed into one +N field, so the named
 * list never hides part of the total.
 */
export function describeSpawned(
  spawned: readonly Pick<SpawnedProcess, 'rssBytes' | 'name'>[],
  limit = 4,
): string {
  const sorted = [...spawned].sort((a, b) => b.rssBytes - a.rssBytes)
  const named = sorted
    .slice(0, limit)
    .map((p) => `${p.name}:${(p.rssBytes / 1024 ** 3).toFixed(2)}GB`)
  const rest = sorted.slice(limit)
  if (rest.length === 0) return named.join(' ')
  return [...named, `+${rest.length}more:${(totalBytes(rest) / 1024 ** 3).toFixed(2)}GB`].join(' ')
}

export interface SpawnedReaderDeps {
  now: () => number
  /** Start one listing. Calls back with the table text, or an error and no text. */
  read: (done: (error: Error | null, table: string) => void) => void
  /** Pids already counted elsewhere (Chromium's), read when each reading starts. */
  chromiumPids: () => ReadonlySet<number>
  rootPid: number
  deadlineMs?: number
}

export interface SpawnedReader {
  /** Begin a reading unless one is already outstanding and still within its deadline. */
  refresh(): void
  /** The most recent successful reading. Empty before the first one, and after a failure. */
  snapshot(): SpawnedProcess[]
  /** Whether the last completed reading failed — which is NOT the same as finding nothing. */
  failed(): boolean
  /** Whether any reading has completed; before then an empty snapshot means nothing. */
  everRead(): boolean
}

/**
 * The deadline lets a new reading start even if a hung `ps` never calls back, so readings cannot
 * stop for good.
 */
export function createSpawnedReader(deps: SpawnedReaderDeps): SpawnedReader {
  const deadlineMs = deps.deadlineMs ?? PS_READ_DEADLINE_MS
  let snapshot: SpawnedProcess[] = []
  let startedAt = 0
  let failed = false
  let everRead = false

  return {
    refresh(): void {
      const now = deps.now()
      if (startedAt !== 0 && now - startedAt < deadlineMs) return
      startedAt = now
      const chromiumPids = deps.chromiumPids()
      deps.read((error, table) => {
        startedAt = 0
        everRead = true
        if (error === null) {
          snapshot = spawnedDescendants(
            theAgentsRows(table, deps.rootPid),
            deps.rootPid,
            chromiumPids,
          )
          failed = false
        } else {
          snapshot = []
          failed = true
        }
      })
    },
    snapshot: () => snapshot,
    failed: () => failed,
    everRead: () => everRead,
  }
}

/**
 * Drops `ps` rows directly under our own pid, which are this app's own probes; an agent's own `ps`
 * sits under the agent and is kept.
 */
function theAgentsRows(table: string, rootPid: number): ProcessRow[] {
  return parseProcessTable(table).filter((row) => !(row.ppid === rootPid && row.name === 'ps'))
}

/** Whether a process with this id runs, whoever owns it. */
export function processRuns(pid: number): boolean {
  try {
    process.kill(pid, 0)
    return true
  } catch (error) {
    return (error as NodeJS.ErrnoException).code !== 'ESRCH'
  }
}
