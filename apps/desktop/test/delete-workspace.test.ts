import {
  chmodSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  realpathSync,
  renameSync,
  rmSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs'
import { hostname, tmpdir } from 'node:os'
import { basename, dirname, join, sep } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  deleteVerdict,
  deleteWorkspace,
  whereDeletedFoldersGo,
  type DeleteContext,
} from '../src/main/delete-workspace'
import { publishWorkspacePresence, whoIsOn } from '../src/main/one-host-gate'
import { pastedImagesRoot, saveSentFileStream } from '../src/main/runtime/pasted-image'
import { readWorkspaceList, rememberWorkspace } from '../src/main/workspaces'
import { deferred } from './helpers/test-timing'
import { aShortFolder } from './lib/a-short-folder'

/** File-system answers a test makes fail, or read as a disk without file ids, by path. */
const faked = vi.hoisted(() => ({
  readdir: new Map<string, string>(),
  lstat: new Map<string, string>(),
  noFileIds: new Set<string>(),
}))
vi.mock('node:fs/promises', async (importOriginal) => {
  const real = await importOriginal<typeof import('node:fs/promises')>()
  const failing = (call: 'readdir' | 'lstat', path: unknown) => {
    const code = faked[call].get(String(path))
    return code === undefined ? null : Object.assign(new Error(`${code}: fictional`), { code })
  }
  return {
    ...real,
    readdir: ((path: string, ...rest: never[]) =>
      failing('readdir', path) === null
        ? real.readdir(path, ...rest)
        : Promise.reject(failing('readdir', path))) as typeof real.readdir,
    lstat: ((path: string, ...rest: never[]) =>
      failing('lstat', path) === null
        ? real.lstat(path, ...rest)
        : Promise.reject(failing('lstat', path))) as typeof real.lstat,
  }
})
vi.mock('node:fs', async (importOriginal) => {
  const real = await importOriginal<typeof import('node:fs')>()
  return {
    ...real,
    statSync: ((path: string, options?: { bigint?: boolean }) => {
      const seen = real.statSync(path, options)
      if (seen === undefined || !faked.noFileIds.has(String(path))) return seen
      const none = options?.bigint === true ? { dev: 7n, ino: 0n } : { dev: 7, ino: 0 }
      return Object.assign(Object.create(Object.getPrototypeOf(seen) as object), seen, none)
    }) as typeof real.statSync,
  }
})
const roots: string[] = []
afterEach(() => {
  for (const root of roots.splice(0)) {
    // ⚑ A folder a test locked is opened again first, so the throwaway tree can go.
    rmSync(root, { recursive: true, force: true })
  }
})

/** A throwaway root, by its real path (macOS's temporary folder is a link). */
function aRoot(): string {
  const made = realpathSync(mkdtempSync(join(tmpdir(), 'brobot-del-')))
  roots.push(made)
  return made
}

/** A workspace as a launch leaves it: BroBot's files and its browser's. */
function aWorkspace(parent: string, name: string): string {
  const folder = join(parent, name)
  mkdirSync(join(folder, 'provider-homes', 'default', 'brobot', 'claude'), { recursive: true })
  mkdirSync(join(folder, 'brobot-workspace'), { recursive: true })
  mkdirSync(join(folder, 'Cache'), { recursive: true })
  writeFileSync(join(folder, 'brobot2.sqlite'), 'x'.repeat(100))
  writeFileSync(join(folder, 'provider-homes', 'default', 'brobot', 'claude', 'a.json'), '{}')
  writeFileSync(join(folder, 'brobot-workspace', 'CLAUDE.md'), 'hello')
  writeFileSync(join(folder, 'Cache', 'data_0'), 'y'.repeat(50))
  writeFileSync(join(folder, 'Local State'), '{}')
  writeFileSync(join(folder, 'workspace.json'), '{"name":"Try"}')
  return folder
}

/** A workspace made and never started: its name, and no sign of a workspace above or in it. */
function aNeverStarted(parent: string, name: string): string {
  const folder = join(parent, name)
  mkdirSync(folder, { recursive: true })
  writeFileSync(join(folder, 'workspace.json'), '{"name":"Never"}')
  return folder
}

