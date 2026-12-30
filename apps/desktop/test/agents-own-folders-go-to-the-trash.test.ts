import { execFileSync } from 'node:child_process'
import {
  appendFileSync,
  existsSync,
  linkSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  renameSync,
  statSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from 'node:fs'
import { rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import {
  checkOwnFolderForTrash,
  namesAnother,
  ownFolders,
  unsavedIn,
  type ConversationFolder,
} from '../src/main/storage/own-folders'
import {
  OwnFoldersInTheApp,
  type OwnFolderActions,
} from '../src/main/storage/own-folders-in-the-app'
import type { StorageRequest } from '../src/main/storage/service'
import { roomFrom } from '../src/main/storage/windows-bin'
import * as unsavedWork from '../src/main/temp-files/unsaved-work'
import { writeWithFolders as write } from './lib/write-with-folders'

let root: string
let roots: { providers: string; output: string }
let ada: string
beforeEach(() => {
  root = realpathSync.native(mkdtempSync(join(tmpdir(), 'own folders ')))
  roots = { providers: join(root, 'provider-homes'), output: join(root, 'worker-output') }
  ada = join(roots.providers, 'default', 'ada')
})
afterEach(async () => {
  await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 })
})

const talk = (cwd: string, over: Partial<ConversationFolder> = {}): ConversationFolder => ({
  id: 'one',
  profile: 'ada',
  cwd,
  running: false,
  ...over,
})
const names = (conversations: readonly ConversationFolder[] = []): string[] =>
  ownFolders(roots, conversations).map(({ path }) => basename(path))
const seen = (path: string, conversations: readonly ConversationFolder[] = []) =>
  ownFolders(roots, conversations).find((one) => one.path === path)!
const git = (at: string, ...args: string[]): string =>
  execFileSync(
    'git',
    ['-c', 'user.name=Mira', '-c', 'user.email=mira@example.invalid', '-C', at, ...args],
    { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] },
  ).trim()
/** A clone that reads as one of an address on another machine, with nothing of its own in it. */
function clone(at: string): string {
  const source = join(root, 'source')
  write(join(source, 'notes.txt'), 'first')
  git(source, 'init', '-q', '-b', 'main')
  git(source, 'add', '.')
  git(source, 'commit', '-qm', 'first')
  mkdirSync(dirname(at), { recursive: true })
  git(root, 'clone', '-q', source, at)
  git(at, 'remote', 'set-url', 'origin', 'https://example.invalid/notes.git')
  return at
}
const nothingOpen = (): readonly string[] => ['/elsewhere']
const stays = (path: string, open: () => readonly string[] | null = nothingOpen) =>
  checkOwnFolderForTrash(seen(path), null, [], open)

it('lists agents’ folders and earlier versions’ output, the largest first, with their agent', () => {
  write(join(ada, 'small', 'a.txt'), 'x')
  write(join(ada, 'large', 'deep', 'a.txt'), 'x'.repeat(500))
  write(join(ada, 'loose file.txt'), 'x'.repeat(900))
  write(join(roots.output, 'W7', 'result.txt'), 'x'.repeat(50))
  const at = new Date('2026-11-02T10:00:00Z')
  utimesSync(join(ada, 'small', 'a.txt'), at, at)
  const list = ownFolders(roots, [talk(join(roots.output, 'W7'), { id: 'w7', profile: 'theo' })])
  expect(list.map(({ path, bytes, profile }) => [basename(path), bytes, profile])).toEqual([
    ['large', 500, 'ada'],
    ['W7', 50, 'theo'],
    ['small', 1, 'ada'],
  ])
  expect(list[1]!.conversations).toEqual(['w7'])
})

