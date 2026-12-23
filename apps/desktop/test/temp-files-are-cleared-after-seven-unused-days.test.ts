import { execFileSync, spawn } from 'node:child_process'
import {
  appendFileSync,
  chmodSync,
  closeSync,
  copyFileSync,
  cpSync,
  existsSync,
  linkSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  readFileSync,
  readdirSync,
  realpathSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, relative } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { clearTempFiles, UNUSED_FOR_MS } from '../src/main/temp-files/clear'
import { isOpenOnWindows, openPaths } from '../src/main/temp-files/open-files'

const windows = process.platform === 'win32'
const DAY = 24 * 60 * 60 * 1000
let root: string
let data: string
let tmp: string

beforeEach(() => {
  root = realpathSync.native(mkdtempSync(join(tmpdir(), 'temp files ')))
  data = join(root, 'app data')
  tmp = join(data, 'tmp')
  mkdirSync(tmp, { recursive: true })
})
afterEach(async () => {
  // A test that failed to keep to the temp folder must not take the evidence with it silently.
  await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 })
})

const write = (path: string, text = 'words'): string => {
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, text)
  return path
}
const pause = (ms: number): Promise<void> => new Promise((done) => setTimeout(done, ms))
/** The clearing as it runs `days` after everything here was written. */
const clearAfter = (days: number, open: readonly string[] | null = []) =>
  clearTempFiles(data, {
    now: () => Date.now() + days * DAY,
    open: () => open,
    platform: process.platform,
  })
const git = (at: string, ...args: string[]): string =>
  execFileSync(
    'git',
    // Without `maintenance.auto=false`, git tidies up behind a commit while the test compares files.
    [
      ...['user.name=Mira', 'user.email=mira@example.invalid', 'maintenance.auto=false'].flatMap(
        (one) => ['-c', one],
      ),
      '-C',
      at,
      ...args,
    ],
    { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] },
  ).trim()
/** Every file under a folder with its text. */
function contents(at: string): Record<string, string> {
  const out: Record<string, string> = {}
  for (const one of readdirSync(at, { withFileTypes: true, recursive: true })) {
    const path = join(one.parentPath, one.name)
    if (one.isFile()) out[relative(at, path)] = readFileSync(path, 'latin1')
  }
  return out
}
function repository(at: string, file = 'notes.txt'): string {
  mkdirSync(at, { recursive: true })
  git(at, 'init', '-q', '-b', 'main')
  write(join(at, file), 'first')
  git(at, 'add', '.')
  git(at, 'commit', '-qm', 'first')
  return at
}
/** A clone that reads as one of an address on another machine: all it has was fetched from there. */
function clone(at: string): string {
  const source = join(root, 'source')
  if (!existsSync(source)) repository(source)
  mkdirSync(dirname(at), { recursive: true })
  git(root, 'clone', '-q', source, at)
  git(at, 'remote', 'set-url', 'origin', 'https://example.invalid/notes.git')
  return at
}

it('deletes an item nothing changed in for seven days, and keeps one with a newer change', async () => {
  write(join(tmp, 'old folder', 'deep', 'a.txt'))
  write(join(tmp, 'old file.txt'))
  write(join(tmp, 'mixed', 'old.txt'))
  await pause(60)
  const between = Date.now()
  await pause(60)
  write(join(tmp, 'new folder', 'b.txt'))
  appendFileSync(join(tmp, 'mixed', 'old.txt'), 'more')
  const result = clearTempFiles(data, {
    now: () => between + UNUSED_FOR_MS,
    open: () => [],
    platform: process.platform,
  })
  expect([...result.cleared].sort()).toEqual(['old file.txt', 'old folder'])
  expect(result).toMatchObject({ kept: [], held: [] })
  expect(readdirSync(tmp).sort()).toEqual(['mixed', 'new folder'])
})

