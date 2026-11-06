import {
  closeSync,
  fstatSync,
  fsyncSync,
  openSync,
  realpathSync,
  type BigIntStats,
  type Stats,
} from 'node:fs'
import { open } from 'node:fs/promises'
import { posix, win32 } from 'node:path'

type Platform = NodeJS.Platform
type AnyStats = Stats | BigIntStats

export function immutableMode(executable: boolean, platform: Platform = process.platform): number {
  return platform === 'win32' ? 0o600 : executable ? 0o700 : 0o600
}
export function isImmutableFile(stat: AnyStats, _platform: Platform = process.platform): boolean {
  void _platform
  return stat.isFile()
}
export function syncDirectory(fd: number, platform: Platform = process.platform): void {
  if (platform !== 'win32') fsyncSync(fd)
}
export async function syncDirectoryAt(
  path: string,
  platform: Platform = process.platform,
): Promise<void> {
  if (platform === 'win32') return
  const handle = await open(path, 'r')
  try {
    await handle.sync()
  } finally {
    await handle.close()
  }
}
export interface DirectoryPin {
  held(): BigIntStats
  sync(): void
  close(): void
}
export function pinDirectory(path: string, platform: Platform = process.platform): DirectoryPin {
  const fd = openSync(path, 'r')
  return {
    held: () => fstatSync(fd, { bigint: true }),
    sync: () => syncDirectory(fd, platform),
    close: () => closeSync(fd),
  }
}
export function realPath(path: string, platform: Platform = process.platform): string {
  return platform === 'win32' ? realpathSync.native(path) : realpathSync(path)
}
export function isWithinOrSame(
  parent: string,
  child: string,
  platform: Platform = process.platform,
): boolean {
  const paths = platform === 'win32' ? win32 : posix
  const below =
    platform === 'win32'
      ? win32.relative(parent.toLowerCase(), child.toLowerCase())
      : posix.relative(parent, child)
  return (
    below === '' ||
    (below !== '..' && !below.startsWith(`..${paths.sep}`) && !paths.isAbsolute(below))
  )
}
export function isLocalDrivePath(path: string, platform: Platform = process.platform): boolean {
  return platform !== 'win32' || /^[A-Za-z]:\\/.test(path)
}