it('never lists what BroCrew and the providers keep, nor a copy of a provider’s home', () => {
  for (const kept of ['claude', 'codex', 'opencode', 'Runbooks', '.claude', '.anything'])
    write(join(ada, kept, 'inside', 'a.txt'))
  write(join(ada, 'imported-home', 'codex', 'sessions', 'a.jsonl'))
  write(join(ada, 'old copy', 'auth.json'))
  // On a Mac a Claude home holds no sign-in, and a copy can lie anywhere.
  write(join(ada, 'claude-backup', 'projects', 'a.jsonl'))
  write(join(ada, 'claude-backup', '.claude.json'))
  write(join(ada, 'backups', 'november', 'mine', 'sessions', 'a.jsonl'))
  write(join(ada, 'backups', 'november', 'mine', 'installation_id'))
  // One that was brought over without its conversations, and one whose sign-in was taken out.
  for (const name of ['auth.json', 'installation_id', 'models_cache.json'])
    write(join(ada, 'moved', 'old one', name))
  for (const name of ['installation_id', 'models_cache.json']) write(join(ada, 'old two', name))
  for (const part of ['data', 'config', 'state', 'cache'])
    write(join(ada, 'third copy', part, 'opencode', 'a.json'))
  // A project's own settings for a provider are no home.
  write(join(ada, 'recipes-site', '.claude', 'settings.json'))
  // Nor is a project that shares some ordinary names with one.
  write(join(ada, 'recipes-site', 'projects', 'one.md'))
  write(join(ada, 'recipes-site', 'settings.json'))
  write(join(ada, 'recipes-site', 'server', 'sessions', 'one.md'))
  write(join(ada, 'recipes-site', 'server', 'config.toml'))
  expect(names()).toEqual(['recipes-site'])
})

it('lists no link, and none of what a linked home or output folder leads to', () => {
  const outside = join(root, 'somebody’s project')
  write(join(outside, 'inner', 'mine.txt'))
  mkdirSync(ada, { recursive: true })
  symlinkSync(outside, join(ada, 'leads out'), 'junction')
  symlinkSync(outside, join(roots.providers, 'default', 'theo'), 'junction')
  symlinkSync(outside, roots.output, 'junction')
  expect(names()).toEqual([])
})

it.runIf(process.platform === 'linux' && statSync('/dev/shm').dev !== statSync('/dev').dev)(
  'lists no disk that is mounted among the folders',
  () => {
    const list = ownFolders({ providers: join(root, 'none'), output: '/dev' }, [])
    expect(list.map((one) => basename(one.path))).not.toContain('shm')
    const mounted = { ...list[0]!, path: '/dev/shm', repositories: [] }
    expect(checkOwnFolderForTrash(mounted, null, [], nothingOpen)).toBe('refused')
  },
)

it('counts a file that has several names once', async () => {
  const file = write(join(ada, 'work', 'a.bin'), 'x'.repeat(3000))
  for (const name of ['b.bin', 'c.bin']) linkSync(file, join(ada, 'work', name))
  const folder = seen(join(ada, 'work'))
  expect(folder.bytes).toBe(3000)
  expect(checkOwnFolderForTrash(folder, null, [], nothingOpen)).toEqual({
    inTheBin: 9000,
  })
})

it('counts a link in a folder as no more than itself', () => {
  const outside = join(root, 'somebody’s project')
  write(join(outside, 'mine.txt'), 'x'.repeat(5000))
  write(join(ada, 'work', 'a.txt'), 'x')
  symlinkSync(outside, join(ada, 'work', 'link'), 'junction')
  expect(seen(join(ada, 'work')).bytes).toBeLessThan(1000)
})

it('leaves out a folder a running conversation works in, and names the resting ones', () => {
  write(join(ada, 'W1', 'a.txt'))
  write(join(ada, 'W2', 'sub', 'a.txt'))
  write(join(ada, 'beside', 'a.txt'))
  const list = ownFolders(roots, [
    talk(join(ada, 'W1', 'deeper'), { id: 'runs', running: true }),
    talk(join(ada, 'W2'), { id: 'newer' }),
    talk(join(ada, 'W2', 'sub'), { id: 'older' }),
    // Works in the agent's folder itself, beside all the others.
    talk(ada, { id: 'above', running: true }),
  ])
  expect(Object.fromEntries(list.map((one) => [basename(one.path), one.conversations]))).toEqual({
    W2: ['newer', 'older'],
    beside: [],
  })
})

it('sees through a link that a conversation’s folder was named by', () => {
  write(join(ada, 'work', 'a.txt'))
  symlinkSync(ada, join(root, 'short'), 'junction')
  expect(names([talk(join(root, 'short', 'work'), { running: true })])).toEqual([])
})

it('marks a copy of a project whose work is saved nowhere else', () => {
  const copy = clone(join(ada, 'copy'))
  expect(unsavedIn(seen(copy))).toBeNull()
  write(join(copy, 'new.txt'))
  expect(unsavedIn(seen(copy))).toBe('unsaved')
  write(join(ada, 'broken', '.git'), 'gitdir: nowhere')
  expect(unsavedIn(seen(join(ada, 'broken')))).toBe('unsure')
})

