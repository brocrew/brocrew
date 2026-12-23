/** A filesystem bakery mutex. Each contender owns an immutable, unique name. No stale
 * callback can unlink a successor, and a crash before writing a ticket remains attributable.
 * Only short synchronous metadata transactions run inside this mutex. */
import fs from 'node:fs'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import { execFile, execFileSync } from 'node:child_process'
import { promisify } from 'node:util'
import { blocking } from '../blockingStep.js'
import { retry, writeAtomicallySync } from '../../../shared/atomic-file.js'
import { privateFolder } from '../privatePaths.js'
import { windowsBirthOf, windowsBirthOfAsync } from './windowsBirth.js'
export type Liveness = 'alive' | 'gone' | 'unknown'
export interface ProcessIdentity {
  pid: number
  birth: string
}
export const birthArgs = (pid: number) => ['-p', String(pid), '-o', 'lstart=']
// Keep the same process birth spelling across workspaces and inspection paths.
const birthOptions = () => ({
  encoding: 'utf8' as const,
  timeout: 2000,
  windowsHide: true,
  env: { ...process.env, LC_ALL: 'C', LANG: 'C', TZ: 'UTC' },
})
const runBirthQuery = promisify(execFile)
export function birthOf(pid: number): string | undefined {
  try {
    if (process.platform === 'win32') return windowsBirthOf(pid)
    if (process.platform === 'linux') {
      const stat = fs.readFileSync(`/proc/${pid}/stat`, 'utf8')
      return stat.slice(stat.lastIndexOf(') ') + 2).split(' ')[19]
    }
    const out = blocking('process-birth', () =>
      execFileSync('ps', birthArgs(pid), birthOptions()),
    ).trim()
    return out || undefined
  } catch {
    return undefined
  }
}
function pidState(pid: number): Liveness {
  try {
    process.kill(pid, 0)
    return 'alive'
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === 'ESRCH' ? 'gone' : 'unknown'
  }
}
function compareBirth(owner: ProcessIdentity, birth: string | undefined): Liveness {
  return birth === undefined ? 'unknown' : birth === owner.birth ? 'alive' : 'gone'
}
export function ownerState(owner: ProcessIdentity): Liveness {
  const state = pidState(owner.pid)
  return state === 'alive' ? compareBirth(owner, birthOf(owner.pid)) : state
}
export async function ownerStateAsync(
  owner: ProcessIdentity,
  signal: AbortSignal,
): Promise<Liveness> {
  const state = pidState(owner.pid)
  if (state !== 'alive') return state
  const { pid } = owner
  try {
    if (process.platform === 'win32')
      return compareBirth(owner, await windowsBirthOfAsync(pid, signal))
    if (process.platform === 'linux') return compareBirth(owner, birthOf(pid))
    const { stdout } = await runBirthQuery('ps', birthArgs(pid), { ...birthOptions(), signal })
    return compareBirth(owner, stdout.trim() || undefined)
  } catch {
    return 'unknown'
  }
}
export const identity = (): ProcessIdentity => {
  const birth = process.platform === 'win32' ? windowsBirthOf(process.pid) : birthOf(process.pid)
  if (!birth) throw new Error('Cannot confirm plugin process identity; try again.')
  return { pid: process.pid, birth }
}
const pause = () => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 5)
export class SharedRegistryBusyError extends Error {
  constructor() {
    super('Shared Chrome registry busy; try again.')
  }
}
/** Without a process birth we cannot prove exit. Keep the contender and bound the wait
 * while its identity remains unknown. */
const UNIDENTIFIED_WAIT_MS = 2000
/** On Windows each liveness answer starts a program, so contenders are asked a few times a second. */
const ASK_AGAIN_MS = 250
/** Waits while a contender ahead lives: what runs inside is a short metadata transaction, so
 * one is done when it leaves or its process exits, however slow the machine. A caller may bound
 * its own wait. */
