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
import {
  command,
  twoEmptyCensuses,
  requestQuit,
  finishQuit,
  finishQuitCleanly,
} from './processes.mjs'

/** The receipt says how the service ended: this gate asks it to stop; it never waits for the 600 s expiry. */
const SERVICE_STOPPED_BY = 'stopped on request, not by expiry'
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

const live = {
  ask,
  twoEmptyCensuses,
  now: () => performance.now(),
  wait: delay,
  log: console.log,
  platform: process.platform,
}

/**
 * Names every process the stop census sees and when, so a slow stop says which process was slow.
 * Windows only: there the census name is the executable's name; elsewhere it is the whole command
 * line. Best effort and only a log: it changes no bound and no receipt, and nothing it does (reading
 * a census, printing) can fail the proof or hide the proof's own error. "Last seen" is the end of
 * the last census that saw the process, so it is accurate to one census (seconds on Windows), not
 * to the exit itself.
 */
function stopLog(quitAt, deps) {
  const rows = new Map()
  const ends = []
  const quietly = (work) => {
    try {
      work()
    } catch {
      // A diagnostic must never decide the result.
    }
  }
  const on = deps.platform === 'win32'
  return {
    seen: (census) =>
      on &&
      quietly(() => {
        const at = Math.round(deps.now() - quitAt)
        ends.push(at)
        for (const { pid, name } of census)
          rows.set(pid, { first: at, ...rows.get(pid), name, last: at })
      }),
    print: () =>
      on &&
      quietly(() => {
        deps.log(`Service stop census ends, ms after the quit: ${ends.join(', ') || 'none'}`)
        for (const [pid, r] of rows)
          deps.log(`  pid ${pid} ${r.name}: first seen ${r.first} ms, last seen ${r.last} ms`)
      }),
  }
}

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
  const census = stopLog(quitAt, deps)
  try {
    return await serviceGone(options, quitAt, deps, census.seen, acknowledgedMs)
  } finally {
    census.print() // Also when the bound fails: that is when the log is needed.
  }
}
async function serviceGone(options, quitAt, deps, seen, acknowledgedMs) {
  for (;;) {
    demand(deps.now() - quitAt <= SERVICE_BOUNDS_MS.gone)
    // A sample reads the process list at some moment inside its run, so an empty sample proves the
    // processes were gone by the END of that sample, not by its start. The time that counts is the
    // end of the round's first sample; the second sample only confirms they stayed gone, so a slow
    // sampler (about 24 s a sample on hosted Windows) cannot fail the bound by itself. If no first
    // sample was reported, the end of the round is used: later, never earlier.
    let firstSampleEnd
    let samples = 0
    const observe = (census) => {
      if (samples++ === 0) firstSampleEnd = deps.now()
      seen(census)
    }
    const empty = await deps.twoEmptyCensuses(
      options.global,
      options.records,
      options.root,
      observe,
    )
    if (empty) {
      const goneMs = Math.round((firstSampleEnd ?? deps.now()) - quitAt)
      demand(goneMs <= SERVICE_BOUNDS_MS.gone)
      return {
        heldWhileRunning: true,
        noLeaseAfterQuit: true,
        stoppedBy: SERVICE_STOPPED_BY,
        acknowledgedMs,
        goneMs,
        acknowledgeBoundMs: SERVICE_BOUNDS_MS.acknowledge,
        goneBoundMs: SERVICE_BOUNDS_MS.gone,
      }
    }
    await deps.wait(500)
  }
}
/**
 * The one way both journeys end an app run: the app must hold the service's lease until now; the
 * service is asked to stop (and must be gone in time) before the gate waits for the app process,
 * so that proof never depends on that wait (card 955); then the app must exit cleanly by itself.
 */
export async function quitAppAndProveServiceStops(options, run) {
  await serviceHeldByApp(options)
  const quitAt = performance.now()
  await requestQuit(run)
  const proof = await serviceStopsAfterQuit(options, quitAt)
  await finishQuitCleanly(run)
  return proof
}
/**
 * After a failed journey, let cleanup proceed. The app is asked to quit first, because while it
 * holds its lease the service refuses a stop; then the service is asked to stop, retrying for the
 * same bound as the proof until it accepts (or reports it is not running); then the app is waited
 * for with the one existing close wait (the quit request is not repeated). Each part is tried on its
 * own, so one failing cannot skip the others. Never a proof. It
 * never throws: the journey's own error stays the one reported, and a cleanup problem is printed
 * as secondary.
 *
 * The 10 s limits when a stop request may START, not how long one lasts: an ask is a child process
 * that is waited for up to 30 s and then signalled (processes.mjs), and the app wait likewise ends
 * in a signal on that one handle. No overall maximum is claimed here.
 */
export async function closeAfterFailure(
  options,
  run,
  steps = { ask, requestQuit, finishQuit, now: () => performance.now(), wait: delay },
) {
  const secondary = (what, why) => console.error(`Secondary cleanup error: ${what}:`, why)
  try {
    await steps.requestQuit(run)
  } catch (error) {
    secondary('asking the app to quit', error?.message ?? String(error))
  }
  const started = steps.now()
  let accepted = false
  let last = 'no answer'
  while (!accepted && steps.now() - started <= SERVICE_BOUNDS_MS.acknowledge) {
    try {
      const reply = await steps.ask(options)
      if (reply?.running === false) accepted = true
      else if (reply?.running === true && reply.stopping === true) accepted = true
      else last = JSON.stringify(reply)
    } catch (error) {
      last = error?.message ?? String(error)
    }
    if (!accepted) await steps.wait(500)
  }
  if (!accepted) secondary('the plugin service did not accept a stop', last)
  try {
    await steps.finishQuit(run)
  } catch (error) {
    secondary('closing the app', error?.message ?? String(error))
  }
}
