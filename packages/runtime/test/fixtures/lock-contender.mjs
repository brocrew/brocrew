/**
 * A second process for the provisioning lock. `hold-ms <home> <readyPath> <holdMs>`: acquire,
 * announce on `readyPath`, hold for exactly `holdMs` and let go, reporting one JSON line on stdout.
 * The hold is `Atomics.wait`, so the release never depends on this process's event loop.
 *
 * A fixture, not a test: it is not named `*.test.ts`, so vitest never collects it.
 * `provider-home-race.test.ts` spawns it. It is `.mjs` importing the `.ts` source directly: Node
 * strips types on load, so the child runs the very file under test.
 */
import { renameSync, writeFileSync } from 'node:fs'
import { withProviderHomeLock } from '../../src/internal/provider-home.ts'

/** Sleep without a timer, so the hold below is a real hold rather than an event-loop turn. */
const sleepSync = (ms) => {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms)
}

const say = (fact) => process.stdout.write(`${JSON.stringify(fact)}\n`)

const [, , mode, ...rest] = process.argv

if (mode === 'hold-ms') {
  const [home, readyPath, holdMs] = rest
  let entered = false
  const t0 = Date.now()
  try {
    await withProviderHomeLock(
      home,
      () => {
        entered = true
        // Atomic, so a parent watching with `existsSync` cannot see the name before the bytes.
        writeFileSync(`${readyPath}.partial`, `${process.pid}\n`)
        renameSync(`${readyPath}.partial`, readyPath)
        sleepSync(Number(holdMs))
      },
      // ⚠️ Generous, because this process is the one that is *supposed* to win: a timeout here would
      // report itself as "the parent waited a short time", which is the wrong answer told convincingly.
      { timeoutMs: 30_000, pollMs: 5 },
    )
    say({ entered, released: true, pid: process.pid, heldMs: Date.now() - t0, error: null })
  } catch (error) {
    say({
      entered,
      released: false,
      pid: process.pid,
      heldMs: Date.now() - t0,
      error: String(error?.message ?? error),
    })
  }
} else {
  say({ error: `unknown mode ${String(mode)}` })
  process.exit(2)
}
