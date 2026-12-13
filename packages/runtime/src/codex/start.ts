import type { AuthState } from '../auth-state'
import type { AuthHealth } from '../internal/auth'
import type { CodexCopyIdentity } from './auth'

/** What a running Codex program asks about the sign-in in its folder. */
export interface CodexFolderSignIn {
  /** Directly before each turn: take the newest copy of a shared sign-in. */
  beforeTurn(providerHome: string): void
  /** Which account the folder's sign-in is, to tag a conversation and to notice a change. */
  account(providerHome: string): Promise<string | null>
  accountNow(providerHome: string): string | null
  copyIdentity(providerHome: string): CodexCopyIdentity | null
  /** Whether the program's own answer says it runs on a key. A launch on a key needs it. */
  answersOnAKey?(state: AuthState): boolean
}

/** What a Codex program is started with: a connection fills it, the runtime reads it. */
export interface CodexStart {
  /** The key a launch runs on; absent: it runs on the sign-in in its folder. */
  readonly apiKey?: string
  /** Refuses a launch whose folder has no usable sign-in; not asked on a key. */
  readonly authHealth?: (providerHome: string) => AuthHealth
  /** Absent: the program asks nothing about a sign-in and tags no account. */
  readonly signIn?: CodexFolderSignIn
}

/**
 * What a connection on the app's machine prepares for one launch: its key, or none. The agent
 * host adds this machine's sign-in readers.
 */
export type CodexLaunch = Pick<CodexStart, 'apiKey'>

/** The sign-in a launch starts on. A launch on a key reads none. */
export function signInAtLaunch(
  signIn: CodexFolderSignIn | undefined,
  apiKey: string | undefined,
  providerHome: string,
): { launchAccount: string | null; launchCopy: CodexCopyIdentity | null } {
  const read = apiKey === undefined ? signIn : undefined
  return {
    launchAccount: read?.accountNow(providerHome) ?? null,
    launchCopy: read?.copyIdentity(providerHome) ?? null,
  }
}
