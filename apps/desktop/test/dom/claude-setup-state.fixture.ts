import type { ProviderSetupState } from '../../src/shared/provider-setup'

/** Claude's program there and idle, with nothing installing or signing in. */
export const IDLE_CLAUDE_SETUP: ProviderSetupState = {
  provider: 'claude',
  supported: { install: true, signIn: true },
  available: true,
  phase: 'idle',
  progress: '',
  error: null,
  details: null,
  exitCode: null,
}

/** Claude's program waits for a browser, and says how to sign in without it. */
export const WAITS_FOR_THE_BROWSER: ProviderSetupState = {
  ...IDLE_CLAUDE_SETUP,
  phase: 'signing-in',
  progress: 'Waiting for Claude Code to open your browser…',
  withoutBrowser: { command: '~/fictional/claude auth login', shell: 'Terminal' },
}
