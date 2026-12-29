import { signInNotCheckedInTime, type AuthState } from '../auth-state'
import { assertNotCancelled, didNotAnswerInTime, withDeadline } from '../internal/bounded'
import { probeCodexAuth } from './auth-probe'
import type { CodexTransport } from './codex-transport'
import type { TransportFactory } from './codex-runtime'
import { beginCodexHomeBoot, waitAtMost } from './home-boot'
import {
  closeShortLivedServer,
  deadlineBudget,
  initializeShortLivedServer,
  leaveShortLivedServer,
  spawnShortLivedServer,
  type ShortLivedServer,
} from './short-lived-server'
import { transientSetupFailureOf } from '../runtime'
import { realOrResolved } from '../internal/real-path'
import { isRecord, readString } from '../wire-values'

export interface CodexLoginStart {
  loginId: string
  /** The provider's own authorize URL. Opened by the host, never fetched by us. */
  authUrl: string
}

export interface CodexLoginOutcome {
  success: boolean
  error?: string
  state: AuthState
}

/**
 * A total budget for a credential gesture's handshake and questions, so a silent but live
 * app-server is closed and its home's boot gate let go. It stays below the host's 35 s check
 * limit (AUTH_CHECK_TIMEOUT_MS) so it can fire first. A sign-in counts only requests up to
 * its URL.
 */
export const CREDENTIAL_HANDSHAKE_TIMEOUT_MS = 30_000

/**
 * Kept below the host's 3 s SIGN_IN_CANCEL_TIMEOUT_MS, so the teardown here starts even
 * when the app-server is silent.
 */
const LOGIN_CANCEL_ACK_TIMEOUT_MS = 2_000

/**
 * A sign-in in progress. It owns the app-server, which serves the OAuth redirect itself,
 * so closing it ends the sign-in.
 */
export class CodexLogin {
  private settled: ((outcome: CodexLoginOutcome) => void) | null = null
  private readonly outcome: Promise<CodexLoginOutcome>
  private loginId = ''
  private disposal: Promise<void> | null = null

  private constructor(private readonly transport: CodexTransport) {
    this.outcome = new Promise<CodexLoginOutcome>((resolve) => {
      this.settled = resolve
    })
    void this.pump()
  }

  /**
   * Once spawned, the app-server is closed if the start throws, and `signal` closes it while
   * the handshake is unanswered.
   */
  static async start(
    transports: TransportFactory,
    providerHome: string,
    cwd: string,
    signal?: AbortSignal,
  ): Promise<{ login: CodexLogin; start: CodexLoginStart }> {
    assertNotCancelled(signal, 'codex sign-in')
    const bootSettled = await beginCodexHomeBoot(providerHome, { signal })
    const server = spawnShortLivedServer(bootSettled, transports, providerHome, cwd, signal)
    const { transport, cancel } = server
    const login = new CodexLogin(transport)
    const bounded = deadlineBudget(CREDENTIAL_HANDSHAKE_TIMEOUT_MS)
    try {
      await initializeShortLivedServer(server, bounded)
      bootSettled()
      const result = await bounded(
        transport.request('account/login/start', { type: 'chatgpt' }),
        'account/login/start',
      )
      const loginId = readString(result, 'loginId')
      const authUrl = readString(result, 'authUrl')
      if (!loginId || !authUrl) {
        throw new Error(
          `Codex did not return a sign-in URL (got ${JSON.stringify(result)?.slice(0, 200)})`,
        )
      }
      // Checked after the awaits: a cancel during the handshake has already closed the transport,
      // so this login would be dead.
      if (cancel.cancelled) throw new Error('codex sign-in was cancelled')
      login.loginId = loginId
      return { login, start: { loginId, authUrl } }
    } catch (error) {
      await login.dispose()
      throw error
    } finally {
      bootSettled() // the backstop for a sign-in whose `initialize` never answered
      // Untie the signal: from here the caller's cancel() stops the login.
      cancel.release()
    }
  }

  completed(): Promise<CodexLoginOutcome> {
    return this.outcome
  }

