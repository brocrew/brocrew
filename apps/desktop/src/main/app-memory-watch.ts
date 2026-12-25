import { execFile } from 'node:child_process'
import { totalmem } from 'node:os'
import { app } from 'electron'
import { logWarn } from './logging/log'
import {
  AGENTS_LINE_LAG_MS,
  AGENTS_MEMORY_STEP_BYTES,
  agentsMemoryFloorFor,
  startMemoryWatch,
  theAgentsDetail,
  theAgentsHeadline,
  whatItsAgentsHoldApart,
  whatTheAppItselfHolds,
} from './memory-watch'
import {
  PS_ARGS,
  PS_MAX_BUFFER_BYTES,
  PS_TIMEOUT_MS,
  createSpawnedReader,
  totalBytes,
} from './process-tree'
import type { RuntimeHost } from './runtime/runtime-host'

type MemoryWatchHost = Pick<RuntimeHost, 'heldRootCounts' | 'whoseAgentsAre'>

export function startAppMemoryWatch(host: () => MemoryWatchHost | null): void {
  let appMetrics: ReturnType<typeof app.getAppMetrics> = []
  const spawnedReader = createSpawnedReader({
    now: () => Date.now(),
    rootPid: process.pid,
    chromiumPids: () => new Set(appMetrics.map((metric) => metric.pid)),
    read: (done) => {
      // Some refusals are thrown here, not handed to the callback, and this runs on a timer.
      try {
        execFile(
          'ps',
          [...PS_ARGS],
          {
            encoding: 'utf8',
            timeout: PS_TIMEOUT_MS,
            maxBuffer: PS_MAX_BUFFER_BYTES,
            killSignal: 'SIGKILL',
          },
          (error, stdout) => done(error, stdout),
        )
      } catch (error) {
        done(error as Error, '')
      }
    },
  })

  let itself = whatTheAppItselfHolds([])
  let agentsApart = ''
  const intoTheMemoryLog = (message: string): void => logWarn('memory', message)
  const unrefdInterval = (fn: () => void, ms: number): unknown => {
    const timer = setInterval(fn, ms)
    timer.unref()
    return timer
  }
  const stopInterval = (handle: unknown): void =>
    clearInterval(handle as ReturnType<typeof setInterval>)
  startMemoryWatch({
    footprintCounts: () => host()?.heldRootCounts(),
    sample: () => {
      appMetrics = app.getAppMetrics()
      spawnedReader.refresh()
      itself = whatTheAppItselfHolds(appMetrics)
      return itself.bytes
    },
    detail: () => {
      agentsApart = whatItsAgentsHoldApart(
        !spawnedReader.everRead()
          ? 'not-read-yet'
          : spawnedReader.failed()
            ? 'unreadable'
            : spawnedReader.snapshot(),
      )
      return `[${itself.said}] ${agentsApart}`
    },
    ...(process.platform === 'darwin'
      ? {
          confirm: async () => {
            const captured = appMetrics
            const companions = agentsApart
            if (
              captured.length === 0 ||
              new Set(captured.map(({ pid }) => pid)).size !== captured.length
            )
              return null
            const output = await new Promise<string>((resolve, reject) => {
              execFile(
                '/usr/bin/footprint',
                [
                  '--noCategories',
                  '--format',
                  'bytes',
                  ...captured.flatMap(({ pid }) => ['--pid', String(pid)]),
                ],
                // `footprint` only refines the memory line: past 5 s the line logs the resident size.
                { timeout: 5_000, encoding: 'utf8' },
                (error, stdout) => (error ? reject(error) : resolve(stdout)),
              )
            })
            const current = new Map(
              app.getAppMetrics().map(({ pid, creationTime }) => [pid, creationTime]),
            )
            if (
              current.size !== captured.length ||
              captured.some(({ pid, creationTime }) => current.get(pid) !== creationTime)
            )
              return null
            const total = whatTheAppItselfHolds(captured, output)
            return total === null
              ? null
              : { bytes: total.bytes, detail: `[${total.said}] ${companions}` }
          },
        }
      : {}),
    log: intoTheMemoryLog,
    setInterval: unrefdInterval,
    clearInterval: stopInterval,
  })
  const agentsFloor = agentsMemoryFloorFor(totalmem())
  setTimeout(() => {
    startMemoryWatch({
      floorBytes: agentsFloor,
      stepBytes: AGENTS_MEMORY_STEP_BYTES,
      rearmBelowBytes: agentsFloor - AGENTS_MEMORY_STEP_BYTES,
      headline: theAgentsHeadline,
      sample: () =>
        spawnedReader.everRead() && !spawnedReader.failed()
          ? totalBytes(spawnedReader.snapshot())
          : 0,
      detail: () =>
        theAgentsDetail(
          spawnedReader.snapshot(),
          (heads) => host()?.whoseAgentsAre(heads) ?? new Map<number, string>(),
          itself.bytes,
        ),
      log: intoTheMemoryLog,
      setInterval: unrefdInterval,
      clearInterval: stopInterval,
    })
  }, AGENTS_LINE_LAG_MS).unref()
}