it('deletes nothing an hour before the seven days are over', () => {
  write(join(tmp, 'folder', 'a.txt'))
  expect(clearAfter(7 - 1 / 24)).toEqual({ cleared: [], kept: [], held: [] })
  expect(existsSync(join(tmp, 'folder', 'a.txt'))).toBe(true)
})

/** Clears as of seven days after `mark`: what was there before it is unused, what came after is not. */
const clearFrom = (mark: number, open: () => readonly string[] | null = () => []) =>
  clearTempFiles(data, { now: () => mark + UNUSED_FOR_MS, open, platform: process.platform })
async function mark(): Promise<number> {
  await pause(60)
  const now = Date.now()
  await pause(60)
  return now
}

it('keeps something old that was only just moved in', async () => {
  write(join(root, 'elsewhere', 'folder', 'a.txt'))
  write(join(root, 'elsewhere', 'file.txt'))
  const moved = await mark()
  for (const name of ['folder', 'file.txt'])
    renameSync(join(root, 'elsewhere', name), join(tmp, name))
  expect(clearFrom(moved).cleared).toEqual([])
  expect(readdirSync(tmp).sort()).toEqual(['file.txt', 'folder'])
})

it('goes by the item alone: not by what a link in it points to, nor by a new link to its file', async () => {
  const outside = join(root, 'outside')
  mkdirSync(outside)
  mkdirSync(join(tmp, 'links'))
  symlinkSync(outside, join(tmp, 'links', 'inner'), windows ? 'junction' : 'dir')
  const shared = write(join(tmp, 'shared', 'a.txt'))
  linkSync(shared, join(outside, 'first.txt'))
  const later = await mark()
  write(join(outside, 'new.txt'))
  linkSync(shared, join(outside, 'second.txt'))
  expect(clearFrom(later).cleared).toEqual(['links', 'shared'])
  expect(readdirSync(outside).sort()).toEqual(['first.txt', 'new.txt', 'second.txt'])
})

it.skipIf(windows)('looks once more just before an item goes', async () => {
  write(join(tmp, 'folder', 'a.txt'))
  const later = await mark()
  const result = clearFrom(later, () => {
    write(join(tmp, 'folder', 'b.txt'))
    return []
  })
  expect(result).toEqual({ cleared: [], kept: [], held: [] })
  expect(readdirSync(join(tmp, 'folder')).sort()).toEqual(['a.txt', 'b.txt'])
})

it.skipIf(process.platform !== 'darwin')('does not enter a disk mounted in an item', () => {
  const at = join(tmp, 'job', 'disk')
  const image = join(root, 'disk.dmg')
  mkdirSync(at, { recursive: true })
  const disk = (...args: string[]) => execFileSync('/usr/bin/hdiutil', args, { stdio: 'ignore' })
  disk('create', '-size', '10m', '-fs', 'APFS', '-volname', 'Fictional', image)
  disk('attach', image, '-nobrowse', '-mountpoint', at)
  try {
    write(join(at, 'keep.txt'))
    expect(clearAfter(8).kept).toEqual([{ name: 'job', why: 'unsure' }])
    expect(existsSync(join(at, 'keep.txt'))).toBe(true)
  } finally {
    disk('detach', at, '-force')
  }
})

it('touches nothing outside the temp folder', () => {
  write(join(data, 'brobot-workspace', 'report.md'))
  write(join(data, 'provider-homes', 'default', 'mira', 'W52', 'plan.md'))
  write(join(root, 'beside.txt'))
  // A small folder a program keeps in git for itself, which is nobody's code copy.
  repository(join(data, 'provider-homes', 'default', 'mira', 'memories'), 'MEMORY.md')
  write(join(tmp, 'old', 'a.txt'))
  const before = contents(root)
  const result = clearAfter(30)
  expect(result).toEqual({ cleared: ['old'], kept: [], held: [] })
  delete before[join('app data', 'tmp', 'old', 'a.txt')]
  expect(contents(root)).toEqual(before)
})