  /**
   * Withdraw the sign-in, telling the provider first so it drops the loginId. That ask is
   * bounded, because a silent app-server would otherwise keep dispose() from running.
   */
  async cancel(): Promise<void> {
    // A second caller (a quit behind the user's Cancel) waits for the teardown already under way.
    if (this.disposal !== null) return this.disposal
    try {
      if (this.loginId)
        await withDeadline(
          this.transport.request('account/login/cancel', { loginId: this.loginId }),
          LOGIN_CANCEL_ACK_TIMEOUT_MS,
          'codex account/login/cancel',
        )
    } catch {
      // The provider is already gone, has forgotten the id, or has stopped answering — and in every
      // one of those cases the teardown below is what actually ends the sign-in.
    }
    this.finish({
      success: false,
      error: 'canceled',
      state: { state: 'unknown', reason: 'canceled' },
    })
    await this.dispose()
  }

  /** Read the notification stream until the login settles; a stream that ends is a login that failed. */
  private async pump(): Promise<void> {
    try {
      for await (const message of this.transport.incoming()) {
        if (message.kind !== 'notification') continue
        if (message.method !== 'account/login/completed') continue
        const success = isRecord(message.params) && message.params['success'] === true
        const error = readString(message.params, 'error')
        // Ask rather than assume: a `success` that did not leave a usable credential is a fact the
        // caller needs, and the probe is two local round trips on a transport already in hand.
        const state = await probeCodexAuth(this.transport)
        this.finish({ success, ...(error ? { error } : {}), state })
        await this.dispose()
        return
      }
    } catch {
      // falls through to the terminal below
    }
    this.finish({
      success: false,
      error: 'the Codex sign-in process ended before reporting a result',
      state: { state: 'unknown', reason: 'the sign-in process ended before reporting a result' },
    })
  }

  private finish(outcome: CodexLoginOutcome): void {
    const settle = this.settled
    this.settled = null
    settle?.(outcome)
  }

  /**
   * Single-flight: a second caller awaits the same teardown attempt instead of returning at
   * once on a flag.
   */
  private dispose(): Promise<void> {
    // `Promise.resolve` because close() may be synchronous, and a second caller needs a promise
    // to await.
    return (this.disposal ??= Promise.resolve(this.transport.close()).then(() => undefined))
  }
}

export function startCodexLogin(
  transports: TransportFactory,
  providerHome: string,
  cwd: string,
  signal?: AbortSignal,
): Promise<{ login: CodexLogin; start: CodexLoginStart }> {
  return CodexLogin.start(transports, providerHome, cwd, signal)
}

/** The check a home is answering now; `ended` once its Codex is gone. */
interface RunningCheck {
  readonly answer: Promise<AuthState>
  readonly ended: Promise<void>
}
const runningChecks = new Map<string, RunningCheck>()

/**
 * Ask a home about its credential with no session running, at the cost of spawning an
 * app-server. A running session asks on its own transport with probeCodexAuth.
 *
 * One check runs in a home at a time: answering can renew the sign-in, and a second Codex asking
 * meanwhile would send the provider the same old one again. Everyone who asks while one runs shares
 * the next, which starts after they asked and so sees a sign-in made just before.
 */
export async function probeCodexAuthInHome(
  transports: TransportFactory,
  providerHome: string,
  cwd: string,
  signal?: AbortSignal,
  /** How long Codex may take to answer; a server gives its own step's limit. */
  limitMs = CREDENTIAL_HANDSHAKE_TIMEOUT_MS,
): Promise<AuthState> {
  const home = realOrResolved(providerHome)
  const ask = (ended: () => void) =>
    askCodexInHome(transports, providerHome, cwd, signal, limitMs, ended)
  const ahead = runningChecks.get(home)
  if (ahead !== undefined) {
    const waited = await waitAtMost(ahead.ended, limitMs, signal)
    if (waited === 'abandoned') return ask(() => {})
    if (waited === 'gave-up')
      return { state: 'unknown', reason: signInNotCheckedInTime('Codex'), timedOut: true }
    const next = runningChecks.get(home)
    if (next !== undefined && next !== ahead) return next.answer
  }
  let release!: () => void
  const ended = new Promise<void>((resolve) => {
    release = resolve
  })
  const check: RunningCheck = {
    answer: ask(() => {
      if (runningChecks.get(home) === check) runningChecks.delete(home)
      release()
    }),
    ended,
  }
  runningChecks.set(home, check)
  return check.answer
}

