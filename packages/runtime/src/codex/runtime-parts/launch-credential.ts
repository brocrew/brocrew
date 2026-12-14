import { logInWithCodexKey } from './session-start'
import { AuthUnavailableError } from '../../internal/auth'
import { type CodexCopyIdentity, CodexRefusedItsSignInError, isTheSameCodexCopy } from '../auth'
import type { CodexFolderSignIn } from '../start'
import { nativeAccountTag } from '../account-identity'
import { authStateReason, blocksLaunch } from '../../auth-state'
import { probeCodexAuth } from '../auth-probe'
import type { CodexTransport } from '../codex-transport'

/** Whose sign-in a Codex session launched on, and whether that sign-in is still the folder's. */
export class CodexLaunchCredential {
  private onAKey = false
  private launchAccount: string | null | undefined = undefined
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
    const account = this.launchAccount
    return account == null || account === 'api-key' ? null : nativeAccountTag(account)
  }

  // Compare account identities, not rotating sign-in tokens; latch a detected account change.
  async checkSignIn(): Promise<boolean> {
    if (this.superseded) return true
    if (this.launchAccount === null || this.launchAccount === undefined) return false
    const current = (await this.signIn?.account(this.providerHome)) ?? null
    if (current === null || current === this.launchAccount) return false
    this.superseded = true
    return true
  }

  get signInSuperseded(): boolean {
    return this.superseded
  }

  signInCopyAtLaunch(): CodexCopyIdentity | null {
    return this.launchCopy
  }

  noteLaunchAccount(account: string | null, copy: CodexCopyIdentity | null = null): void {
    this.launchAccount = account
    this.launchCopy = copy
  }

  async assertCredentialUsable(): Promise<void> {
    if (this.apiKey !== undefined) {
      await logInWithCodexKey(this.transport, this.apiKey, this.signIn)
      this.onAKey = true
      return
    }
    if (this.launchAccount === undefined)
      this.noteLaunchAccount((await this.signIn?.account(this.providerHome)) ?? null)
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
