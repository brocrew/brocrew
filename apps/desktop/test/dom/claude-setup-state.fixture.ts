import type { ProviderSetupState } from '../../src/shared/provider-setup'

/** Claude's program there and idle, with nothing installing or signing in. */
export const IDLE_CLAUDE_SETUP: ProviderSetupState = {
  provider: 'claude',
  supported: { install: true, signIn: true },
  available: true,
  phase: 'idle',
  progress: '',
  authUrl: null,
  error: null,
  details: null,
  exitCode: null,
}
