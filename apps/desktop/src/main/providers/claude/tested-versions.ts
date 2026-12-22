import { standingOf as standingAgainst } from '../program-policy'
import TESTED from './claude-code-tested.json'

/**
 * The oldest and newest Claude Code versions this build was tested with (a start, a tool call, a
 * resume, the model list, hooks and the API key's hand-over). A program outside them still runs,
 * and the Providers screen says so — as a warning only when it is older ({@link A_STANDING_WARNS}).
 * CI reads the same file to install them.
 */
export const CLAUDE_CODE_TESTED: { readonly oldest: string; readonly newest: string } = TESTED

/** How this version stands against the tested Claude versions. */
export function standingOf(
  version: string,
  tested: { readonly oldest: string; readonly newest: string } = CLAUDE_CODE_TESTED,
): 'tested' | 'older-than-tested' | 'newer-than-tested' {
  return standingAgainst(version, tested)
}