/** The facts a delete is checked against — all of them throwaway. */
function aContext(root: string, listed: readonly string[], more: Partial<DeleteContext> = {}) {
  const thisOne = join(root, 'this')
  const defaultFolder = join(root, 'default')
  for (const one of [thisOne, defaultFolder]) {
    if (!existsSync(one)) aWorkspace(root, basename(one))
  }
  for (const one of ['home', 'cwd']) mkdirSync(join(root, one), { recursive: true })
  const context: DeleteContext = {
    listed: [defaultFolder, thisOne, ...listed],
    thisOne,
    defaultFolder,
    home: join(root, 'home'),
    env: {},
    cwd: join(root, 'cwd'),
    platform: process.platform,
    ask: async () => 'closed',
    outOfReach: () => null,
    ...more,
  }
  return context
}

/** A Trash of the test's own: what it was handed, moved into it. */
function aTrash(root: string) {
  const bin = join(root, 'trash')
  mkdirSync(bin, { recursive: true })
  const taken: string[] = []
  return {
    taken,
    trash: async (folder: string) => {
      taken.push(folder)
      // ⛔ Only the test's own throwaway root is ever moved — a mutation run included (W4.167).
      const plain = folder.startsWith('/System/Volumes/Data/')
        ? folder.slice('/System/Volumes/Data'.length)
        : folder
      if (!plain.startsWith(`${root}${sep}`)) {
        throw new Error(`the test's Trash was handed a folder outside its root: ${folder}`)
      }
      renameSync(folder, join(bin, `${String(taken.length)}-${basename(folder)}`))
    },
  }
}

const refusalOf = async (asked: string, context: DeleteContext): Promise<string> => {
  const verdict = await deleteVerdict(asked, context)
  return verdict.ok ? '(may be deleted)' : verdict.refusal
}

