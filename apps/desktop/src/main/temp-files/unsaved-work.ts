import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync, realpathSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { isInside } from '@brobot2/shared/paths'
import type { KeptWhy } from '../../shared/storage'

export interface GitFolder {
  readonly path: string
  readonly bare: boolean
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

/** Whether a file here is marked so that `git status` says nothing of its changes. */
function hidesAChange(run: (args: readonly string[]) => string, files: string | null): boolean {
  if (files === null) return false
  return run(['ls-files', '-v', '-z'])
    .split('\0')
    .some((line) => /^[a-zS] /.test(line) && existsSync(join(files, line.slice(2))))
}

/** Whether a git folder found on its own belongs to files that are not in `item`. */
function filesElsewhere(
  run: (args: readonly string[]) => string,
  path: string,
  item: string,
): boolean {
  const setting = (name: string): string => {
    try {
      return run(['config', '--get', name]).trim()
    } catch (error) {
      if ((error as { status?: number }).status === 1) return ''
      throw error
    }
  }
  if (setting('core.bare') === 'true') return false
  const files = setting('core.worktree')
  return files === '' || !isInside(real(item), real(resolve(path, files)))
}

/**
 * Whether deleting `item` would lose work in this git folder: `unsaved` when it would, `unsure` when
 * git could not say, null when all of it is saved elsewhere. For a worktree, the folder in which its
 * main copy keeps the record of it is added to `records`.
 */
function unsavedWorkIn({ path, bare }: GitFolder, item: string, records: string[]): KeptWhy | null {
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
    // A rebase stopped halfway keeps part of its work beside the branches.
    if (['rebase-merge', 'rebase-apply'].some((one) => existsSync(join(own, one)))) return 'unsure'
    if (hidesAChange(run, bare ? null : path)) return 'unsure'
    if (!isInside(real(item), real(common))) {
      const record = join(own, 'gitdir')
      // Its submodules' commits are in the record, which goes with it.
      if (existsSync(join(own, 'locked')) || existsSync(join(own, 'modules'))) return 'unsure'
      // The branches stay in the main copy; only commits on none of them would go.
      const lost = ['rev-list', '-1', 'HEAD', '--not', '--branches', '--tags', '--remotes']
      if (run(lost) !== '') return 'unsaved'
      if (!existsSync(record)) return null
      // A copied worktree still names the original, whose record it is.
      const recorded = resolve(own, readFileSync(record, 'utf8').trim())
      if (!existsSync(recorded) || real(recorded) !== real(join(path, '.git'))) return 'unsure'
      records.push(own)
      return null
    }
    if (bare && filesElsewhere(run, path, item)) return 'unsure'
    const saved = remotesElsewhere(run).map((name) => `--remotes=${name}`)
    if (run(['rev-list', '-1', '--all', '--not', ...saved]) !== '') return 'unsaved'
    // A worktree elsewhere cannot do without this copy, and its disk may only be away.
    const used = run(['worktree', 'list', '--porcelain'])
      .split('\n')
      .flatMap((line) => (line.startsWith('worktree ') ? [line.slice(9)] : []))
      .some((tree) => !isInside(real(item), existsSync(tree) ? real(tree) : tree))
    return used ? 'unsure' : null
  } catch {
    return 'unsure'
  }
}

/** The worst of what {@link unsavedWorkIn} answers for these git folders of an item. */
export function unsavedWorkInAny(
  repositories: readonly GitFolder[],
  item: string,
  records: string[] = [],
): KeptWhy | null {
  return repositories
    .map((repo) => unsavedWorkIn(repo, item, records))
    .reduce<KeptWhy | null>((worst, one) => (worst === 'unsaved' ? worst : (one ?? worst)), null)
}
