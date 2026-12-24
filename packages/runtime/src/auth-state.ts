/**
 * Whether a credential can run a turn now, as a value to switch on. Never put a token in any
 * field.
 */
import type { ProviderProgramStanding } from './provider-program'

/** A server's provider program: the version it says, and how that stands against the versions tested. */
interface ServerProgram {
  readonly version: string
  readonly standing: ProviderProgramStanding
}

/** Why there is no login to run on: none here, or one that has expired. */
export type LoginAbsence = 'no-login' | 'expired'

/** Every unusable state carries a reason a person can read. */
export type AuthState =
  | {
      readonly state: 'usable'
      /** The signed-in email, when the provider gives one; never a credential. */
      readonly account?: string
      /** Which credential the connection used, if any. */
      readonly login: 'account' | 'api-key' | 'none'
      /**
       * The account's plan as a person reads it, e.g. Claude's `max`; Codex variant codes get their
       * plan's plain name.
       */
      readonly plan?: string
      /**
       * When the provider will ask for a sign-in again, epoch ms; null when unknown or for a key.
       * For Claude, the refresh token's end.
       */
      readonly expiresAt: number | null
      /**
       * On a saved key, whether the provider's own login is here too; false when none was found,
       * absent when unknown.
       */
      readonly loginBehindTheKey?: boolean
      /**
       * The check reached something other than the program's own login, so it cannot clear an
       * earlier refusal.
       */
      readonly notTheProgramLogin?: true
      /** One short line the provider adds about this sign-in, shown under its standing. */
      readonly hint?: string
      /** On a server's connection, the program it runs there, when it said its version. */
      readonly serverProgram?: ServerProgram
    }
  | {
      readonly state: 'absent'
      /** Why there is nothing to use, in a sentence a person could act on. */
      readonly reason: string
      /** Which absence it is, for a surface that words it itself. Absent when the provider does not say. */
      readonly why?: LoginAbsence
      /** On a server's connection, which of its two absences this is. */
      readonly server?: 'not-signed-in' | 'needs-admin'
      /** What to copy and run to end it, where there is one. */
      readonly command?: string
      /** On a server's connection, the program it runs there, when it said its version. */
      readonly serverProgram?: ServerProgram
    }
  | {
      readonly state: 'stale'
      /** Why the credential that IS here can no longer be used. */
      readonly reason: string
    }
  | {
      readonly state: 'unknown'
      /**
       * The check itself failed, so this says nothing about the credential; it does not block a
       * launch.
       */
      readonly reason: string
      readonly timedOut?: true
      /** The program itself says that only a new sign-in helps. */
      readonly asksToSignIn?: true
      /**
       * On a connection to a server: it could not be reached or set up, or the link to a server that
       * answered before has dropped.
       */
      readonly server?: 'cannot-connect' | 'disconnected'
      /** The link itself failed, so `reason` is ssh's own line: for Details, not for the page. */
      readonly linkFailed?: true
      /** What the server printed about it: for Details as well. */
      readonly printed?: string
      /** What to try next where the app knows it, beside the reason. */
      readonly hint?: string
      /** What to copy and run to see why, where there is one. */
      readonly command?: string
    }

/** Added to a check that got no answer, so it is not read as signed out. */
export const A_CHECK_NOT_ANSWERED_SAYS = 'That says nothing about the sign-in itself.'

/**
 * A timed-out sign-in check in words; `tooSlow` names who did not answer, or null for the check as
 * a whole.
 */
export function signInNotCheckedInTime(tooSlow: string | null): string {
  const who = tooSlow === null ? 'The check did not finish' : `${tooSlow} did not answer`
  return `${who} in time, so this sign-in was not checked. ${A_CHECK_NOT_ANSWERED_SAYS} Check again in a moment.`
}

/**
 * Refusing here makes a dead credential fail before a message is spent; `unknown` is not a fact
 * about it.
 */
export function blocksLaunch(state: AuthState): boolean {
  return state.state === 'stale' || state.state === 'absent'
}

export function authStateReason(state: AuthState): string {
  return state.state === 'usable' ? '' : state.reason
}
