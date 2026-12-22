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
  /** That login read once: its access token and whether it has ended, so a child cannot use it. */
  readonly loginNow: () => Promise<{ readonly accessToken: string; readonly ended: boolean } | null>
  /** What a person reads when there is nothing to run on. */
  readonly whyNoLogin: () => string
}

/**
 * What a connection on the app's machine prepares for one launch. The agent host adds the login
 * read before each turn, from this machine's own reader.
 */
export type ClaudeLaunch = Omit<ClaudeStart, 'authTokenProviderAsync' | 'loginNow'>