it('keeps a folder that is gone after it was listed', () => {
  const work = join(ada, 'work')
  write(join(work, 'a.txt'))
  const listed = seen(work)
  renameSync(work, join(root, 'moved'))
  expect(checkOwnFolderForTrash(listed, null, [], nothingOpen)).toBe('changed')
})

it('includes hidden files and still shows the latest change time', () => {
  const later = new Date('2036-01-01T00:00:00Z')
  utimesSync(write(join(ada, 'work', 'from an archive.txt')), later, later)
  write(join(ada, 'work', '._recording.mov'), 'x'.repeat(5000))
  write(join(ada, 'work', 'a.txt'), 'one')
  expect(seen(join(ada, 'work'))).toMatchObject({ bytes: 5008, changedAt: later.getTime() })
})

it('says of what Windows can’t move that it wasn’t moved, not that it is in use', () => {
  for (const [folder, file] of [
    ['job', 'nul'],
    ['aux', 'a.txt'],
    ['notes', 'end.'],
  ] as const) {
    if (process.platform === 'win32') break
    write(join(ada, folder, 'deep', file))
    const listed = seen(join(ada, folder))
    expect(checkOwnFolderForTrash(listed, null, [], nothingOpen, 'win32')).toBe('refused')
    expect(checkOwnFolderForTrash(listed, null, [], nothingOpen, 'darwin')).toEqual({
      inTheBin: 5,
    })
  }
})

it('keeps every folder below one whose name the list of open files writes in codes', () => {
  if (process.platform === 'win32') return
  roots = { ...roots, providers: join(root, 'with \\ in it', 'provider-homes') }
  const work = join(roots.providers, 'default', 'ada', 'work')
  write(join(work, 'a.txt'))
  expect(stays(work)).toBe('in-use')
})

it('asks for the open files after it has looked through the folder', () => {
  if (process.platform === 'win32') return
  const file = write(join(ada, 'work', 'a.txt'))
  const listed = seen(join(ada, 'work'))
  const open = vi.fn(() => [file])
  expect(checkOwnFolderForTrash(listed, null, [], open)).toBe('in-use')
  appendFileSync(file, 'more')
  expect(checkOwnFolderForTrash(listed, null, [], open)).toBe('in-use')
  expect(open).toHaveBeenCalledTimes(2)
})

it('knows the names Windows would take for another folder', () => {
  const names = ['notes', 'notes.', 'Plan', 'plan', 'work', 'end ']
  const taken = (platform: NodeJS.Platform) =>
    names.filter((name) => namesAnother(name, names, platform))
  expect(taken('win32')).toEqual(['notes', 'notes.', 'Plan', 'plan', 'end '])
  expect(taken('darwin')).toEqual([])
})

it.runIf(process.platform === 'win32')('lists no folder whose name Windows would mistake', () => {
  write(join(ada, 'work', 'a.txt'))
  for (const name of ['notes', 'notes.', 'end ']) mkdirSync(`${ada}\\${name}`)
  expect(names()).toEqual(['work'])
})

it('keeps a folder that became a link after it was listed', () => {
  write(join(ada, 'work', 'a.txt'))
  const listed = seen(join(ada, 'work'))
  renameSync(join(ada, 'work'), join(root, 'moved'))
  symlinkSync(join(root, 'moved'), join(ada, 'work'), 'junction')
  expect(checkOwnFolderForTrash(listed, null, [], nothingOpen)).toBe('changed')
})

it('keeps a folder a conversation started in, or in which something is open', () => {
  const work = join(ada, 'work')
  write(join(work, 'a.txt'))
  const running = [talk(work, { running: true })]
  expect(checkOwnFolderForTrash(seen(work), null, running, nothingOpen)).toBe('in-use')
  if (process.platform === 'win32') return
  expect(stays(work, () => [join(work, 'a.txt')])).toBe('in-use')
  expect(stays(work, () => [work])).toBe('in-use')
  expect(stays(work, () => null)).toBe('in-use')
  expect(stays(work, () => [join(ada, 'work-2', 'a.txt')])).toEqual({ inTheBin: 5 })
})

