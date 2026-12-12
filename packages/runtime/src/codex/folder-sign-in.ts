import { codexAccountIn, codexAccountInNow, codexCopyIdentityIn } from './auth'
import { catchUpCodexSignIn } from './shared-sign-in'
import type { CodexFolderSignIn } from './start'

/** The sign-in file a Codex folder holds, as a running program reads it. */
export const codexFolderSignIn: CodexFolderSignIn = {
  beforeTurn: (providerHome) => catchUpCodexSignIn(providerHome),
  account: (providerHome) => codexAccountIn(providerHome),
  accountNow: (providerHome) => codexAccountInNow(providerHome),
  copyIdentity: (providerHome) => codexCopyIdentityIn(providerHome),
}

/** What a Codex program asks of its connection: the folder's sign-in, and its word on a key. */
export const codexSignInAsRead: CodexFolderSignIn = {
  ...codexFolderSignIn,
  answersOnAKey: (state) => state.state === 'usable' && state.login === 'api-key',
}
