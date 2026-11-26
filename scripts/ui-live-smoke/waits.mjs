/**
 * Small waits a UI live smoke run is built from: a pause, a free port, a probe and a polled
 * condition.
 */

import { createServer } from 'node:net'

/**
 * Use an ephemeral port allocated by the OS, never shared port 9222 or the person's protected port
 * 9444.
 */
function freePort() {
  return new Promise((resolve, reject) => {
    const server = createServer()
    server.once('error', reject)
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address()
      server.close(() => resolve(port))
    })
  })
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

/**
 * ⛔ **`fetch` with a deadline** — the same rule as {@link CDP_SEND_BUDGET_MS} over the other transport.
 * `waitFor` awaits its predicate and only then checks the clock, so a request that never returns ends
 * the run at 0% CPU with no failing step (a SIGTERMed dev Electron held its debug port about four and
 * a half minutes while answering nothing, and `fetch` and `curl` both hung). Every caller treats a
 * throw as "not answering", not as proof the process is gone; the assertions after them say that.
 */
function probe(url, timeoutMs = 4_000) {
  return fetch(url, { signal: AbortSignal.timeout(timeoutMs) })
}

async function waitFor(what, predicate, timeoutMs = 30_000, pollMs = 200) {
  const deadline = Date.now() + timeoutMs
  for (;;) {
    const value = await predicate()
    if (value) return value
    if (Date.now() > deadline) throw new Error(`timed out waiting for ${what}`)
    await sleep(pollMs)
  }
}

export { waitFor, sleep, freePort, probe }
