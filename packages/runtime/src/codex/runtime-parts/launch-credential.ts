import { logInWithCodexKey } from './session-start'
import { AuthUnavailableError } from '../../internal/auth'
import {
  type CodexCopyIdentity,
  type CodexLogin,
  CodexRefusedItsSignInError,
  isANewCodexLogin,
  isTheSameCodexCopy,
} from '../auth'
import type { CodexFolderSignIn } from '../start'
import { nativeAccountTag } from '../account-identity'
import { authStateReason, blocksLaunch } from '../../auth-state'
import { probeCodexAuth } from '../auth-probe'
import type { CodexTransport } from '../codex-transport'

/** Whose sign-in a Codex session launched on, and whether that sign-in is still the folder's. */
export class CodexLaunchCredential {
  private onAKey = false
  private launchLogin: CodexLogin | null | undefined = undefined
  private launchCopy: CodexCopyIdentity | null = null
  private superseded = false

  constructor(
    private readonly transport: CodexTransport,
    private readonly providerHome: string,
    private readonly apiKey?: string,
    private readonly signIn?: CodexFolderSignIn,
  ) {}

  get launchedOnAKey(): boolean {
    return this.onAKey
  }

  signInTag(): string | null {
    const account = this.launchLogin?.account
    return account == null || account === 'api-key' ? null : nativeAccountTag(account)
  }

  // Another account or a new sign-in of the same one, never a renewal; a detected change is latched.
  async checkSignIn(): Promise<boolean> {
    return this.aNewLoginIsThere()
  }

  aNewLoginIsThere(): boolean {
    if (this.superseded) return true
    if (this.launchLogin === null || this.launchLogin === undefined) return false
    const current = this.signIn?.login(this.providerHome) ?? null
    if (current === null || !isANewCodexLogin(this.launchLogin, current)) return false
    this.superseded = true
    return true
  }

  /** Both sign-ins name their account, and it is one; a key or a file that cannot be read names none. */
  signInIsTheSameAccount(): boolean {
    const account = this.launchLogin?.account
    if (account == null || account === 'api-key') return false
    return this.signIn?.login(this.providerHome)?.account === account
  }

  get signInSuperseded(): boolean {
    return this.superseded
  }

  signInCopyAtLaunch(): CodexCopyIdentity | null {
    return this.launchCopy
  }

  noteLaunchLogin(login: CodexLogin | null, copy: CodexCopyIdentity | null = null): void {
    this.launchLogin = login
    this.launchCopy = copy
  }

  async assertCredentialUsable(): Promise<void> {
    if (this.apiKey !== undefined) {
      await logInWithCodexKey(this.transport, this.apiKey, this.signIn)
      this.onAKey = true
      return
    }
    if (this.launchLogin === undefined)
      this.noteLaunchLogin(this.signIn?.login(this.providerHome) ?? null)
    const state = await probeCodexAuth(this.transport)
    // A start with no selected key runs on the folder's sign-in: a leftover key login is none.
    if (this.signIn?.answersOnAKey?.(state) === true)
      throw new AuthUnavailableError('codex', 'This profile has no Codex sign-in yet.')
    if (!blocksLaunch(state)) return
    if (state.state === 'stale') {
      const now = this.signIn?.copyIdentity(this.providerHome) ?? null
      throw new CodexRefusedItsSignInError(
        authStateReason(state),
        isTheSameCodexCopy(this.launchCopy, now) ? now : null,
      )
    }
    throw new AuthUnavailableError('codex', authStateReason(state))
  }
}