/** The app's side with the worker's answers given at once, and a Trash that is a folder. */
function app(over: Partial<OwnFolderActions> = {}) {
  const trashed: string[] = []
  const actions: OwnFolderActions = {
    conversations: () => [],
    trash: async (path) => {
      trashed.push(basename(path))
      mkdirSync(join(root, 'Trash'), { recursive: true })
      renameSync(path, join(root, 'Trash', basename(path)))
    },
    roomInTheTrash: async () => Infinity,
    ...over,
  }
  const ask = async (request: StorageRequest) => {
    const value =
      request.kind === 'own-folders'
        ? ownFolders(roots, request.conversations)
        : request.kind === 'unsaved-in-own-folders'
          ? request.folders.map(unsavedIn)
          : request.kind === 'check-own-folder-for-trash'
            ? checkOwnFolderForTrash(
                request.folder,
                request.unsaved,
                request.conversations,
                nothingOpen,
                actions.platform,
              )
            : null
    return { ok: true as const, value }
  }
  return { own: new OwnFoldersInTheApp(roots, actions), ask, trashed }
}
const path = (name: string): string => join(ada, name)
/** Lists the folders and asks about each, as the page does before anything can go. */
async function look({ own, ask }: Pick<ReturnType<typeof app>, 'own' | 'ask'>): Promise<void> {
  const list = await own.list(ask)
  if (list.ok)
    await own.check(
      list.folders.map(({ id }) => id),
      ask,
    )
}

it('moves what was picked, whole, and nothing else', async () => {
  for (const name of ['one', 'two', 'three']) write(join(path(name), 'deep', 'a.txt'), name)
  const { own, ask, trashed } = app()
  await look({ own, ask })
  expect(await own.trash([path('one'), path('three'), path('one')], ask)).toEqual({
    ok: true,
    stayed: { [path('one')]: null, [path('three')]: null },
  })
  expect(trashed).toEqual(['one', 'three'])
  expect(readFileSync(join(root, 'Trash', 'three', 'deep', 'a.txt'), 'utf8')).toBe('three')
  expect(existsSync(path('two'))).toBe(true)
})

it('names each folder by a place the page can show in the file manager', async () => {
  write(join(path('one'), 'a.txt'))
  write(join(roots.output, 'W7', 'a.txt'))
  const { own, ask } = app()
  const list = await own.list(ask)
  expect(list.ok && list.folders.map(({ location }) => location)).toEqual([
    { part: 'workspace', segments: ['provider-homes', 'default', 'ada', 'one'] },
    { part: 'agent-output', segments: ['W7'] },
  ])
})

it('moves no folder whose work was not asked about since it was listed', async () => {
  write(join(path('one'), 'a.txt'))
  const { own, ask, trashed } = app()
  await look({ own, ask })
  await own.list(ask)
  expect(await own.trash([path('one')], ask)).toEqual({
    ok: true,
    stayed: { [path('one')]: 'changed' },
  })
  expect(trashed).toEqual([])
})

it('keeps a second working copy whose work lost its other place after it was listed', async () => {
  const main = clone(join(root, 'main copy'))
  mkdirSync(ada, { recursive: true })
  git(main, 'worktree', 'add', '-q', '-b', 'side', path('side'))
  write(join(path('side'), 'new.txt'))
  git(path('side'), 'add', '.')
  git(path('side'), 'commit', '-qm', 'more')
  git(path('side'), 'checkout', '-q', '--detach')
  const { own, ask, trashed } = app()
  await look({ own, ask })
  // The branch that held it goes in the main copy, and no file in the folder changes.
  git(main, 'branch', '-q', '-D', 'side')
  expect(await own.trash([path('side')], ask)).toMatchObject({
    stayed: { [path('side')]: 'changed' },
  })
  expect(trashed).toEqual([])
})

it('moves a folder the person was told may have unsaved work, unless it surely has', async () => {
  const copy = clone(path('copy'))
  const { own, ask, trashed } = app()
  const noGit = async (request: StorageRequest) =>
    request.kind === 'unsaved-in-own-folders'
      ? { ok: false as const, error: 'limit' as const }
      : ask(request)
  await own.list(ask)
  expect(await own.check([copy], noGit)).toMatchObject({ ok: false })
  expect(await own.trash([copy], ask)).toEqual({ ok: true, stayed: { [copy]: null } })
  expect(trashed).toEqual(['copy'])

  renameSync(join(root, 'Trash', 'copy'), copy)
  write(join(copy, 'new.txt'))
  await own.list(ask)
  await own.check([copy], noGit)
  expect(await own.trash([copy], ask)).toEqual({ ok: true, stayed: { [copy]: 'changed' } })
})

it('refuses a folder that was not listed, and then moves none', async () => {
  write(join(path('one'), 'a.txt'))
  const { own, ask, trashed } = app()
  await look({ own, ask })
  for (const other of [root, ada, `${path('one')}/../one`, join(ada, 'claude'), 7, null])
    expect(await own.trash([path('one'), other], ask)).toMatchObject({ ok: false })
  expect(await own.trash('everything', ask)).toMatchObject({ ok: false })
  expect(trashed).toEqual([])
})

