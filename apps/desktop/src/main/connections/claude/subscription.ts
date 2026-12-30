import { spawnSync } from 'node:child_process'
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
  claudeKeychainTokenProviderForALaunch,
  claudeLoginNeedsRenewal,
  claudeLoginNotRenewed,
  claudeLoginState,
  defaultKeychainReaderForALaunch,
  KeychainNotRead,
  whyNoClaudeLogin,
  type ClaudeLaunch,
  type ClaudeLoginRenewal,
} from '@brobot2/runtime/claude'
import type { SessionAccount } from '@brobot2/runtime'
import type { LoginRenewalOperations, LoginRenewalOutcome } from '@brobot2/runtime/provider-module'
import type { ConnectionKind } from '../kind'

const PRESENCE_TIMEOUT_MS = 1_500
const SECURITY = 'security'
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
  /** Fingerprints of the account signed in here now, asked of the program itself. */
  readonly whoseLogin?: (signal: AbortSignal) => Promise<SessionAccount | null>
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
    // can renew reads as ready. One it could not renew just now may renew later: not checked.
    if (seams.renewLogin !== undefined && claudeLoginNeedsRenewal(login, Date.now())) {
      const renewal = await seams.renewLogin()
      if (renewal === 'not-renewed' || renewal === 'not-installed') {
        const platform = seams.platform ?? process.platform
        const reason = claudeLoginNotRenewed(renewal, platform, claudeCommandFor(seams)())
        return renewal === 'not-renewed'
          ? { state: 'unknown', reason }
          : { state: 'absent', reason, why: 'expired' }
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
function claudeLoginUnread(error: unknown): AuthState {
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

export function claudeSubscription(seams: ClaudeSignInSeams): ConnectionKind<ClaudeLaunch> {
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
        whyNoLogin: whyNoLoginFor(seams),
      }
    },
  }
}