it('deletes a link and never what it points to', () => {
  const outside = write(join(root, 'outside', 'keep.txt'))
  symlinkSync(dirname(outside), join(tmp, 'link'), windows ? 'junction' : 'dir')
  mkdirSync(join(tmp, 'folder'))
  symlinkSync(dirname(outside), join(tmp, 'folder', 'inner'), windows ? 'junction' : 'dir')
  expect([...clearAfter(8).cleared].sort()).toEqual(['folder', 'link'])
  expect(readdirSync(tmp)).toEqual([])
  expect(readFileSync(outside, 'utf8')).toBe('words')
})

it('does nothing when the temp folder is itself a link', () => {
  const outside = write(join(root, 'outside', 'keep.txt'))
  rmSync(tmp, { recursive: true })
  symlinkSync(dirname(outside), tmp, windows ? 'junction' : 'dir')
  expect(clearAfter(8)).toEqual({ cleared: [], kept: [], held: [] })
  expect(existsSync(outside)).toBe(true)
})

it('keeps an item in which a program has a file open, until it lets go', () => {
  const path = write(join(tmp, 'open', 'a.txt'))
  const other = write(join(tmp, 'open too', 'b.txt'))
  const handle = openSync(path, 'r')
  try {
    const result = clearAfter(8, windows ? [] : openPaths())
    expect(result).toEqual({ cleared: ['open too'], kept: [], held: ['open'] })
    expect(existsSync(path)).toBe(true)
    expect(existsSync(other)).toBe(false)
  } finally {
    closeSync(handle)
  }
  expect(clearAfter(8, windows ? [] : openPaths()).cleared).toEqual(['open'])
})

it('does not lose a log a program is still writing directly in the folder', () => {
  const log = write(join(tmp, 'server.log'))
  const handle = openSync(log, 'a')
  try {
    expect(clearAfter(8, windows ? [] : openPaths()).held).toEqual(['server.log'])
    expect(existsSync(log)).toBe(true)
  } finally {
    closeSync(handle)
  }
  expect(clearAfter(8, windows ? [] : openPaths()).cleared).toEqual(['server.log'])
})

it.skipIf(process.platform !== 'darwin')('keeps an open item whatever its name', () => {
  for (const name of [
    '🦀 crab',
    '👩🏽‍💻',
    '日本語',
    'tab\there',
    'back\\slash',
    'esc\u001b[0m',
    'new\nline',
    'e\u0301te\u0301',
  ]) {
    const handle = openSync(write(join(tmp, name, 'a.txt')), 'r')
    expect(clearAfter(8, openPaths()).held, JSON.stringify(name)).toEqual([name])
    closeSync(handle)
    expect(clearAfter(8, openPaths()).cleared, JSON.stringify(name)).toEqual([name])
  }
})

// Electron's program does not start without the files beside it.
it.skipIf(process.versions.electron)(
  'does not lose the files of a program that still runs from an item',
  async () => {
    const program = join(tmp, 'tool', windows ? 'server.exe' : 'server')
    write(join(tmp, 'tool', 'data.json'), '{}')
    copyFileSync(process.execPath, program)
    chmodSync(program, 0o755)
    const child = spawn(program, ['-e', 'console.log(1); setInterval(() => {}, 1000)'], {
      cwd: root,
      stdio: ['ignore', 'pipe', 'ignore'],
    })
    const gone = new Promise((ended) => child.once('exit', ended))
    try {
      await new Promise((started) => child.stdout.once('data', started))
      // Asked by itself too: a scanner may hold a new program for a moment, which looks the same.
      if (windows) expect(isOpenOnWindows(join(tmp, 'tool'), [program])).toBe(true)
      expect(clearAfter(8, windows ? [] : openPaths()).held).toEqual(['tool'])
      expect(readdirSync(join(tmp, 'tool')).sort()).toHaveLength(2)
    } finally {
      child.kill()
      await gone
    }
    await vi.waitFor(() =>
      expect(clearAfter(8, windows ? [] : openPaths()).cleared).toEqual(['tool']),
    )
  },
)

