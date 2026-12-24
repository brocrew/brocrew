import { cancelWith, withDeadline, type LaunchCancel } from '../internal/bounded'
import type { CodexTransport, TransportFactory } from './codex-transport'
import { initializeParams } from './runtime-parts/request-params'

/**
 * The steps every short-lived Codex app-server shares — the sign-in start, the sign-in check, the
 * key change and the model list: spawn once the home's boot gate lets it in, tie the child to the
 * caller's signal, initialize under a deadline, and let it go.
 *
 * ⚠️ The steps are synchronous and the awaits stay in the callers, so the turns between them are the
 * callers' own: `initialize` is sent in the turn the child is spawned, and the first request after
 * it in the turn its answer arrives. An abort queued in between lands after the request it follows.
 */

/** Codex answers a question about the account, or gives it up, within this time. */
const FINISHES_WITHIN_MS = 15_000

/** A spawned app-server, the tie from the caller's signal to it, and the home's boot gate. */
export interface ShortLivedServer {
  readonly transport: CodexTransport
  readonly cancel: LaunchCancel
  /** Lets the home's boot gate go. Idempotent. */
  readonly bootSettled: () => void
}

/** Bounds one request by what is left of a deadline shared by the whole call. */
export type Budget = <T>(p: Promise<T>, what: string) => Promise<T>

/**
 * A deadline for every request of one call, starting now.
 *
 * The budget belongs to the question, not to each request: a per-request bound lets a server that
 * is slow twice spend it twice.
 */
export function deadlineBudget(ms: number): Budget {
  const deadline = Date.now() + ms
  return <T>(p: Promise<T>, what: string): Promise<T> =>
    withDeadline(p, Math.max(1, deadline - Date.now()), `codex ${what}`)
}

/**
 * Spawn an app-server in `providerHome`, whose boot gate `bootSettled` lets go, and tie it to
 * `signal`.
 *
 * A spawn that throws lets the gate go before the error reaches the caller. The tie is made on the
 * line after the spawn, because the child exists from there; `cancelWith` tears down on a signal
 * that had already aborted, which is what makes it safe to wire after an await.
 *
 * One that `mayFinish` is not cut off by the signal: see {@link leaveShortLivedServer}.
 */
export function spawnShortLivedServer(
  bootSettled: () => void,
  transports: TransportFactory,
  providerHome: string,
  cwd: string,
  signal: AbortSignal | undefined,
  mayFinish = false,
): ShortLivedServer {
  let transport: CodexTransport
  try {
    transport = transports({ cwd, providerHome, ...(mayFinish && { mayOutliveTheApp: true }) })
  } catch (error) {
    bootSettled()
    throw error
  }
  const cancel = cancelWith(signal, () =>
    transport.close(mayFinish ? FINISHES_WITHIN_MS : undefined),
  )
  return { transport, cancel, bootSettled }
}

/**
 * Ask the app-server to initialize within `bounded`. The caller lets the boot gate go once it
 * answers, in the same turn as its next request.
 */
export function initializeShortLivedServer(
  server: ShortLivedServer,
  bounded: Budget,
): Promise<unknown> {
  return bounded(server.transport.request('initialize', initializeParams()), 'initialize')
}

/**
 * Let the gate go, untie the signal, and close the app-server — in that order, on every path.
 *
 * The close is returned for the caller to await, so a close that fails is the caller's answer. The
 * deadline only releases the waiter; closing reaps the app-server.
 */
export function closeShortLivedServer(server: ShortLivedServer | undefined): void | Promise<void> {
  server?.bootSettled()
  server?.cancel.release()
  return server?.transport.close()
}

/**
 * Lets an app-server whose answer nobody waits for any more end by itself. It may be renewing the
 * sign-in: ended in the middle of that, the old one is used up and the new one is never saved.
 * Resolves once it is gone.
 */
export function leaveShortLivedServer(server: ShortLivedServer | undefined): Promise<void> {
  server?.bootSettled()
  server?.cancel.release()
  return Promise.resolve(server?.transport.close(FINISHES_WITHIN_MS)).catch(() => {
    // The caller already has its answer; what is left of the program is not its concern.
  })
}