describe('§1 · every refusal, in words', () => {
  it('⛔ a folder not in the list', async () => {
    const root = aRoot()
    const stray = aWorkspace(root, 'stray')
    expect(await refusalOf(stray, aContext(root, []))).toBe(
      `This folder is not in the list of workspaces: ${stray}`,
    )
  })

  it('⛔ the workspace this window runs on — however it is spelled; the Default one may be deleted like any other', async () => {
    const root = aRoot()
    const context = aContext(root, [])
    expect(await refusalOf(context.thisOne, context)).toBe(
      'This is the workspace this window runs on.',
    )
    // ⚑ …named first, listed or not: a hidden launch lists none.
    const unlisted = { ...context, listed: [] }
    expect(await refusalOf(context.thisOne, unlisted)).toBe(
      'This is the workspace this window runs on.',
    )
    // ⚑ The Default workspace is not refused: listed, it may be deleted, and so may a link to it.
    expect(await refusalOf(context.defaultFolder, context)).toBe('(may be deleted)')
    const link = join(root, 'link-to-default')
    symlinkSync(context.defaultFolder, link)
    expect(await refusalOf(link, aContext(root, [link]))).toBe('(may be deleted)')
  })

  it('⛔ an open one: its gate answers', async () => {
    const root = aRoot()
    const open = aWorkspace(root, 'open')
    expect(await refusalOf(open, aContext(root, [open], { ask: async () => 'open' }))).toBe(
      'This workspace is open. Quit it first, then delete it.',
    )
    // ⚑ The real gate, held here as a running BroBot holds it. Were the folder too long for it,
    // the gate would be in a folder the test owns, never the home's.
    const gates = { folder: join(aShortFolder(roots), 'g') }
    const letGo = await publishWorkspacePresence(open, process.platform, gates)
    try {
      const context = aContext(root, [open], {
        ask: (one) => whoIsOn(one, process.platform, gates),
      })
      expect(await refusalOf(open, context)).toBe(
        'This workspace is open. Quit it first, then delete it.',
      )
    } finally {
      await letGo()
    }
  })

  it.skipIf(process.platform === 'win32')(
    '⚑ a gate that cannot say: Chromium’s lock decides, and one that is not a lock leaves it to the gate',
    async () => {
      const root = aRoot()
      const unclear = aWorkspace(root, 'unclear')
      const asUnclear = aContext(root, [unclear], { ask: async () => 'unknown' })
      // No lock: nothing runs on it.
      expect((await deleteVerdict(unclear, asUnclear)).ok).toBe(true)
      // A lock naming a process alive on this computer — this one.
      symlinkSync(`${hostname()}-${String(process.pid)}`, join(unclear, 'SingletonLock'))
      expect(await refusalOf(unclear, asUnclear)).toBe(
        'This workspace is open. Quit it first, then delete it.',
      )
      // ⛔ A gate that says closed is not proof — the gate fails open: a live lock still refuses.
      const asClosed = aContext(root, [unclear], { ask: async () => 'closed' })
      expect(await refusalOf(unclear, asClosed)).toBe(
        'This workspace is open. Quit it first, then delete it.',
      )
      // A lock that is not one (a copy that made the link a file) says nothing: the gate decides.
      unlinkSync(join(unclear, 'SingletonLock'))
      writeFileSync(join(unclear, 'SingletonLock'), '')
      expect((await deleteVerdict(unclear, asClosed)).ok).toBe(true)
      expect(await refusalOf(unclear, asUnclear)).toBe(
        'BroCrew cannot tell whether this workspace is open. Quit it if it is, then try again.',
      )
      // A gate that cannot say, and no lock at all: nothing runs on it.
      unlinkSync(join(unclear, 'SingletonLock'))
      expect((await deleteVerdict(unclear, asUnclear)).ok).toBe(true)
    },
  )

  it('⛔ a listed folder that is gone: removed from the list instead', async () => {
    const root = aRoot()
    const gone = join(root, 'gone')
    expect(await refusalOf(gone, aContext(root, [gone]))).toBe(
      `Not found — ${gone}. Remove it from the list instead.`,
    )
  })

  it('⛔ a folder that holds nothing of BroCrew’s; ⚑ one that holds more than BroCrew’s may go', async () => {
    const root = aRoot()
    const mixed = aWorkspace(root, 'mixed')
    writeFileSync(join(mixed, 'letter.txt'), 'dear')
    writeFileSync(join(mixed, '.updaterId'), 'an id')
    mkdirSync(join(mixed, 'Photos'))
    expect((await deleteVerdict(mixed, aContext(root, [mixed]))).ok).toBe(true)
    const empty = join(root, 'empty')
    mkdirSync(empty)
    writeFileSync(join(empty, '.DS_Store'), '')
    expect(await refusalOf(empty, aContext(root, [empty]))).toBe(
      'This folder holds nothing of BroCrew’s. Remove it from the list instead.',
    )
    // ⚑ One made and never started holds its name only: it is BroBot's, and may go.
    const named = join(root, 'named')
    mkdirSync(named)
    writeFileSync(join(named, 'workspace.json'), '{"name":"Never"}')
    expect((await deleteVerdict(named, aContext(root, [named]))).ok).toBe(true)
  })

  it('⛔ a folder that holds another workspace, or is inside one', async () => {
    const root = aRoot()
    // A folder below it with a sign of a workspace.
    const outer = aWorkspace(root, 'outer')
    const nested = join(outer, 'brobot-workspace', 'projects', 'old')
    mkdirSync(nested, { recursive: true })
    writeFileSync(join(nested, 'brobot2.sqlite'), '')
    expect(await refusalOf(outer, aContext(root, [outer]))).toBe(
      `This folder holds another workspace: ${nested}`,
    )
    // A listed one inside it, and it inside a listed one — by spelling, no listed folder read.
    const holder = aWorkspace(root, 'holder')
    const inner = aWorkspace(join(holder, 'brobot-workspace'), 'inner')
    expect(await refusalOf(holder, aContext(root, [holder, inner]))).toBe(
      `This folder holds the workspace ${inner}.`,
    )
    expect(await refusalOf(inner, aContext(root, [holder, inner]))).toBe(
      `This folder is inside the workspace ${holder}.`,
    )
    // The Default workspace inside it — by what the folders are, before any spelling is read.
    const around = aWorkspace(root, 'around')
    const inside = aWorkspace(around, 'desktop')
    expect(
      await refusalOf(
        around,
        aContext(root, [around], { defaultFolder: inside, listed: [around] }),
      ),
    ).toBe(`This folder holds the Default workspace: ${inside}`)
  })

  it('🔴 W4.155 · a workspace the list holds only by a link: inside it or around it, by where it is', async () => {
    const root = aRoot()
    // ⚑ Farah's case: `real/brobot-workspace/inner`, with only `link → real` listed.
    const outer = aWorkspace(root, 'real')
    const link = join(root, 'link')
    symlinkSync(outer, link)
    const inner = aWorkspace(join(outer, 'brobot-workspace'), 'inner')
    expect(await refusalOf(inner, aContext(root, [link, inner]))).toBe(
      `This folder is inside the workspace ${link}.`,
    )
    const { taken, trash } = aTrash(root)
    const answer = await deleteWorkspace(inner, {
      ...aContext(root, [link, inner]),
      trash,
      listFile: join(root, 'workspaces.json'),
      now: 2,
    })
    expect(answer).toEqual({
      deleted: false,
      refusal: `This folder is inside the workspace ${link}.`,
    })
    expect(taken).toEqual([])
    expect(existsSync(join(inner, 'brobot2.sqlite'))).toBe(true)
    // ⚑ …and where no sign above says so — an outer one made and never started — only where the
    // listed folder IS can.
    const never = aNeverStarted(root, 'never')
    const neverLink = join(root, 'never-link')
    symlinkSync(never, neverLink)
    const below = aWorkspace(join(never, 'notes'), 'below')
    expect(await refusalOf(below, aContext(root, [neverLink, below]))).toBe(
      `This folder is inside the workspace ${neverLink}.`,
    )
    // Around it: the list reaches a workspace inside this one only by a link.
    const around = aWorkspace(root, 'around')
    const held = aNeverStarted(join(around, 'brobot-workspace'), 'held')
    const heldLink = join(root, 'held-link')
    symlinkSync(held, heldLink)
    expect(await refusalOf(around, aContext(root, [around, heldLink]))).toBe(
      `This folder holds the workspace ${heldLink}.`,
    )
  })

  it('🔴 W4.155 · a workspace listed by a link that leads into another one', async () => {
    const root = aRoot()
    const outer = aNeverStarted(root, 'outer')
    const outerLink = join(root, 'outer-link')
    symlinkSync(outer, outerLink)
    const inner = aWorkspace(join(outer, 'notes'), 'inner')
    const innerLink = join(root, 'inner-link')
    symlinkSync(inner, innerLink)
    // Both listed only by links.
    expect(await refusalOf(innerLink, aContext(root, [outerLink, innerLink]))).toBe(
      `This folder is inside the workspace ${outerLink}.`,
    )
    // …and the outer one by its own path.
    expect(await refusalOf(innerLink, aContext(root, [outer, innerLink]))).toBe(
      `This folder is inside the workspace ${outer}.`,
    )
  })

  it('⛔ inside a workspace the list does not hold at all: a sign above it says so', async () => {
    const root = aRoot()
    const outer = aWorkspace(root, 'outer')
    const inner = aWorkspace(join(outer, 'brobot-workspace'), 'inner')
    expect(await refusalOf(inner, aContext(root, [inner]))).toBe(
      `This folder is inside the workspace ${outer}.`,
    )
  })

  it('⚑ a listed folder that is gone, or one BroCrew cannot reach, blocks nothing (card 1647)', async () => {
    const root = aRoot()
    const target = aWorkspace(root, 'target')
    expect((await deleteVerdict(target, aContext(root, [join(root, 'gone'), target]))).ok).toBe(
      true,
    )
    // ⚑ Nor does one that leads to no folder: a link loop.
    symlinkSync(join(root, 'loop-b'), join(root, 'loop-a'))
    symlinkSync(join(root, 'loop-a'), join(root, 'loop-b'))
    expect((await deleteVerdict(target, aContext(root, [join(root, 'loop-a'), target]))).ok).toBe(
      true,
    )
    if (process.platform === 'win32' || process.getuid?.() === 0) return
    const locked = join(root, 'locked')
    mkdirSync(join(locked, 'w'), { recursive: true })
    chmodSync(locked, 0o000)
    try {
      expect((await deleteVerdict(target, aContext(root, [join(locked, 'w'), target]))).ok).toBe(
        true,
      )
    } finally {
      chmodSync(locked, 0o700)
    }
  })

  it.skipIf(process.platform !== 'darwin' || !existsSync('/System/Volumes/Data/private'))(
    '🔴 W4.155 · by macOS’s Data-volume spelling, either way round',
    async () => {
      const root = aRoot()
      const outer = aNeverStarted(root, 'outer')
      const inner = aWorkspace(join(outer, 'notes'), 'inner')
      const outerSpelled = `/System/Volumes/Data${outer}`
      const innerSpelled = `/System/Volumes/Data${inner}`
      expect(await refusalOf(inner, aContext(root, [outerSpelled, inner]))).toBe(
        `This folder is inside the workspace ${outerSpelled}.`,
      )
      expect(await refusalOf(innerSpelled, aContext(root, [outer, innerSpelled]))).toBe(
        `This folder is inside the workspace ${outer}.`,
      )
      expect(await refusalOf(outer, aContext(root, [outer, innerSpelled]))).toBe(
        `This folder holds the workspace ${innerSpelled}.`,
      )
    },
  )

  it('⛔ a home, a provider’s own folder, or what holds one — by the reset’s own anchor', async () => {
    const root = aRoot()
    const context = aContext(root, [])
    const home = context.home
    aWorkspace(dirname(home), basename(home))
    expect(await refusalOf(home, { ...context, listed: [home] })).toBe(
      'This folder is your home folder.',
    )
    expect(await refusalOf(root, { ...context, listed: [root] })).toBe(
      `This folder holds your home folder (${home}).`,
    )
    const inClaude = aWorkspace(join(home, '.claude'), 'w')
    expect(await refusalOf(inClaude, { ...context, listed: [inClaude] })).toBe(
      `This folder is inside Claude’s own folder (${join(home, '.claude')}).`,
    )
    // ⚑ A provider folder this environment redirects to — a scratch one.
    const redirected = join(root, 'redirected')
    const inRedirected = aWorkspace(redirected, 'w')
    expect(
      await refusalOf(inRedirected, {
        ...context,
        env: { CLAUDE_CONFIG_DIR: redirected },
        listed: [inRedirected],
      }),
    ).toBe(`This folder is inside the folder Claude is set to keep its files in (${redirected}).`)
    // ⚑ The directory this app runs from.
    aWorkspace(dirname(context.cwd), basename(context.cwd))
    expect(await refusalOf(context.cwd, { ...context, listed: [context.cwd] })).toBe(
      'This folder is, or holds, the folder BroCrew runs from.',
    )
  })

  it.skipIf(process.platform !== 'darwin' || !existsSync('/System/Volumes/Data/private'))(
    '⛔ a home by macOS’s Data-volume spelling is still a home',
    async () => {
      const root = aRoot()
      const context = aContext(root, [])
      aWorkspace(dirname(context.home), basename(context.home))
      const spelled = `/System/Volumes/Data${context.home}`
      expect(await refusalOf(spelled, { ...context, listed: [spelled] })).toBe(
        'This folder is your home folder.',
      )
    },
  )

  it('⛔ a hidden launch’s folder out of its reach', async () => {
    const root = aRoot()
    const away = aWorkspace(root, 'away')
    expect(
      await refusalOf(away, aContext(root, [away], { outOfReach: () => 'Not this one.' })),
    ).toBe('Not this one.')
  })

  it('⛔ a part that fails to read for another reason refuses: it could hold a workspace or another disk (card 1647)', async () => {
    const root = aRoot()
    const folder = aWorkspace(root, 'flaky')
    const part = join(folder, 'brobot-workspace', 'projects')
    mkdirSync(part)
    faked.readdir.set(part, 'EIO')
    try {
      expect(await refusalOf(folder, aContext(root, [folder]))).toBe(
        `BroCrew cannot read part of this folder: ${part}`,
      )
    } finally {
      faked.readdir.clear()
    }
    faked.lstat.set(part, 'ETIMEDOUT')
    try {
      expect(await refusalOf(folder, aContext(root, [folder]))).toBe(
        `BroCrew cannot read part of this folder: ${part}`,
      )
    } finally {
      faked.lstat.clear()
    }
  })

  it('⚑ on a disk without file ids, deleting one workspace leaves the others on the list (card 1647)', async () => {
    const root = aRoot()
    const one = aWorkspace(root, 'one')
    const two = aWorkspace(root, 'two')
    const context = aContext(root, [one, two])
    const listFile = join(root, 'workspaces.json')
    for (const folder of [context.defaultFolder, context.thisOne, one, two])
      rememberWorkspace(listFile, folder, 1)
    faked.noFileIds.add(one)
    faked.noFileIds.add(two)
    try {
      const { taken, trash } = aTrash(root)
      expect(await deleteWorkspace(one, { ...context, trash, listFile, now: 2 })).toMatchObject({
        deleted: true,
      })
      expect(taken).toEqual([one])
      expect(readWorkspaceList(listFile).map((row) => row.path)).toContain(two)
    } finally {
      faked.noFileIds.clear()
    }
  })

  it.skipIf(process.platform === 'win32' || process.getuid?.() === 0)(
    '⚑ a part it cannot read goes with the rest (card 1647)',
    async () => {
      const root = aRoot()
      const locked = aWorkspace(root, 'locked')
      const part = join(locked, 'brobot-workspace', 'private')
      mkdirSync(part)
      chmodSync(part, 0o000)
      try {
        expect((await deleteVerdict(locked, aContext(root, [locked]))).ok).toBe(true)
      } finally {
        chmodSync(part, 0o700)
      }
    },
  )
})

