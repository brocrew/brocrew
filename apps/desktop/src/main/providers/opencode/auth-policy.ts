import type { ProviderAuthPolicy } from '@brobot2/runtime/provider-module'
import { OpencodeUnavailableError } from './program'

/** An OpenCode connection is an address or a key: there is no sign-in, account or copy of one. */
export const authPolicy: ProviderAuthPolicy = {
  refusalWords: {
    'sign-in': {
      lead: 'Ask a person to check this OpenCode connection in Providers: its model server refused it.',
      more: '',
    },
    settings: null,
    'no-sign-in-to-copy': null,
  },
  launchRefusal: (error) => (error instanceof OpencodeUnavailableError ? 'program' : null),
  setup: () => null,
  renewedNotice: null,
  identity: { waitsForAccount: false, launch: () => null, limit: () => null },
  copy: {
    carriesAcceptedAfterAccountChange: true,
    same: () => false,
    refused: () => null,
  },
  protocol: { refusedGive: () => false, reopenedGive: () => false },
}
