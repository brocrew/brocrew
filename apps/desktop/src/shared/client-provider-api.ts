import type { ProviderSetupBridge } from './provider-setup'
import type { ReprovisionOutcome } from '@brobot2/runtime'
import type {
  ProviderBridge,
  ProviderProfileInput,
  ProviderSignInResult,
} from './runtime-ipc-parts/providers'

/** Provider facts and person intents, independent of the desktop transport. */
export interface ClientProviderApi extends ProviderBridge {
  reprovisionProviderAuth(input: ProviderProfileInput): Promise<ReprovisionOutcome>
  signInProvider(input: ProviderProfileInput): Promise<ProviderSignInResult>
  readonly setup: ProviderSetupBridge
}
