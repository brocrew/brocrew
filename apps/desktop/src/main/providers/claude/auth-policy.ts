import { refusalWords } from './refusal-words'
import { keyPolicy } from './api-key'
import { CLAUDE_LOGIN_RENEWED, claudeSetup, ClaudeUnavailableError } from '@brobot2/runtime/claude'
import type { ProviderAuthPolicy } from '@brobot2/runtime/provider-module'

export const authPolicy: ProviderAuthPolicy = {
  refusalWords,
  remembersRejectedMachineLogin: {
    says: 'Claude refused the current sign-in. Sign in again, or check it with Claude Code.',
    aCheckEndsIt: true,
  },
  launchRefusal: (error) => (error instanceof ClaudeUnavailableError ? 'program' : null),
  setup: (platform, installedPath) => claudeSetup(platform, installedPath()),
  renewedNotice: CLAUDE_LOGIN_RENEWED,
  key: keyPolicy,
  identity: {
    waitsForAccount: true,
    launch(handle) {
      const account = handle.account === undefined ? null : handle.account()
      if (account === undefined) return undefined
      return account === null ? null : { kind: 'account', account }
    },
    limit(handle) {
      const account = handle.account?.()
      return account == null ? null : { kind: 'account', account }
    },
  },
  copy: {
    carriesAcceptedAfterAccountChange: false,
    same: () => false,
    refused: () => null,
  },
  protocol: {
    refusedGive: () => false,
    reopenedGive: () => false,
  },
}
