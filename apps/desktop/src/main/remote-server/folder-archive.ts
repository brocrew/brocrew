import {
  lstat,
  mkdir,
  mkdtemp,
  opendir,
  rename,
  rm,
  symlink,
  link,
  writeFile,
} from 'node:fs/promises'
import { isAbsolute, join, posix, win32 } from 'node:path'
import { create, extract, type ReadEntry } from 'tar'

export interface OmittedEntries {
  readonly count: number
  readonly names: readonly string[]
}

function omissions() {
  let count = 0
  const names: string[] = []
  return {
    add(path: string) {
      count++
      if (names.length < 3) names.push(path)
    },
    result: (): OmittedEntries => ({ count, names }),
  }
}

export interface FolderSize {
  readonly files: number
  readonly bytes: number
}

/** The size shown before copying. A symlink never adds its target's bytes. */
export async function folderSize(source: string): Promise<FolderSize> {
  const pending = [source]
  let files = 0
  let bytes = 0
  while (pending.length > 0) {
    const folder = pending.pop()!
    for await (const entry of await opendir(folder)) {
      const path = join(folder, entry.name)
      if (entry.isDirectory()) pending.push(path)
      else if (entry.isFile()) {
        const found = await lstat(path)
        if (!found.isFile()) continue
        files++
        bytes += found.size
      }
    }
  }
  return { files, bytes }
}

/** One uncompressed PAX archive on disk. Links travel as links, without reading their targets. */
export async function packFolder(source: string, archive: string): Promise<OmittedEntries> {
  if (!(await lstat(source)).isDirectory())
    throw new Error('The selected path is no longer a folder.')
  const skipped = omissions()
  await create(
    {
      cwd: source,
      file: archive,
      portable: true,
      strict: true,
      filter(path, entry) {
        if ('isFile' in entry && (entry.isFile() || entry.isDirectory() || entry.isSymbolicLink()))
          return true
        skipped.add(entryName(path))
        return false
      },
    },
    ['.'],
  )
  return skipped.result()
}

const WINDOWS_RESERVED =
  /^(?:CON|PRN|AUX|NUL|COM[1-9¹²³]|LPT[1-9¹²³]|CONIN\$|CONOUT\$)(?:[ .]*\.|$)/iu

function entryName(raw: string): string {
  return raw.replace(/^\.\//, '').replace(/\/$/, '')
}

function componentFits(name: string): boolean {
  return (
    name !== '' &&
    name !== '.' &&
    name !== '..' &&
    !name.includes('\0') &&
    (process.platform === 'win32'
      ? name.length <= 255 &&
        !/[<>:"\\|?*]|[. ]$/u.test(name) &&
        ![...name].some((character) => character.charCodeAt(0) < 32) &&
        !WINDOWS_RESERVED.test(name)
      : Buffer.byteLength(name) <= 255)
  )
}

function failedLink(error: unknown): boolean {
  const code = (error as NodeJS.ErrnoException).code
  return code === 'EPERM' || code === 'EACCES' || code === 'ENOSYS' || code === 'EINVAL'
}

async function aliasesIn(folder: string) {
  // Ask the destination volume. A macOS volume, for example, can be case-sensitive.
  const probe = await mkdtemp(join(folder, 'names-'))
  const exists = (path: string) =>
    lstat(join(probe, path)).then(
      () => true,
      (error: NodeJS.ErrnoException) => {
        if (error.code !== 'ENOENT') throw error
        return false
      },
    )
  try {
    await writeFile(join(probe, 'Name-é'), '', { flag: 'wx' })
    const foldsCase = await exists('name-é')
    const foldsUnicode = await exists('Name-e\u0301')
    return (path: string) => {
      const name = foldsUnicode ? path.normalize('NFC') : path
      return foldsCase ? name.toLowerCase() : name
    }
  } finally {
    await rm(probe, { recursive: true, force: true })
  }
}

/** Unpack into a private directory and return its name only after the tree is ready. */
export async function unpackFolder(
  archive: string,
  into: string,
  name: string,
): Promise<{ readonly path: string; readonly omitted: OmittedEntries }> {
  const parent = await mkdtemp(join(into, 'brocrew-folder-'))
  const staging = join(parent, 'contents')
  const skipped = omissions()
  try {
    const keyOf = await aliasesIn(parent)
    await mkdir(staging)
    const names = new Map<string, { path: string; directory: boolean }>()
    const files = new Set<string>()
    const links: { path: string; target: string; hard: boolean }[] = []
    function accepts(path: string, directory: boolean): boolean {
      const parts = path.split('/')
      if (
        isAbsolute(path) ||
        (process.platform === 'win32' && win32.isAbsolute(path)) ||
        !parts.every(componentFits)
      )
        return false
      let current = ''
      const parents: string[] = []
      for (const part of parts.slice(0, -1)) {
        current += current ? `/${part}` : part
        const found = names.get(keyOf(current))
        if (found && (found.path !== current || !found.directory)) return false
        parents.push(current)
      }
      const key = keyOf(path)
      const found = names.get(key)
      if (found && (found.path !== path || !found.directory || !directory)) return false
      for (const one of parents) names.set(keyOf(one), { path: one, directory: true })
      names.set(key, { path, directory })
      return true
    }
    await extract({
      cwd: staging,
      file: archive,
      strict: true,
      keep: true,
      preserveOwner: false,
      filter(raw, found) {
        const path = entryName(raw)
        const entry = found as ReadEntry
        const directory = entry.type === 'Directory'
        if ((path === '.' || path === '') && directory) return false
        const file =
          entry.type === 'File' || entry.type === 'OldFile' || entry.type === 'ContiguousFile'
        const symbolic = entry.type === 'SymbolicLink'
        const hard = entry.type === 'Link'
        if (!(file || directory || symbolic || hard) || !accepts(path, directory)) {
          skipped.add(path)
          return false
        }
        if (file) files.add(path)
        if (file || directory) return true
        links.push({ path, target: entry.linkpath!, hard })
        return false
      },
    })
    for (const { path, target, hard } of links) {
      const destination = join(staging, path)
      if (hard && !files.has(entryName(target))) {
        skipped.add(path)
        continue
      }
      await mkdir(join(staging, posix.dirname(path)), { recursive: true })
      try {
        if (hard) await link(join(staging, entryName(target)), destination)
        else await symlink(target, destination)
      } catch (error) {
        if (!failedLink(error)) throw error
        skipped.add(path)
      }
    }
    const titled = componentFits(name) && !name.includes('/') ? name : 'Folder'
    const final = titled === 'contents' ? staging : join(parent, titled)
    if (final !== staging) await rename(staging, final)
    return { path: final, omitted: skipped.result() }
  } catch (error) {
    await rm(parent, { recursive: true, force: true }).catch(() => {})
    throw error
  }
}
