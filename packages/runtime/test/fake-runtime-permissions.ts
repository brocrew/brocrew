import { providerValue, type Provider } from '@brobot2/shared'
import type { PermissionOutcome } from '../src/permission'

// The fake models the widest ordinary card: Claude's whole-session grant, Codex's session grant,
// and OpenCode's once-only answer. Individual tests can supply narrower native offers.
const OPAQUE_OFFER: readonly PermissionOutcome[] = [
  'allow',
  'allow_all_for_session',
  'deny',
  'cancel',
]
const CODEX_OFFER: readonly PermissionOutcome[] = ['allow', 'allow_for_session', 'deny', 'cancel']
const OPENCODE_OFFER: readonly PermissionOutcome[] = ['allow', 'deny', 'cancel']

/** The published decisions, shared by the fake card and its answer validation. */
export function offerFor(provider: Provider): readonly PermissionOutcome[] {
  return providerValue(provider, {
    claude: OPAQUE_OFFER,
    codex: CODEX_OFFER,
    opencode: OPENCODE_OFFER,
  })
}

/** OpenCode never offers its standing outcome, so its accepted answers never grant one. */
export function standingGrantOf(provider: Provider): PermissionOutcome {
  return providerValue(provider, {
    claude: 'allow_all_for_session',
    codex: 'allow_for_session',
    opencode: 'allow_always',
  })
}