describe('§2 · a delete: the Trash, and the row off the list', () => {
  it('🔴 the folder and its pasted pictures to the Trash, its row off the list, and what it held said first', async () => {
    const root = aRoot()
    const doomed = aWorkspace(root, 'Try')
    const pasted = pastedImagesRoot(doomed)
    mkdirSync(pasted)
    writeFileSync(join(pasted, `pasted-${'a'.repeat(32)}.png`), 'png')
    const listFile = join(root, 'workspaces.json')
    const context = aContext(root, [doomed])
    for (const one of context.listed) rememberWorkspace(listFile, one, 1)

    expect(await deleteVerdict(doomed, context)).toEqual({
      ok: true,
      path: doomed,
      // ⚑ Its pasted picture's three bytes and one file included.
      bytes: 100 + 2 + 5 + 50 + 2 + 14 + 3,
      files: 7,
      workingFiles: 0,
      exports: 0,
      pastedImages: pasted,
      warning: null,
    })
    const { taken, trash } = aTrash(root)
    const answer = await deleteWorkspace(doomed, { ...context, trash, listFile, now: 2 })
    expect(answer).toEqual({ deleted: true, trashed: [doomed, pasted], warning: null })
    expect(taken).toEqual([doomed, pasted])
    expect(existsSync(doomed) || existsSync(pasted)).toBe(false)
    expect(readWorkspaceList(listFile).map((one) => one.path)).toEqual([
      context.thisOne,
      context.defaultFolder,
    ])
  })

  it('⚑ the confirmation is told what the person’s conversations made, and the exports', async () => {
    const root = aRoot()
    const used = aWorkspace(root, 'used')
    writeFileSync(join(used, 'brobot-workspace', 'AGENTS.md'), 'hi')
    mkdirSync(join(used, 'brobot-workspace', 'notes'))
    writeFileSync(join(used, 'brobot-workspace', 'notes', 'plan.md'), 'plan')
    writeFileSync(join(used, 'brobot-workspace', 'draft.txt'), 'draft')
    mkdirSync(join(used, 'exports'))
    writeFileSync(join(used, 'exports', 'a.brobot-session.json'), '{}')
    const verdict = await deleteVerdict(used, aContext(root, [used]))
    expect(verdict).toMatchObject({ ok: true, workingFiles: 2, exports: 1 })
  })

  it('⚑ on a data root with no old workspace, it counts what conversations made in profile homes', async () => {
    const root = aRoot()
    const used = aWorkspace(root, 'used')
    rmSync(join(used, 'brobot-workspace'), { recursive: true, force: true })
    const brobot = join(used, 'provider-homes', 'default', 'brobot')
    writeFileSync(join(brobot, 'plan.txt'), 'plan')
    mkdirSync(join(brobot, 'projects', 'site'), { recursive: true })
    writeFileSync(join(brobot, 'projects', 'site', 'index.html'), '<p>')
    // Its provider home's history and state are not work a conversation made.
    mkdirSync(join(brobot, 'codex', 'sessions'), { recursive: true })
    writeFileSync(join(brobot, 'codex', 'sessions', 'one.jsonl'), '{}')
    // …nor is a stray file where a profile folder would be.
    writeFileSync(join(used, 'provider-homes', 'default', '.DS_Store'), 'x')
    const verdict = await deleteVerdict(used, aContext(root, [used]))
    expect(verdict).toMatchObject({ ok: true, workingFiles: 2, exports: 0 })
  })

  it('a file sent as its contents goes to the Trash with the pasted pictures, counted', async () => {
    const root = aRoot()
    const doomed = aWorkspace(root, 'Try')
    const pasted = pastedImagesRoot(doomed)
    mkdirSync(join(pasted, 'f'.repeat(32)), { recursive: true })
    writeFileSync(join(pasted, `pasted-${'a'.repeat(32)}.png`), 'png')
    writeFileSync(join(pasted, 'f'.repeat(32), 'plan.pdf'), 'plan')
    const listFile = join(root, 'workspaces.json')
    const context = aContext(root, [doomed])
    for (const one of context.listed) rememberWorkspace(listFile, one, 1)
    expect(await deleteVerdict(doomed, context)).toMatchObject({
      ok: true,
      bytes: 100 + 2 + 5 + 50 + 2 + 14 + 3 + 4,
      files: 8,
      pastedImages: pasted,
      warning: null,
    })
    const { taken, trash } = aTrash(root)
    const answer = await deleteWorkspace(doomed, { ...context, trash, listFile, now: 2 })
    expect(answer).toEqual({ deleted: true, trashed: [doomed, pasted], warning: null })
    expect(taken).toEqual([doomed, pasted])
  })

  it('takes an interrupted upload left by a stopped app to the Trash with its workspace', async () => {
    const root = aRoot()
    const doomed = aWorkspace(root, 'Try')
    const pasted = pastedImagesRoot(doomed)
    const uploadRoot = join(root, 'receiving-attachments')
    const staged = deferred()
    const interrupted = deferred()
    async function* bytes() {
      yield Buffer.from('part')
      staged.resolve()
      await interrupted.promise
      throw new Error('fictional upload interruption')
    }

    const upload = saveSentFileStream(uploadRoot, { name: 'plan.pdf', bytes: bytes() }, root)
    try {
      await staged.promise
      // Capture what would be left if the app stopped before its cleanup could run.
      cpSync(uploadRoot, pasted, { recursive: true })
    } finally {
      interrupted.resolve()
      await upload
    }

    const context = aContext(root, [doomed])
    expect(await deleteVerdict(doomed, context)).toMatchObject({
      ok: true,
      bytes: 100 + 2 + 5 + 50 + 2 + 14 + 4,
      files: 7,
      pastedImages: pasted,
      warning: null,
    })
    const { taken, trash } = aTrash(root)
    expect(
      await deleteWorkspace(doomed, {
        ...context,
        trash,
        listFile: join(root, 'workspaces.json'),
        now: 2,
      }),
    ).toEqual({ deleted: true, trashed: [doomed, pasted], warning: null })
    expect(taken).toEqual([doomed, pasted])
  })

  it('⚑ a pasted pictures’ folder holding something else stays, and says so', async () => {
    const root = aRoot()
    const doomed = aWorkspace(root, 'Try')
    const pasted = pastedImagesRoot(doomed)
    mkdirSync(pasted)
    writeFileSync(join(pasted, 'holiday.png'), 'png')
    const context = aContext(root, [doomed])
    const { taken, trash } = aTrash(root)
    const answer = await deleteWorkspace(doomed, {
      ...context,
      trash,
      listFile: join(root, 'workspaces.json'),
      now: 2,
    })
    expect(answer).toEqual({
      deleted: true,
      trashed: [doomed],
      warning: `Its pasted pictures’ folder holds something else, so it stays: ${pasted}`,
    })
    expect(taken).toEqual([doomed])
    expect(existsSync(join(pasted, 'holiday.png'))).toBe(true)
  })

  it('⚑ the place a deleted folder goes is named as its system names it', () => {
    expect(whereDeletedFoldersGo('darwin')).toBe('the Trash')
    expect(whereDeletedFoldersGo('linux')).toBe('the Trash')
    expect(whereDeletedFoldersGo('win32')).toBe('the Recycle Bin')
  })

  it('⛔ a folder the Trash will not take stays where it is, and stays in the list', async () => {
    const root = aRoot()
    const kept = aWorkspace(root, 'kept')
    const listFile = join(root, 'workspaces.json')
    rememberWorkspace(listFile, kept, 1)
    const answer = await deleteWorkspace(kept, {
      ...aContext(root, [kept]),
      trash: async () => {
        throw new Error('this disk has no Trash')
      },
      listFile,
      now: 2,
    })
    expect(answer).toEqual({
      deleted: false,
      refusal: `BroCrew could not move this folder to ${whereDeletedFoldersGo(process.platform)}, so nothing was deleted: this disk has no Trash`,
    })
    expect(existsSync(join(kept, 'brobot2.sqlite'))).toBe(true)
    expect(readWorkspaceList(listFile).map((one) => one.path)).toContain(kept)
  })

  it('🔴 on Windows the same refusal names the Recycle Bin', async () => {
    const root = aRoot()
    const kept = aWorkspace(root, 'kept')
    const listFile = join(root, 'workspaces.json')
    rememberWorkspace(listFile, kept, 1)
    const answer = await deleteWorkspace(kept, {
      ...aContext(root, [kept], { platform: 'win32' }),
      trash: async () => {
        throw new Error('it is full')
      },
      listFile,
      now: 2,
    })
    expect(answer).toEqual({
      deleted: false,
      refusal:
        'BroCrew could not move this folder to the Recycle Bin, so nothing was deleted: it is full',
    })
  })

  it('⛔ the gate is asked again just before: one that opened since is not deleted', async () => {
    const root = aRoot()
    const racing = aWorkspace(root, 'racing')
    let asked = 0
    const { taken, trash } = aTrash(root)
    const answer = await deleteWorkspace(racing, {
      ...aContext(root, [racing], {
        ask: async () => {
          asked += 1
          return asked === 1 ? 'closed' : 'open'
        },
      }),
      trash,
      listFile: join(root, 'workspaces.json'),
      now: 2,
    })
    expect(answer).toEqual({
      deleted: false,
      refusal: 'This workspace is open. Quit it first, then delete it.',
    })
    expect(taken).toEqual([])
  })

  it('⚑ every row that is this folder by another spelling is asked if it is open, and leaves the list', async () => {
    const root = aRoot()
    const real = aWorkspace(root, 'real')
    const link = join(root, 'link')
    symlinkSync(real, link)
    const listFile = join(root, 'workspaces.json')
    rememberWorkspace(listFile, link, 1)
    rememberWorkspace(listFile, real, 2)
    // Open by the other spelling: the delete asks it too.
    const openByLink = aContext(root, [real, link], {
      ask: async (folder) => (folder === link ? 'open' : 'closed'),
    })
    expect(await refusalOf(real, openByLink)).toBe(
      'This workspace is open. Quit it first, then delete it.',
    )
    const { trash } = aTrash(root)
    const answer = await deleteWorkspace(real, {
      ...aContext(root, [real, link]),
      trash,
      listFile,
      now: 3,
    })
    expect(answer).toEqual({ deleted: true, trashed: [real], warning: null })
    expect(readWorkspaceList(listFile)).toEqual([])
  })

  it('🔴 a workspace the list reaches through a link: the folder goes, not just the link', async () => {
    const root = aRoot()
    const real = aWorkspace(root, 'real')
    const link = join(root, 'link')
    symlinkSync(real, link)
    const listFile = join(root, 'workspaces.json')
    // ⚑ Listed by both spellings: neither stays behind as a missing row.
    rememberWorkspace(listFile, real, 1)
    rememberWorkspace(listFile, link, 1)
    const { taken, trash } = aTrash(root)
    const answer = await deleteWorkspace(link, {
      ...aContext(root, [link]),
      trash,
      listFile,
      now: 2,
    })
    expect(answer).toEqual({ deleted: true, trashed: [real], warning: null })
    expect(taken).toEqual([real])
    expect(existsSync(real)).toBe(false)
    expect(readWorkspaceList(listFile)).toEqual([])
  })

  it.skipIf(process.platform !== 'darwin' || !existsSync('/System/Volumes/Data/private'))(
    '🔴 a workspace listed by macOS’s Data-volume spelling: that folder goes',
    async () => {
      const root = aRoot()
      const folder = aWorkspace(root, 'spelled')
      const spelled = `/System/Volumes/Data${folder}`
      const listFile = join(root, 'workspaces.json')
      rememberWorkspace(listFile, spelled, 1)
      const { taken, trash } = aTrash(root)
      const answer = await deleteWorkspace(spelled, {
        ...aContext(root, [spelled]),
        trash,
        listFile,
        now: 2,
      })
      expect(answer).toEqual({ deleted: true, trashed: [spelled], warning: null })
      expect(taken).toEqual([spelled])
      expect(existsSync(folder)).toBe(false)
      expect(readWorkspaceList(listFile)).toEqual([])
      // ⚑ …and asked for by the other spelling, it is the same listed folder.
      const again = aWorkspace(root, 'again')
      const asListed = `/System/Volumes/Data${again}`
      expect((await deleteVerdict(again, aContext(root, [asListed]))).ok).toBe(true)
    },
  )
})