it('moves the current contents of a folder edited after listing', async () => {
  const folder = path('work')
  const file = write(join(folder, 'a.txt'), 'before')
  const { own, ask, trashed } = app()
  await look({ own, ask })
  writeFileSync(file, 'after')
  write(join(folder, 'new.txt'), 'new')

  expect(await own.trash([folder], ask)).toEqual({ ok: true, stayed: { [folder]: null } })
  expect(trashed).toEqual(['work'])
  const inTrash = join(root, 'Trash', 'work')
  expect(readFileSync(join(inTrash, 'a.txt'), 'utf8')).toBe('after')
  expect(readFileSync(join(inTrash, 'new.txt'), 'utf8')).toBe('new')
})

it('keeps a folder when a repository with unsaved work was added after confirmation', async () => {
  const folder = path('work')
  write(join(folder, 'a.txt'))
  const { own, ask, trashed } = app()
  await look({ own, ask })
  const added = clone(join(folder, 'nested'))
  const unsaved = write(join(added, 'new.txt'), 'only here')

  expect(await own.trash([folder], ask)).toEqual({ ok: true, stayed: { [folder]: 'changed' } })
  expect(trashed).toEqual([])
  expect(readFileSync(unsaved, 'utf8')).toBe('only here')
})

it('keeps even an empty folder when Windows reports no room in the Recycle Bin', async () => {
  const folder = path('work')
  const file = write(join(folder, 'empty.txt'), '')
  const { own, ask, trashed } = app({ platform: 'win32', roomInTheTrash: async () => 0 })
  await look({ own, ask })

  expect(await own.trash([folder], ask)).toEqual({ ok: true, stayed: { [folder]: 'no-room' } })
  expect(trashed).toEqual([])
  expect(readFileSync(file, 'utf8')).toBe('')
})

it('keeps a folder that grew beyond the room in the Recycle Bin', async () => {
  const folder = path('work')
  const file = write(join(folder, 'a.bin'), 'x')
  const { own, ask, trashed } = app({ platform: 'win32', roomInTheTrash: async () => 4 })
  await look({ own, ask })
  writeFileSync(file, 'larger')

  expect(await own.trash([folder], ask)).toEqual({ ok: true, stayed: { [folder]: 'no-room' } })
  expect(trashed).toEqual([])
  expect(readFileSync(file, 'utf8')).toBe('larger')
})

it('counts growth during the Git check against the room in the Recycle Bin', async () => {
  const folder = path('work')
  clone(join(folder, 'nested'))
  const file = write(join(folder, 'export.bin'), 'x')
  const current = checkOwnFolderForTrash(seen(folder), null, [], nothingOpen, 'win32')
  if (typeof current === 'string') throw new Error(`Unexpected refusal: ${current}`)
  const { own, ask, trashed } = app({
    platform: 'win32',
    roomInTheTrash: async () => current.inTheBin,
  })
  await look({ own, ask })

  const check = unsavedWork.unsavedWorkInAny
  const inspect = vi.spyOn(unsavedWork, 'unsavedWorkInAny').mockImplementation((...args) => {
    const result = check(...args)
    writeFileSync(file, 'the completed export')
    return result
  })
  try {
    expect(await own.trash([folder], ask)).toEqual({ ok: true, stayed: { [folder]: 'no-room' } })
    expect(inspect).toHaveBeenCalledTimes(1)
    expect(trashed).toEqual([])
    expect(readFileSync(file, 'utf8')).toBe('the completed export')
  } finally {
    inspect.mockRestore()
  }
})

it('reads the room in the Trash anew just before each folder goes', async () => {
  for (const [name, size] of [
    ['one', 60],
    ['two', 50],
    ['three', 30],
  ] as const)
    write(join(path(name), 'a.bin'), 'x'.repeat(size))
  // What the first look finds free is gone when the person throws something away meanwhile.
  const room = new Map([
    ['one', 60],
    ['two', 49],
    ['three', 49],
  ])
  const { own, ask, trashed } = app({
    roomInTheTrash: async (one) => room.get(basename(one)) ?? 0,
  })
  await look({ own, ask })
  expect(await own.trash(['one', 'two', 'three'].map(path), ask)).toEqual({
    ok: true,
    stayed: { [path('one')]: null, [path('two')]: 'no-room', [path('three')]: null },
  })
  expect(trashed).toEqual(['one', 'three'])
})

