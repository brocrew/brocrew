import type {
  ClaudeApiKeyProviderAsync,
  ClaudeAuthTokenProvider,
  ClaudeAuthTokenProviderAsync,
} from './auth'

/** What a Claude program is started with: a connection fills it, the runtime reads it. */
export interface ClaudeStart {
  /** The key a launch runs on; absent or null: it runs on the login. */
  readonly apiKeyProvider?: ClaudeApiKeyProviderAsync
  /** The login a launch runs on, read when there is no key. */
  readonly launchTokenProvider: ClaudeAuthTokenProvider | ClaudeAuthTokenProviderAsync
  /** The login now, read without blocking before each turn. */
  readonly authTokenProviderAsync: ClaudeAuthTokenProviderAsync
  /** Whether that login's access token has ended, so a running child can no longer use it. */
  readonly loginEnded: () => Promise<boolean>
  /** What a person reads when there is nothing to run on. */
  readonly whyNoLogin: () => string
}

/**
 * What a connection on the app's machine prepares for one launch. The agent host adds the login
 * read before each turn, from this machine's own reader.
 */
export type ClaudeLaunch = Omit<ClaudeStart, 'authTokenProviderAsync' | 'loginEnded'>
