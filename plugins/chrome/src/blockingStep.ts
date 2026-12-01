import { performance } from 'node:perf_hooks'

type Sink = (step: string, ms: number, outermost: boolean) => void
let sink: Sink | undefined
let depth = 0
/** Where long synchronous steps are reported; the call journal sets it. */
export function reportBlockingSteps(to: Sink | undefined): void {
  sink = to
}
/**
 * Runs a synchronous step that stops the whole server while it runs, and reports how long.
 * Steps nest (a registry transaction may read a volume identity); `outermost` marks the one
 * whose time is the server's stop, so nested time is not counted twice.
 */
export function blocking<T>(step: string, fn: () => T): T {
  const started = performance.now()
  depth++
  try {
    return fn()
  } finally {
    depth--
    sink?.(step, performance.now() - started, depth === 0)
  }
}