it('keeps a folder in which a conversation started while it was looked through', async () => {
  write(join(path('one'), 'a.txt'))
  let started = false
  const { own, ask, trashed } = app({
    conversations: () => [talk(join(path('one'), 'deep'), { running: started })],
  })
  await look({ own, ask })
  const meanwhile = async (request: StorageRequest) => {
    const answer = await ask(request)
    started = request.kind === 'check-own-folder-for-trash'
    return answer
  }
  expect(await own.trash([path('one')], meanwhile)).toEqual({
    ok: true,
    stayed: { [path('one')]: 'in-use' },
  })
  expect(trashed).toEqual([])
})

it('never deletes what the system won’t move, and says so', async () => {
  write(join(path('one'), 'a.txt'))
  const trash = async () => {
    throw new Error('refused')
  }
  for (const platform of new Set<NodeJS.Platform>([process.platform, 'win32'])) {
    const why = platform === 'win32' ? 'in-use' : 'refused'
    const { own, ask } = app({ trash, platform })
    await look({ own, ask })
    expect(await own.trash([path('one')], ask)).toEqual({
      ok: true,
      stayed: { [path('one')]: why },
    })
    expect(readFileSync(join(path('one'), 'a.txt'), 'utf8')).toBe('words')
  }
  const { own, ask } = app({ trash: async () => {} })
  await look({ own, ask })
  expect(await own.trash([path('one')], ask)).toMatchObject({
    stayed: { [path('one')]: 'refused' },
  })
})

it('goes on with what was picked when the list is read again meanwhile', async () => {
  for (const name of ['one', 'two']) write(join(path(name), 'a.txt'))
  const { own, ask, trashed } = app()
  await look({ own, ask })
  const meanwhile = async (request: StorageRequest) => {
    if (request.kind === 'check-own-folder-for-trash') await own.list(ask)
    return ask(request)
  }
  expect(await own.trash(['one', 'two'].map(path), meanwhile)).toMatchObject({
    stayed: { [path('one')]: null, [path('two')]: null },
  })
  expect(trashed).toEqual(['one', 'two'])
})

it('says of each folder what became of it, even when something fails on the way', async () => {
  for (const name of ['one', 'two', 'three']) write(join(path(name), 'a.txt'))
  const { own, ask, trashed } = app({
    roomInTheTrash: async (one) => {
      if (basename(one) === 'two') throw new Error('no answer')
      return Infinity
    },
  })
  await look({ own, ask })
  expect(await own.trash(['one', 'two', 'three'].map(path), ask)).toEqual({
    ok: true,
    stayed: { [path('one')]: null, [path('two')]: 'refused', [path('three')]: null },
  })
  expect(trashed).toEqual(['one', 'three'])
})

it('keeps a folder when nobody could say that it is not in use', async () => {
  write(join(path('one'), 'a.txt'))
  const { own, ask, trashed } = app()
  await look({ own, ask })
  const late = async () => ({ ok: false as const, error: 'limit' as const })
  expect(await own.trash([path('one')], late)).toEqual({
    ok: true,
    stayed: { [path('one')]: 'in-use' },
  })
  expect(trashed).toEqual([])
})

it('keeps the main copy’s record of a second working copy, so it works again when put back', async () => {
  const main = clone(join(root, 'main copy'))
  mkdirSync(ada, { recursive: true })
  git(main, 'worktree', 'add', '-q', '-b', 'side', path('side'))
  const { own, ask } = app()
  await look({ own, ask })
  expect(await own.check([path('side')], ask)).toEqual({
    ok: true,
    unsaved: { [path('side')]: null },
  })
  await own.trash([path('side')], ask)
  expect(existsSync(path('side'))).toBe(false)
  renameSync(join(root, 'Trash', 'side'), path('side'))
  expect(git(path('side'), 'status', '--porcelain', '--branch')).toBe('## side')
})

it('reads the room in the Recycle Bin, and none where Windows says too little', () => {
  const MB = 1024 * 1024
  expect(roomFrom('20 0 5242880\r\n')).toBe(14 * MB)
  expect(roomFrom('20  0')).toBe(19 * MB)
  expect(roomFrom('20 0 99999999')).toBe(0)
  for (const answer of ['50000 1 0', ' 0 5', '', 'Get-Volume : no such drive']) {
    expect(roomFrom(answer)).toBe(0)
  }
})
