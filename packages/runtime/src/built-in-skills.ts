import { posix, win32 } from 'node:path'

export const BUILT_IN_SKILLS_FAILURE =
  'Built-in skills could not be prepared. Nothing was overwritten.'

/** The path rules of the system a check reads paths for. */
const rulesOf = (platform: NodeJS.Platform) => (platform === 'win32' ? win32 : posix)

/** A Windows path that names its drive and root, or a UNC share: one that resolves to itself
 * alone. A drive-less `\Users\…` counts as absolute on Windows yet takes the current drive. */
const FULLY_QUALIFIED_ON_WINDOWS = /^(?:[A-Za-z]:[\\/]|[\\/]{2}[^\\/]+[\\/][^\\/]+)/

const isQualified = (one: string, platform: NodeJS.Platform) =>
  platform === 'win32' ? FULLY_QUALIFIED_ON_WINDOWS.test(one) : posix.isAbsolute(one)

/**
 * Whether a path a provider reports is the one expected. Providers report paths resolved, in the
 * system's own form, and Windows may give them other separators or another case.
 */
export function isTheSamePath(
  reported: unknown,
  expected: string,
  platform: NodeJS.Platform = process.platform,
): boolean {
  const path = rulesOf(platform)
  if (
    typeof reported !== 'string' ||
    !isQualified(reported, platform) ||
    !isQualified(expected, platform)
  ) {
    return false
  }
  const [one, other] = [path.resolve(reported), path.resolve(expected)]
  return platform === 'win32' ? one.toLowerCase() === other.toLowerCase() : one === other
}
