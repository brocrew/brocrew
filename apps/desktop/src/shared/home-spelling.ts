/**
 * What follows the home folder in a path written from it: `''` for `~`, `work` for `~/work`, and on
 * Windows also for `~\work`; `null` when the path is not written from the home folder. One rule for
 * a path in a message and for a working folder.
 */
export function afterTheHome(path: string, platform: NodeJS.Platform): string | null {
  if (path === '~') return ''
  return path.startsWith('~/') || (platform === 'win32' && path.startsWith('~\\'))
    ? path.slice(2)
    : null
}
