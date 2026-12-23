import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync, realpathSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { isInside } from '@brobot2/shared/paths'
import type { KeptWhy } from '../../shared/storage'

export interface GitFolder {
  readonly path: string
  readonly bare: boolean
}

/** A worktree whose main copy is elsewhere: that copy keeps a record of it. */
export interface Worktree {
  readonly main: string
  readonly path: string
}

const OWN_GIT = Object.fromEntries(
  Object.entries(process.env).filter(([name]) => !name.toUpperCase().startsWith('GIT_')),
)

/** Reads only: no lock is taken, nothing is fetched, and a broken folder is not looked for higher up. */
function git(at: readonly string[], within: string, args: readonly string[]): string {
  return execFileSync(
    'git',
    [
      '--no-optional-locks',
      '-c',
      'core.fsmonitor=false',
      '-c',
      'core.longpaths=true',
      ...at,
      ...args,
    ],
    {
      encoding: 'utf8',
      env: {
        ...OWN_GIT,
        GIT_CEILING_DIRECTORIES: within,
        GIT_NO_LAZY_FETCH: '1',
        GIT_TERMINAL_PROMPT: '0',
      },
      maxBuffer: 256 * 1024 * 1024,
      stdio: ['ignore', 'pipe', 'ignore'],
      timeout: 120_000,
      windowsHide: true,
    },
  )
}

/** Whether an address is on another machine; a folder here may be as temporary as the copy. */
const elsewhere = (url: string): boolean =>
  /^[a-z][a-z0-9+.-]+:\/\//i.test(url)
    ? !/^file:/i.test(url)
    : /^[^/\\]{2,}:/.test(url) && !/^[a-z]:[\\/]/i.test(url)

/** The remotes on another machine: what was pushed to or fetched from them is saved. */
function remotesElsewhere(run: (args: readonly string[]) => string): string[] {
  let listed: string
  try {
    listed = run(['config', '--get-regexp', '^remote\\..*\\.url$'])
  } catch (error) {
    // 1 is "none is set".
    if ((error as { status?: number }).status === 1) return []
    throw error
  }
  return listed.split('\n').flatMap((line) => {
    const said = /^remote\.(.*)\.url (.*)$/.exec(line)
    return said !== null && elsewhere(said[2]!) ? [said[1]!] : []
  })
}

const real = (path: string): string => realpathSync.native(path)

/**
 * Whether deleting `item` would lose work in this git folder: `unsaved` when it would, `unsure` when
 * git could not say, null when all of it is saved elsewhere. Worktrees are added to `worktrees`.
 */
export function unsavedWorkIn(
  { path, bare }: GitFolder,
  item: string,
  worktrees: Worktree[],
): KeptWhy | null {
  const run = (args: readonly string[]): string =>
    git(bare ? ['--git-dir', path] : ['-C', path], dirname(path), args)
  try {
    if (
      !bare &&
      run(['status', '--porcelain', '--untracked-files=normal', '--ignore-submodules=none']) !== ''
    )
      return 'unsaved'
    const [own, common] = run([
      'rev-parse',
      '--path-format=absolute',
      '--git-dir',
      '--git-common-dir',
    ])
      .trim()
      .split('\n') as [string, string]
    if (!isInside(real(item), real(common))) {
      // The branches stay in the main copy; only commits on none of them would go.
      if (existsSync(join(own, 'locked'))) return 'unsure'
      const lost = ['rev-list', '-1', 'HEAD', '--not', '--branches', '--tags', '--remotes']
      if (run(lost) !== '') return 'unsaved'
      const recorded = join(own, 'gitdir')
      if (existsSync(recorded))
        worktrees.push({ main: common, path: dirname(readFileSync(recorded, 'utf8').trim()) })
      return null
    }
    const saved = remotesElsewhere(run).map((name) => `--remotes=${name}`)
    if (run(['rev-list', '-1', '--all', '--not', ...saved]) !== '') return 'unsaved'
    // A worktree elsewhere cannot do without this copy.
    const used = run(['worktree', 'list', '--porcelain'])
      .split('\n')
      .flatMap((line) => (line.startsWith('worktree ') ? [line.slice(9)] : []))
      .some((tree) => existsSync(tree) && !isInside(real(item), real(tree)))
    return used ? 'unsure' : null
  } catch {
    return 'unsure'
  }
}

/** Removes the main copy's record of a deleted worktree, which frees its branch. No file changes. */
export function forgetWorktree({ main, path }: Worktree): void {
  try {
    git(['--git-dir', main], dirname(main), ['worktree', 'remove', '--force', path])
  } catch {
    // Git drops the record itself later.
  }
}
