import TESTED from './claude-code-tested.json'

/**
 * The oldest and newest Claude Code versions this build was tested with (a start, a tool call, a
 * resume, the model list, hooks and the API key's hand-over). A program outside them still runs,
 * and the Providers screen says so — as a warning only when it is older ({@link A_STANDING_WARNS}).
 * CI reads the same file to install them.
 */
export const CLAUDE_CODE_TESTED: { readonly oldest: string; readonly newest: string } = TESTED

/** `-1`, `0` or `1` as `a` is older than, the same as or newer than `b` — numbers, part by part. */
function versionOrder(a: string, b: string): number {
  const parts = (version: string): number[] =>
    version.split(/[.+-]/, 3).map((part) => Number.parseInt(part, 10) || 0)
  const [x, y] = [parts(a), parts(b)]
  for (let i = 0; i < 3; i += 1) {
    const step = (x[i] ?? 0) - (y[i] ?? 0)
    if (step !== 0) return Math.sign(step)
  }
  return 0
}

/** How `version` stands against what this build was tested with. */
export function standingOf(
  version: string,
  tested: { readonly oldest: string; readonly newest: string } = CLAUDE_CODE_TESTED,
): 'tested' | 'older-than-tested' | 'newer-than-tested' {
  if (versionOrder(version, tested.oldest) < 0) return 'older-than-tested'
  if (versionOrder(version, tested.newest) > 0) return 'newer-than-tested'
  return 'tested'
}