async function askCodexInHome(
  transports: TransportFactory,
  providerHome: string,
  cwd: string,
  signal: AbortSignal | undefined,
  limitMs: number,
  /** Called once Codex is gone, which can be after the answer. */
  ended: () => void,
): Promise<AuthState> {
  let server: ShortLivedServer | undefined
  let answered = false
  try {
    assertNotCancelled(signal, 'codex sign-in check')
    // A check boots a real app-server in the home, so it takes the same boot gate as a launch.
    const bootSettled = await beginCodexHomeBoot(providerHome, { signal })
    server = spawnShortLivedServer(bootSettled, transports, providerHome, cwd, signal, true)
    const bounded = deadlineBudget(limitMs)
    await initializeShortLivedServer(server, bounded)
    bootSettled()
    const state = await bounded(probeCodexAuth(server.transport), 'auth status')
    if (server.cancel.cancelled) throw new Error('codex sign-in check was cancelled')
    answered = true
    return state
  } catch (error) {
    // A resource shortage is said in words, not as the errno and the binary's path. EMFILE is
    // this process's own limit; the others are the machine's.
    const shortage = transientSetupFailureOf(error)
    if (shortage !== null) {
      return {
        state: 'unknown',
        reason:
          shortage === 'EMFILE'
            ? 'BroCrew had too many files open to start Codex and ask about this profile’s sign-in.'
            : 'This machine ran short of open files, processes or memory, so Codex could not be started to ask about this profile’s sign-in.',
      }
    }
    // Codex was started and was too slow: said apart from a start that failed, because the next
    // ask often finds it answering.
    if (didNotAnswerInTime(error)) {
      return { state: 'unknown', reason: signInNotCheckedInTime('Codex'), timedOut: true }
    }
    return {
      state: 'unknown',
      reason: `could not start Codex to ask about this profile's sign-in: ${
        error instanceof Error ? error.message : String(error)
      }`,
    }
  } finally {
    const afterExit = (): void => {
      const exited = server?.transport.exited
      if (exited === undefined) ended()
      else void exited.then(ended, ended)
    }
    if (answered) await Promise.resolve(closeShortLivedServer(server)).finally(afterExit)
    else void leaveShortLivedServer(server).then(afterExit)
  }
}

export type CodexKeyOutcome =
  | { readonly ok: true; readonly authMethod: string | null }
  | { readonly ok: false; readonly reason: string }

/**
 * Log a home out of the key login an older build left in its auth.json, so the shared
 * sign-in can take its place.
 */
export async function changeCodexKeyInHome(
  transports: TransportFactory,
  providerHome: string,
  signal?: AbortSignal,
): Promise<CodexKeyOutcome> {
  let server: ShortLivedServer | undefined
  const what = 'log this profile out'
  try {
    assertNotCancelled(signal, 'codex api key')
    const bootSettled = await beginCodexHomeBoot(providerHome, { signal })
    server = spawnShortLivedServer(bootSettled, transports, providerHome, providerHome, signal)
    const { transport: spawned, cancel } = server
    const bounded = deadlineBudget(CREDENTIAL_HANDSHAKE_TIMEOUT_MS)
    await initializeShortLivedServer(server, bounded)
    bootSettled()
    try {
      await bounded(spawned.request('account/logout', undefined), 'account/logout')
    } catch {
      return { ok: false, reason: `Codex would not ${what}.` }
    }
    if (cancel.cancelled) return { ok: false, reason: `Codex was stopped before it could ${what}.` }
    let status: unknown
    try {
      status = await bounded(
        spawned.request('getAuthStatus', { includeToken: false, refreshToken: false }),
        'getAuthStatus',
      )
    } catch {
      return {
        ok: false,
        reason: `Codex did not say what this profile runs on after it tried to ${what}.`,
      }
    }
    const method = readString(status, 'authMethod')
    return { ok: true, authMethod: method === '' ? null : method }
  } catch {
    return { ok: false, reason: `Codex could not be started to ${what}.` }
  } finally {
    await closeShortLivedServer(server)
  }
}
