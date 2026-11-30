import { expect, it } from 'vitest'
import { NoCodexSignInOnThisComputerError } from '@brobot2/runtime/codex'
import { aStartItsLoginOrSettingsRefused } from '../src/main/runtime/tool-families/launch-failures'
import { whyItWasNotDelivered } from '../src/main/runtime/host-split/deliveries'
import { PROVIDER_NAME } from '../src/shared/provider-names'

it.each(['settings', 'no-sign-in-to-copy'] as const)(
  'does not borrow another provider’s remedy for an unsupported %s refusal',
  (what) => {
    for (const door of ['give', 'wake'] as const) {
      const words = aStartItsLoginOrSettingsRefused(what, 'claude', door)
      expect(words).not.toMatch(/Codex|config\.toml/)
      expect(words).toContain(door === 'give' ? 'Nothing was given' : 'Nothing was sent')
      expect(words).toContain('Ask a person')
    }
  },
)

it('uses the supplied provider name for a missing-sign-in delivery failure', () => {
  const before = PROVIDER_NAME.codex
  PROVIDER_NAME.codex = 'Birch'
  try {
    const failure = new NoCodexSignInOnThisComputerError('fictional sign-in is absent')
    expect(whyItWasNotDelivered(failure)).toBe(
      'This conversation did not start: there is no Birch sign-in for that agent to start on.',
    )
  } finally {
    PROVIDER_NAME.codex = before
  }
})