it('deletes a copy of an Electron app, whose archive looks like a folder there', () => {
  write(join(tmp, 'app', 'resources', 'app.asar'))
  expect(clearAfter(8).cleared).toEqual(['app'])
  expect(readdirSync(tmp)).toEqual([])
})

it.skipIf(windows)('says when the open files could not be read', () => {
  const nobody = vi.spyOn(process, 'getuid').mockReturnValue(987_654)
  expect(openPaths()).toBeNull()
  nobody.mockRestore()
  expect(openPaths()).not.toBeNull()
})

it('keeps an item a program is running in', async () => {
  const folder = join(tmp, 'günstig')
  mkdirSync(folder)
  const child = spawn(process.execPath, ['-e', 'console.log(1); setInterval(() => {}, 1000)'], {
    cwd: folder,
    stdio: ['ignore', 'pipe', 'ignore'],
  })
  try {
    await new Promise((started) => child.stdout.once('data', started))
    expect(clearAfter(8, windows ? [] : openPaths()).held).toEqual(['günstig'])
    expect(existsSync(folder)).toBe(true)
  } finally {
    const gone = new Promise((ended) => child.once('exit', ended))
    child.kill()
    await gone
  }
})

it.skipIf(windows)('deletes nothing when what is open could not be read', () => {
  write(join(tmp, 'old', 'a.txt'))
  expect(clearAfter(8, null)).toEqual({ cleared: [], kept: [], held: ['old'] })
})

it.skipIf(windows)('keeps what it cannot look through', () => {
  const locked = join(tmp, 'folder', 'locked')
  write(join(locked, 'a.txt'))
  execFileSync('chmod', ['000', locked])
  try {
    // An administrator reads it all the same.
    if (process.getuid!() === 0) return
    expect(clearAfter(8).kept).toEqual([{ name: 'folder', why: 'unsure' }])
  } finally {
    execFileSync('chmod', ['700', locked])
  }
})

it('finishes what a stopped run left', () => {
  write(join(tmp, '.brocrew-clearing-1', 'a.txt'))
  expect(clearAfter(0)).toEqual({ cleared: [], kept: [], held: [] })
  expect(readdirSync(tmp)).toEqual([])
})

it('deletes a code copy whose work is all saved elsewhere', () => {
  clone(join(tmp, 'job', 'copy'))
  // An empty repository a tool left holds nothing.
  mkdirSync(join(tmp, 'empty'))
  git(join(tmp, 'empty'), 'init', '-q')
  expect(clearAfter(8)).toMatchObject({ cleared: ['empty', 'job'], kept: [] })
  expect(readdirSync(tmp)).toEqual([])
})

it('deletes the files git ignores with a copy, but only one unused and with nothing else unsaved', () => {
  const source = repository(join(root, 'source'))
  write(join(source, '.gitignore'), '.env\n')
  git(source, 'add', '.')
  git(source, 'commit', '-qm', 'ignore')
  for (const name of ['done', 'at work']) write(join(clone(join(tmp, name)), '.env'), 'made here')
  write(join(tmp, 'at work', 'new.txt'))
  expect(clearAfter(6.9)).toEqual({ cleared: [], kept: [], held: [] })
  expect(clearAfter(8)).toEqual({
    cleared: ['done'],
    kept: [{ name: 'at work', why: 'unsaved' }],
    held: [],
  })
  expect(existsSync(join(tmp, 'at work', '.env'))).toBe(true)
})

