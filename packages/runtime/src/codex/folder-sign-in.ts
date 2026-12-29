import { codexCopyIdentityIn, codexLoginInNow } from './auth'
import { catchUpCodexSignIn } from './shared-sign-in'
import type { CodexFolderSignIn } from './start'

/** The sign-in file a Codex folder holds, as a running program reads it. */
export const codexFolderSignIn: CodexFolderSignIn = {
  beforeTurn: (providerHome) => catchUpCodexSignIn(providerHome),
  login: (providerHome) => codexLoginInNow(providerHome),
  copyIdentity: (providerHome) => codexCopyIdentityIn(providerHome),
}