export function withSharedLock<T>(
  root: string,
  owner: ProcessIdentity,
  fn: () => T,
  timeout = Infinity,
): T {
  const locks = privateFolder(root, path.join(root, 'registry.lock'), true)
  const token = `${owner.pid}.${Buffer.from(owner.birth).toString('base64url')}.${randomUUID()}`
  const mine = path.join(locks, token)
  fs.mkdirSync(mine, { mode: 0o700 }) // Choosing=true, with owner identity already in the name.
  const end = Date.now() + timeout
  const observed = new Map<string, Liveness>()
  const contenders = (): Array<{ token: string; ticket: number | null }> => {
    const found: Array<{ token: string; ticket: number | null }> = []
    for (const name of fs.readdirSync(locks)) {
      const match = /^(\d+)\.([A-Za-z0-9_-]+)\.([a-f0-9-]{36})$/.exec(name)
      if (!match) throw new Error('Shared Chrome registry lock needs attention.')
      let state = observed.get(name)
      if (state === undefined) {
        const other = {
          pid: Number(match[1]),
          birth: Buffer.from(match[2], 'base64url').toString(),
        }
        state = other.pid === owner.pid && other.birth === owner.birth ? 'alive' : ownerState(other)
        observed.set(name, state)
      }
      if (name !== token && state === 'gone') {
        // Unique names are never reused. Removing this dead contender cannot remove a successor.
        retry(() => fs.rmSync(path.join(locks, name), { recursive: true, force: true }))
        continue
      }
      let ticket: number | null = null
      try {
        // Windows refuses to open a ticket while its owner deletes it; that ends with the delete.
        ticket = retry(() => {
          privateFolder(locks, path.join(locks, name))
          const stat = fs.lstatSync(path.join(locks, name, 'ticket'))
          if (!stat.isFile() || stat.isSymbolicLink()) throw new Error('Invalid registry ticket')
          const value = Number(fs.readFileSync(path.join(locks, name, 'ticket'), 'utf8'))
          if (!Number.isSafeInteger(value) || value < 1) throw new Error('Invalid registry ticket')
          return value
        })
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e
        // A contender can finish between readdir, lstat and realpath. Its unique
        // directory cannot become a successor, so absence is safe to skip. An
        // existing directory without a ticket is still choosing and stays blocking.
        try {
          retry(() => fs.lstatSync(path.join(locks, name)))
        } catch (absent) {
          if ((absent as NodeJS.ErrnoException).code === 'ENOENT') continue
          throw absent
        }
      }
      found.push({ token: name, ticket })
    }
    return found
  }
  try {
    const number = Math.max(0, ...contenders().map((c) => c.ticket ?? 0)) + 1
    const temp = path.join(mine, 'choosing')
    fs.writeFileSync(temp, String(number), { mode: 0o600, flag: 'wx' })
    retry(() => fs.renameSync(temp, path.join(mine, 'ticket')))
    let asked = Date.now()
    const unidentified = new Map<string, number>()
    for (;;) {
      const ahead = contenders().filter(
        (c) =>
          c.token !== token &&
          (c.ticket === null || c.ticket < number || (c.ticket === number && c.token < token)),
      )
      if (ahead.length === 0) return fn()
      const now = Date.now()
      if (now >= end) throw new SharedRegistryBusyError()
      for (const c of ahead) {
        if (observed.get(c.token) === 'alive') unidentified.delete(c.token)
        else if (!unidentified.has(c.token)) unidentified.set(c.token, now)
      }
      if (ahead.some((c) => now - (unidentified.get(c.token) ?? now) >= UNIDENTIFIED_WAIT_MS))
        throw new SharedRegistryBusyError()
      if (now - asked >= ASK_AGAIN_MS) {
        for (const c of ahead) observed.delete(c.token)
        asked = now
      }
      pause()
    }
  } finally {
    // One left behind belongs to this live process, so every later caller would wait for it.
    retry(() => fs.rmSync(mine, { recursive: true, force: true }))
  }
}
/** Durable replace, keeping arbitrary unknown fields in the caller's object. */
export function durableJson(file: string, value: unknown): void {
  writeAtomicallySync(file, JSON.stringify(value) + '\n')
}