const UNSAVED: Record<string, (copy: string) => void> = {
  'a changed file': (copy) => writeFileSync(join(copy, 'notes.txt'), 'changed'),
  'a staged file': (copy) => {
    write(join(copy, 'staged.txt'))
    git(copy, 'add', '.')
  },
  'a new file': (copy) => write(join(copy, 'folder', 'new.txt')),
  'a new file, with new files turned off in git': (copy) => {
    git(copy, 'config', 'status.showUntrackedFiles', 'no')
    write(join(copy, 'new.txt'))
  },
  'a commit': (copy) => git(copy, 'commit', '-q', '--allow-empty', '-m', 'only here'),
  'a commit on another branch': (copy) => {
    git(copy, 'switch', '-qc', 'other')
    git(copy, 'commit', '-q', '--allow-empty', '-m', 'only here')
    git(copy, 'switch', '-q', 'main')
  },
  'a commit on no branch': (copy) => {
    git(copy, 'switch', '-q', '--detach')
    git(copy, 'commit', '-q', '--allow-empty', '-m', 'only here')
  },
  'a commit only a tag names': (copy) => {
    git(copy, 'switch', '-q', '--detach')
    git(copy, 'commit', '-q', '--allow-empty', '-m', 'only here')
    git(copy, 'tag', 'mine')
    git(copy, 'switch', '-q', 'main')
  },
  'a stash': (copy) => {
    writeFileSync(join(copy, 'notes.txt'), 'changed')
    git(copy, 'stash', '-q')
  },
  'no copy elsewhere': (copy) => git(copy, 'remote', 'remove', 'origin'),
  'a copy only in another folder here': (copy) =>
    git(copy, 'remote', 'set-url', 'origin', join(root, 'source')),
}
it.each(Object.keys(UNSAVED))('keeps a code copy with %s', (form) => {
  const copy = clone(join(tmp, 'job', 'copy'))
  UNSAVED[form]!(copy)
  const before = contents(tmp)
  expect(clearAfter(8)).toEqual({ cleared: [], kept: [{ name: 'job', why: 'unsaved' }], held: [] })
  expect(contents(tmp)).toEqual(before)
})

it('keeps a repository without files of its own that holds the only copy', () => {
  git(root, 'clone', '-q', '--bare', repository(join(root, 'source')), join(tmp, 'store.git'))
  git(join(tmp, 'store.git'), 'remote', 'remove', 'origin')
  expect(clearAfter(8).kept).toEqual([{ name: 'store.git', why: 'unsaved' }])
})

it.each(['--skip-worktree', '--assume-unchanged'])(
  'keeps a code copy with a change git was told not to mention (%s)',
  (flag) => {
    const copy = clone(join(tmp, 'job'))
    git(copy, 'update-index', flag, 'notes.txt')
    writeFileSync(join(copy, 'notes.txt'), 'changed')
    expect(clearAfter(8).kept).toEqual([{ name: 'job', why: 'unsure' }])
  },
)

it('keeps a code copy in the middle of a rebase', () => {
  const copy = clone(join(tmp, 'job'))
  mkdirSync(join(copy, '.git', 'rebase-merge'))
  expect(clearAfter(8).kept).toEqual([{ name: 'job', why: 'unsure' }])
})

it('keeps a git folder whose files are elsewhere', () => {
  const files = join(root, 'elsewhere', 'project')
  mkdirSync(dirname(files))
  git(
    root,
    'clone',
    '-q',
    '--separate-git-dir',
    join(tmp, 'store'),
    repository(join(root, 'source')),
    files,
  )
  git(files, 'remote', 'set-url', 'origin', 'https://example.invalid/notes.git')
  expect(clearAfter(8).kept).toEqual([{ name: 'store', why: 'unsure' }])
})

it('keeps a git folder git cannot read', () => {
  // Nor may it take one higher up for this one.
  repository(root, 'top.txt')
  write(join(tmp, 'broken', '.git'), 'gitdir: /nowhere/at/all')
  write(join(tmp, 'hollow', '.git', 'description'))
  expect(clearAfter(8).kept).toEqual([
    { name: 'broken', why: 'unsure' },
    { name: 'hollow', why: 'unsure' },
  ])
})

