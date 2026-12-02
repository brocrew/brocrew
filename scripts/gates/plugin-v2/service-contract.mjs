// The plugin service outlives the app on purpose: after the last app quits it stays up for an idle
// grace (600 s, supervisor/entry.ts) so the next launch can rejoin it. This is the Review's proof of
// that contract (W15.160.16, Remy's contract at 6f7ac9ba):
//   1. while the app runs it holds a lease, so `stop-if-idle` answers { stopping: false };
//   2. right after the app quits no lease remains, so `stop-if-idle` answers { stopping: true };
//   3. the service and the plugin servers it owns are then gone within a stated bound.
// The original cleanup check (two empty process samples) still runs afterwards, unchanged.
import { performance } from 'node:perf_hooks'
import { setTimeout as delay } from 'node:timers/promises'
import { demand } from './contract.mjs'
import { command, twoEmptyCensuses } from './processes.mjs'

const SERVICE_BOUNDS_MS = Object.freeze({ acknowledge: 10000, gone: 60000 })

async function ask(options) {
  const out = await command(
    process.execPath,
    [options.stopper, options.global, options.workspace],
    options.root,
    options.records,
    { ms: 30000 },
  )
  return JSON.parse(out.trim().split('\n').at(-1))
}
/** Only a boolean answer is an answer; anything else (an error, a missing field) proves nothing. */
const answered = (reply) =>
  reply?.running === true && typeof reply.stopping === 'boolean' ? reply.stopping : undefined

const live = { ask, twoEmptyCensuses, now: () => performance.now(), wait: delay }

/** While the app runs: it holds a lease, so a stop request must be refused. */
export async function serviceHeldByApp(options, deps = live) {
  demand(answered(await deps.ask(options)) === false)
}
/** After the app has quit: no lease remains; the bounded stop must start and the service must go. */
export async function serviceStopsAfterQuit(options, quitAt, deps = live) {
  // The app releases its lease while it shuts down: the request is refused until it has.
  let stopping = answered(await deps.ask(options))
  while (stopping === false) {
    demand(deps.now() - quitAt <= SERVICE_BOUNDS_MS.acknowledge)
    await deps.wait(500)
    stopping = answered(await deps.ask(options))
  }
  const acknowledgedMs = Math.round(deps.now() - quitAt)
  demand(stopping === true && acknowledgedMs <= SERVICE_BOUNDS_MS.acknowledge)
  for (;;) {
    demand(deps.now() - quitAt <= SERVICE_BOUNDS_MS.gone)
    const empty = await deps.twoEmptyCensuses(options.global, options.records, options.root)
    // The bound applies when the second empty census has finished, not when it began.
    const goneMs = Math.round(deps.now() - quitAt)
    if (empty) {
      demand(goneMs <= SERVICE_BOUNDS_MS.gone)
      return {
        heldWhileRunning: true,
        noLeaseAfterQuit: true,
        acknowledgedMs,
        goneMs,
        acknowledgeBoundMs: SERVICE_BOUNDS_MS.acknowledge,
        goneBoundMs: SERVICE_BOUNDS_MS.gone,
      }
    }
    await deps.wait(500)
  }
}
/** Best effort after a failed journey, so the scratch folder can be cleaned. Never a proof. */
export async function stopServiceQuietly(options) {
  try {
    await ask(options)
  } catch {
    // The failure that brought us here is already recorded.
  }
}
