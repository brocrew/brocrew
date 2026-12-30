import { closeSync, mkdirSync, openSync } from 'node:fs'
import {
  chmod,
  lstat,
  mkdir,
  opendir,
  rename,
  rm,
  rmdir,
  symlink,
  link,
  unlink,
} from 'node:fs/promises'
import { isAbsolute, join, win32 } from 'node:path'
import { create, extract, type ReadEntry } from 'tar'
import type { FolderSize } from '../shared/runtime-ipc-parts/resources'
import { randomBytes } from 'node:crypto'
import { windowsLinkType, type CopiedEntry } from './folder-link-type'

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

function cannotStoreName(error: unknown): boolean {
  const code = (error as NodeJS.ErrnoException).code
  return code === 'EEXIST' || code === 'ENAMETOOLONG' || code === 'EINVAL'
}

function preparingFolder(into: string, id: string): string {
  return join(into, `work-${id}`)
}

function publishedFolder(into: string, id: string): string {
  return join(into, `copy-${id}`)
}

/** Clean up only the private work and an empty reservation. A published tree always survives. */
export async function clearUnpackedFolder(into: string, id: string): Promise<void> {
  await rm(preparingFolder(into, id), { recursive: true, force: true })
  await rmdir(publishedFolder(into, id)).catch((error: NodeJS.ErrnoException) => {
    if (error.code !== 'ENOENT' && error.code !== 'ENOTEMPTY' && error.code !== 'EEXIST')
      throw error
  })
}

/** Stage at the same path length as the published copy, on the same volume. */
export async function unpackFolder(
  archive: string,
  into: string,
  name: string,
  id = randomBytes(16).toString('hex'),
): Promise<{ readonly path: string; readonly omitted: OmittedEntries }> {
  const parent = preparingFolder(into, id)
  const folder = componentFits(name) && !name.includes('/') ? name : 'Folder'
  const staging = join(parent, folder)
  await mkdir(parent, { mode: 0o700 })
  const skipped = omissions()
  try {
    await mkdir(staging)
    const directories = new Set<string>()
    const files = new Map<string, number>()
    const links: { path: string; target: string; hard: boolean }[] = []
    let reservationFailure: { error: unknown } | undefined
    function accepts(path: string, directory: boolean): boolean {
      const parts = path.split('/')
      if (
        isAbsolute(path) ||
        (process.platform === 'win32' && win32.isAbsolute(path)) ||
        !parts.every(componentFits)
      )
        return false
      let current = ''
      try {
        for (const part of directory ? parts : parts.slice(0, -1)) {
          current += current ? `/${part}` : part
          if (directories.has(current)) continue
          // Exclusive creation asks the volume about aliases and the full destination path.
          mkdirSync(join(staging, current), { mode: 0o700 })
          directories.add(current)
        }
        if (!directory) closeSync(openSync(join(staging, path), 'wx', 0o600))
        return true
      } catch (error) {
        if (!cannotStoreName(error)) reservationFailure = { error }
        return false
      }
    }
    await extract({
      cwd: staging,
      file: archive,
      strict: true,
      preserveOwner: false,
      filter(raw, found) {
        if (reservationFailure !== undefined) return false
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
        if (file) files.set(path, (entry.mode ?? 0o644) & 0o777)
        if (file || directory) return true
        links.push({ path, target: entry.linkpath!, hard })
        return false
      },
    })
    if (reservationFailure !== undefined) throw reservationFailure.error
    if (process.platform !== 'win32') {
      for (const [path, mode] of files) await chmod(join(staging, path), mode)
    }
    const copied = new Map<string, CopiedEntry>()
    if (process.platform === 'win32') {
      for (const path of directories) copied.set(path, { kind: 'dir' })
      for (const path of files.keys()) copied.set(path, { kind: 'file' })
      for (const { path, target, hard } of links) {
        if (!hard) copied.set(path, { target })
        else if (files.has(entryName(target))) copied.set(path, { kind: 'file' })
      }
    }
    for (const { path, target, hard } of links) {
      const destination = join(staging, path)
      await unlink(destination)
      if (hard && !files.has(entryName(target))) {
        skipped.add(path)
        continue
      }
      try {
        if (hard) await link(join(staging, entryName(target)), destination)
        else if (process.platform !== 'win32') await symlink(target, destination)
        else {
          const type = windowsLinkType(copied, path, target)
          if (type === undefined) skipped.add(path)
          else await symlink(target, destination, type)
        }
      } catch (error) {
        if (!failedLink(error) && !cannotStoreName(error)) throw error
        skipped.add(path)
      }
    }
    const published = publishedFolder(into, id)
    await mkdir(published, { mode: 0o700 })
    const path = join(published, folder)
    await rename(staging, path)
    return { path, omitted: skipped.result() }
  } finally {
    await clearUnpackedFolder(into, id).catch(() => {})
  }
}