it('deletes a worktree, and only its record goes from the main copy', () => {
  // Its own branches need no remote: they stay where they are.
  const main = repository(join(root, 'elsewhere', 'main'))
  const tree = join(tmp, 'job', 'tree')
  const before = contents(main)
  git(main, 'worktree', 'add', '-q', '-b', 'work', tree)
  git(tree, 'commit', '-q', '--allow-empty', '-m', 'on its branch')
  const branch = git(main, 'rev-parse', 'work')
  expect(clearAfter(8)).toEqual({ cleared: ['job'], kept: [], held: [] })
  expect(git(main, 'worktree', 'list', '--porcelain').match(/^worktree /gm)).toHaveLength(1)
  expect(git(main, 'rev-parse', 'work')).toBe(branch)
  const after = contents(main)
  for (const [path, text] of Object.entries(before)) expect(after[path], path).toBe(text)
  expect(git(main, 'status', '--porcelain')).toBe('')
  git(main, 'switch', '-q', 'work')
})

it('takes away the record of a worktree that names it by a relative path', () => {
  const main = repository(join(root, 'elsewhere', 'main'))
  git(main, 'worktree', 'add', '-q', '--relative-paths', '-b', 'work', join(tmp, 'job'))
  expect(clearAfter(8).cleared).toEqual(['job'])
  git(main, 'switch', '-q', 'work')
})

it.skipIf(windows || process.getuid?.() === 0)(
  'frees the branch of a worktree although part of its item could not be deleted yet',
  () => {
    const main = repository(join(root, 'elsewhere', 'main'))
    git(main, 'worktree', 'add', '-q', '-b', 'work', join(tmp, 'job', 'tree'))
    write(join(tmp, 'job', 'fixed', 'a.txt'))
    chmodSync(join(tmp, 'job', 'fixed'), 0o555)
    clearAfter(8)
    const [left] = readdirSync(tmp)
    chmodSync(join(tmp, left!, 'fixed'), 0o755)
    git(main, 'switch', '-q', 'work')
    // The next run finishes it.
    clearAfter(8)
    expect(readdirSync(tmp)).toEqual([])
  },
)

it.skipIf(process.platform !== 'darwin')(
  'sees what is open whatever the case of the path given',
  () => {
    const handle = openSync(write(join(tmp, 'job', 'a.txt')), 'r')
    const result = clearTempFiles(join(root, 'APP DATA'), {
      now: () => Date.now() + 8 * DAY,
      open: openPaths,
      platform: process.platform,
    })
    closeSync(handle)
    expect(result.held).toEqual(['job'])
  },
)

it('keeps a worktree with changes, with commits on no branch, or that was locked', () => {
  const main = repository(join(root, 'elsewhere', 'main'))
  for (const name of ['changed', 'loose', 'locked'])
    git(main, 'worktree', 'add', '-q', '--detach', join(tmp, name))
  write(join(tmp, 'changed', 'new.txt'))
  git(join(tmp, 'loose'), 'commit', '-q', '--allow-empty', '-m', 'only here')
  git(main, 'worktree', 'lock', join(tmp, 'locked'))
  expect(clearAfter(8)).toEqual({
    cleared: [],
    kept: [
      { name: 'changed', why: 'unsaved' },
      { name: 'locked', why: 'unsure' },
      { name: 'loose', why: 'unsaved' },
    ],
    held: [],
  })
})

it('does not lose the work in a worktree elsewhere when a copy of it is in the folder', () => {
  const main = repository(join(root, 'elsewhere', 'main'))
  const live = join(root, 'elsewhere', 'live')
  git(main, 'worktree', 'add', '-q', '-b', 'work', live)
  cpSync(live, join(tmp, 'copy'), { recursive: true })
  write(join(live, 'new.txt'), 'only here')
  const before = contents(live)
  expect(clearAfter(8)).toEqual({
    cleared: [],
    kept: [{ name: 'copy', why: 'unsure' }],
    held: [],
  })
  expect(contents(live)).toEqual(before)
  expect(git(live, 'status', '--porcelain')).toBe('?? new.txt')
})

