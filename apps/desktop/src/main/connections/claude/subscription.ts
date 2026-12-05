import { spawn, spawnSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import {
  AuthUnavailableError,
  didNotAnswerInTime,
  signInNotCheckedInTime,
  type AuthState,
} from '@brobot2/runtime'
import {
  claudeCommandIn,
  claudeCredentialsFilePath,
  claudeKeychainTokenProviderAsync,
  claudeKeychainTokenProviderForALaunch,
  claudeLoginNeedsRenewal,
  claudeLoginNotRenewed,
  claudeLoginState,
  defaultKeychainReaderForALaunch,
  KeychainNotRead,
  whyNoClaudeLogin,
  type ClaudeLoginRenewal,
  type ClaudeStart,
} from '@brobot2/runtime/claude'
import type { LoginRenewalOperations, LoginRenewalOutcome } from '@brobot2/runtime/provider-module'
import type { ConnectionKind } from '../kind'

type MetadataChild = {
  once(event: 'error', listener: (error: Error) => void): unknown
  once(event: 'close', listener: (code: number | null) => void): unknown
  kill(signal: NodeJS.Signals): boolean
}
type MetadataSpawn = (
  file: string,
  args: readonly string[],
  options: { stdio: 'ignore'; windowsHide: true },
) => MetadataChild

const PRESENCE_TIMEOUT_MS = 1_500
const SECURITY = '/usr/bin/security'
const PRESENCE_ARGS = ['find-generic-password', '-s', 'Claude Code-credentials']
/** What `security` exits with when the item is not there. */
const NO_SUCH_ITEM = 44

const A_MOMENT_MS = 2_000

/** The same answer for a moment: one read of a screen asks the question several times. */
export function askedOnceAMoment(ask: () => boolean, now: () => number = Date.now): () => boolean {
  let held: { readonly answer: boolean; readonly until: number } | undefined
  return () => {
    const at = now()
    if (held === undefined || at >= held.until) held = { answer: ask(), until: at + A_MOMENT_MS }
    return held.answer
  }
}

/** Whether a Claude Code login is here, answered at once. Only a definite absence says no. */
export function machineLoginHeld(
  platform: NodeJS.Platform = process.platform,
  spawnFor: typeof spawnSync = spawnSync,
): boolean {
  if (platform !== 'darwin') return existsSync(claudeCredentialsFilePath())
  const asked = spawnFor(SECURITY, PRESENCE_ARGS, {
    stdio: 'ignore',
    windowsHide: true,
    timeout: PRESENCE_TIMEOUT_MS,
    killSignal: 'SIGKILL',
  })
  return asked.status !== NO_SUCH_ITEM
}

/** Item presence only: no password flag, no output retained, and no promise about login validity. */
export function machineLoginPresence(
  signal?: AbortSignal,
  spawnFor: MetadataSpawn = spawn,
): Promise<boolean | undefined> {
  if (signal?.aborted) return Promise.resolve(undefined)
  return new Promise((resolve) => {
    let child: MetadataChild
    try {
      child = spawnFor(SECURITY, PRESENCE_ARGS, { stdio: 'ignore', windowsHide: true })
    } catch {
      resolve(undefined)
      return
    }
    let stopped = false
    let failed = false
    let closed = false
    const stop = (): void => {
      if (stopped || closed) return
      stopped = true
      try {
        child.kill('SIGKILL')
      } catch {
        failed = true
      }
    }
    const timer = setTimeout(stop, PRESENCE_TIMEOUT_MS)
    child.once('error', () => {
      failed = true
    })
    child.once('close', (code) => {
      // Release ownership on close so the child never outlives its check.
      closed = true
      clearTimeout(timer)
      signal?.removeEventListener('abort', stop)
      resolve(
        stopped || failed
          ? undefined
          : code === 0
            ? true
            : code === NO_SUCH_ITEM
              ? false
              : undefined,
      )
    })
    signal?.addEventListener('abort', stop, { once: true })
    if (signal?.aborted) stop()
  })
}

export interface ClaudeLoginSeams {
  /** The person's own Claude Code, which a sentence tells them to run. */
  readonly programFound?: () => string | null
  /** The login a launch runs on. */
  readonly login?: () => Promise<string | null>
  readonly renewLogin?: (reason?: 'rejected') => Promise<LoginRenewalOutcome>
}

export interface ClaudeSignInSeams extends ClaudeLoginSeams {
  readonly platform?: NodeJS.Platform
  readonly probeLogin?: (signal?: AbortSignal) => Promise<AuthState>
}

export function claudeCommandFor(seams: {
  readonly programFound?: () => string | null
}): () => string {
  return () => claudeCommandIn(seams.programFound?.() ?? null, process.platform)
}

export function whyNoLoginFor(seams: {
  readonly programFound?: () => string | null
}): () => string {
  return () => whyNoClaudeLogin({ command: claudeCommandFor(seams) })
}

/** One launch's read of the login: asked at most once, and only when something needs it. */
export function loginOnce(seams: ClaudeLoginSeams): () => Promise<string | null> {
  const read = seams.login ?? claudeKeychainTokenProviderForALaunch()
  let login: Promise<string | null> | undefined
  return () => (login ??= read())
}

export async function prepareOnTheLogin(
  prepare: () => string | Promise<string>,
  renew: () => Promise<ClaudeLoginRenewal>,

  /** Claude Code as the person runs it in their shell (`claudeCommandIn`), asked only to say it. */
  command: () => string = () => 'claude',
): Promise<{ readonly home: string; readonly loginRenewed: boolean }> {
  const renewal = await renew()
  try {
    return { home: await prepare(), loginRenewed: renewal === 'renewed' }
  } catch (error) {
    if (
      error instanceof AuthUnavailableError &&
      (renewal === 'not-renewed' || renewal === 'not-installed')
    ) {
      throw new AuthUnavailableError(
        'claude',
        claudeLoginNotRenewed(renewal, process.platform, command()),
      )
    }
    throw error
  }
}

export function loginRenewal(seams: ClaudeLoginSeams): LoginRenewalOperations | undefined {
  const renewLogin = seams.renewLogin
  if (renewLogin === undefined) return undefined
  return {
    launchLabel: 'Claude sign-in renewal',
    renew: renewLogin,
    renewRejected: () => renewLogin('rejected'),
    rejectedTurnContinuation: 'Continue answering the last message.',
    prepare: (prepare, renew) => prepareOnTheLogin(prepare, renew, claudeCommandFor(seams)),
  }
}

/**
 * What the Mac login says now. A Keychain that did not answer, or could not be read, is not a
 * signed-out one.
 */
export async function checkClaudeLogin(seams: ClaudeSignInSeams): Promise<AuthState> {
  try {
    let login = await defaultKeychainReaderForALaunch('rejects')
    // An expired access token is renewed here as a launch renews it, so a login Claude Code
    // can renew reads as ready and only one it could not renew asks for a sign-in.
    if (seams.renewLogin !== undefined && claudeLoginNeedsRenewal(login, Date.now())) {
      const renewal = await seams.renewLogin()
      if (renewal === 'not-renewed' || renewal === 'not-installed') {
        const platform = seams.platform ?? process.platform
        const reason = claudeLoginNotRenewed(renewal, platform, claudeCommandFor(seams)())
        return { state: 'absent', reason, why: 'expired' }
      }
      login = await defaultKeychainReaderForALaunch('rejects')
    }
    return claudeLoginState(
      () => login,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      claudeCommandFor(seams),
    )
  } catch (error) {
    return claudeLoginUnread(error)
  }
}

/** What a check says when the Keychain gave no answer; any other failure is thrown on. */
export function claudeLoginUnread(error: unknown): AuthState {
  if (didNotAnswerInTime(error)) {
    const reason = signInNotCheckedInTime('The macOS Keychain')
    return { state: 'unknown', reason, timedOut: true }
  }
  if (error instanceof KeychainNotRead) {
    console.warn(error.message)
    return { state: 'unknown', reason: "Couldn't check the sign-in." }
  }
  throw error
}

/** The one-token question a person asks for, which only the sign-in answers. */
export async function probeClaudeLogin(
  seams: ClaudeSignInSeams,
  signal?: AbortSignal,
): Promise<AuthState> {
  return (
    seams.probeLogin?.(signal) ?? {
      state: 'unknown',
      reason: 'This app build cannot probe the Claude Code sign-in.',
    }
  )
}

export function claudeSubscription(seams: ClaudeSignInSeams): ConnectionKind<ClaudeStart> {
  return {
    id: 'claude-subscription',
    provider: 'claude',
    label: 'Subscription',
    fields: [],
    async prepare() {
      // A model list reads through here too, so an expired login is renewed first, as a
      // conversation start renews it; one already renewed reads as not needing it.
      await seams.renewLogin?.()
      return {
        apiKeyProvider: () => null,
        launchTokenProvider: loginOnce(seams),
        authTokenProviderAsync: claudeKeychainTokenProviderAsync(),
        whyNoLogin: whyNoLoginFor(seams),
      }
    },
    check: () => checkClaudeLogin(seams),
  }
}
