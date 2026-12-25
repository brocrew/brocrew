import { execFileSync } from 'node:child_process'
import { closeSync, constants, lstatSync, openSync } from 'node:fs'
import { join, sep } from 'node:path'

/** Every path this user's programs have open, their working folders included; null: unreadable. */
export function openPaths(): readonly string[] | null {
  let listed: string
  try {
    listed = execFileSync(
      process.platform === 'darwin' ? '/usr/sbin/lsof' : 'lsof',
      ['-nPlw', '-u', String(process.getuid!()), '-F', 'n'],
      {
        encoding: 'utf8',
        // Without a UTF-8 locale it writes other letters as codes.
        env: { ...process.env, LC_ALL: 'en_US.UTF-8' },
        maxBuffer: 512 * 1024 * 1024,
        stdio: ['ignore', 'pipe', 'ignore'],
        timeout: 60_000,
      },
    )
  } catch (error) {
    // It answers 1 when some process went away; the list is whole then.
    const { status, stdout } = error as { status?: number | null; stdout?: string }
    if (status !== 1 || !stdout) return null
    listed = stdout
  }
  const paths = listed.split('\n').flatMap((line) => (line.startsWith('n/') ? [line.slice(1)] : []))
  // This process always has files open, so an empty list is a list that could not be read.
  return paths.length === 0 ? null : paths.map((path) => path.normalize())
}

/** `lsof` writes some signs as codes, so an item with such a name can't be told from another. */
const PLAIN_NAME = /^[\p{L}\p{N} !#$%&'()+,\-.;=@[\]^_`{}~]+$/u

/** Whether something in `folder`'s item is open; true too when its name can't be compared. */
export function openIn(open: readonly string[], folder: string, name: string): boolean {
  // Written as codes too, so nothing below such a folder can be told from anything else.
  if (/[\\\p{C}]/u.test(folder)) return true
  const here = folder.normalize() + sep
  const item = join(folder, name).normalize()
  if (open.some((path) => path === item || path.startsWith(item + sep))) return true
  return (
    !PLAIN_NAME.test(name.normalize()) &&
    open.some((path) => path.startsWith(here) && /[\\^]/.test(path))
  )
}

/** Opens a file with nobody else allowed, which fails while a program has it open. */
const ALONE = 0x10000000
const canOpen = (file: string, how: number): boolean => {
  try {
    closeSync(openSync(file, how | ALONE))
    return true
  } catch {
    return false
  }
}

/**
 * What Windows would let go all the same: a file on its own that is open, and the files of a program
 * that runs, which can't be opened for writing.
 */
export function isOpenOnWindows(item: string, programs: readonly string[]): boolean {
  return (
    (lstatSync(item).isFile() && !canOpen(item, constants.O_RDONLY)) ||
    programs.some((file) => !canOpen(file, constants.O_RDWR))
  )
}
