import * as path from 'node:path'

export type PathApi = typeof path.posix
export const pathFor = (platform: NodeJS.Platform): PathApi =>
  platform === 'win32' ? path.win32 : path.posix
export const same = (a: string, b: string, win: boolean): boolean =>
  win ? a.toLowerCase() === b.toLowerCase() : a === b
export function below(child: string, parent: string, sep: string, win: boolean): string | null {
  const n = parent.length
  if (child.length <= n || !same(child.slice(0, n), parent, win) || child[n] !== sep) return null
  return child.slice(n + 1)
}

export function assertFilePath(
  input: unknown,
  refuse: (reason: string) => never,
): asserts input is string {
  if (
    typeof input !== 'string' ||
    input.trim() === '' ||
    input.length > 1000 ||
    input.includes('\0')
  ) {
    refuse('the path is missing or invalid')
  }
}

export function assertFilePathPrefix(
  input: string,
  win: boolean,
  refuse: (reason: string) => never,
): string {
  const lead = input.trim()
  if (/^[\\/]{2}/.test(lead))
    refuse(
      'network (UNC) and device paths such as \\\\server\\share, //server/share, \\\\?\\ and \\\\.\\ are not allowed',
    )
  if (win && input.slice(2).includes(':')) refuse('the path is missing or invalid')
  return lead
}

/**
 * The requested file's real path, refused unless it lies below one of `roots`, each resolved
 * through its links too. A root that can't be resolved is skipped.
 */
export function realPathInsideRoots(
  requested: string,
  roots: readonly string[],
  shownRoots: string,
  { realpath, P, win }: { realpath: (p: string) => string; P: PathApi; win: boolean },
  refuse: (reason: string) => never,
): string {
  let real: string
  try {
    real = realpath(requested)
  } catch {
    refuse('the file does not exist or cannot be read')
  }
  for (const root of roots) {
    let realRoot: string
    try {
      realRoot = realpath(root)
    } catch {
      continue
    }
    if (below(real, realRoot, P.sep, win) !== null) return real
  }
  refuse(`it is outside the allowed folder (${shownRoots}), or a link points outside it`)
}