it.each(['a changed file in it', 'another commit chosen, saved elsewhere'])(
  'keeps a code copy with a change to its submodule: %s',
  (change) => {
    const files = ['-c', 'protocol.file.allow=always']
    const source = repository(join(root, 'source'))
    const lib = repository(join(root, 'lib'))
    git(lib, 'commit', '-q', '--allow-empty', '-m', 'second')
    git(source, ...files, 'submodule', '--quiet', 'add', lib, 'lib')
    git(source, 'config', '-f', '.gitmodules', 'submodule.lib.ignore', 'all')
    git(source, 'commit', '-qam', 'lib')
    const copy = clone(join(tmp, 'job'))
    git(copy, ...files, 'submodule', '--quiet', 'update', '--init')
    git(join(copy, 'lib'), 'remote', 'set-url', 'origin', 'https://example.invalid/lib.git')
    if (change.startsWith('another')) git(join(copy, 'lib'), 'switch', '-q', '--detach', 'HEAD~1')
    else writeFileSync(join(copy, 'lib', 'notes.txt'), 'changed')
    expect(clearAfter(8).kept).toEqual([{ name: 'job', why: 'unsaved' }])
  },
)

it('deletes a code copy whose submodule is saved elsewhere too', () => {
  const files = ['-c', 'protocol.file.allow=always']
  const source = repository(join(root, 'source'))
  git(source, ...files, 'submodule', '--quiet', 'add', repository(join(root, 'lib')), 'lib')
  git(source, 'commit', '-qam', 'lib')
  const copy = clone(join(tmp, 'job'))
  git(copy, ...files, 'submodule', '--quiet', 'update', '--init')
  git(join(copy, 'lib'), 'remote', 'set-url', 'origin', 'https://example.invalid/lib.git')
  expect(clearAfter(8).cleared).toEqual(['job'])
})

it('does not lose the commits of a submodule in a worktree', () => {
  const lib = repository(join(root, 'elsewhere', 'lib'))
  const main = repository(join(root, 'elsewhere', 'main'))
  const files = ['-c', 'protocol.file.allow=always']
  git(main, ...files, 'submodule', '--quiet', 'add', lib, 'lib')
  git(main, 'commit', '-qm', 'lib')
  const tree = join(tmp, 'job')
  git(main, 'worktree', 'add', '-q', '-b', 'work', tree)
  git(tree, ...files, 'submodule', '--quiet', 'update', '--init')
  git(join(tree, 'lib'), 'switch', '-qc', 'fix')
  git(join(tree, 'lib'), 'commit', '-q', '--allow-empty', '-m', 'only here')
  git(tree, 'add', 'lib')
  git(tree, 'commit', '-qm', 'use it')
  expect(clearAfter(8).kept).toEqual([{ name: 'job', why: 'unsure' }])
})

it('keeps a main copy while a worktree elsewhere needs it, even one that is away', () => {
  const main = clone(join(tmp, 'main'))
  const tree = join(root, 'elsewhere', 'tree')
  mkdirSync(dirname(tree))
  git(main, 'worktree', 'add', '-q', '--detach', tree)
  expect(clearAfter(8).kept).toEqual([{ name: 'main', why: 'unsure' }])
  renameSync(tree, `${tree} away`)
  expect(clearAfter(8).kept).toEqual([{ name: 'main', why: 'unsure' }])
  renameSync(`${tree} away`, tree)
  git(main, 'worktree', 'remove', '--force', tree)
  expect(clearAfter(8).cleared).toEqual(['main'])
})
