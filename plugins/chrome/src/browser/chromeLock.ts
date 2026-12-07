import { open as openFile, readlink } from 'node:fs/promises'
import path from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { commandOfPid, lockfileBusy } from './processes.js'
import type { Platform } from './processes.js'
import { ProfileInUseError } from './profileBrowser.js'

export async function lockHeldByLiveChrome(
  dir: string,
  deps: {
    platform?: Platform
    readLink?: (p: string) => Promise<string>
    commandOf?: (pid: number) => Promise<string | null>
    signal?: AbortSignal
    openLockfile?: (file: string) => Promise<{
      close(): Promise<void>
    }>
  } = {},
): Promise<boolean> {
  if ((deps.platform ?? process.platform) === 'win32')
    return lockfileBusy(path.join(dir, 'lockfile'), deps.openLockfile ?? ((p) => openFile(p, 'r+')))
  const readLink = deps.readLink ?? ((p: string) => readlink(p))
  const commandOf = deps.commandOf ?? ((pid) => commandOfPid(pid, undefined, deps.signal))
  let target: string
  try {
    target = await readLink(path.join(dir, 'SingletonLock'))
  } catch {
    return false
  }
  const pid = Number(/-(\d+)$/.exec(target)?.[1])
  if (!Number.isInteger(pid) || pid <= 0) return false
  const command = await commandOf(pid)
  return command !== null && /chrom|msedge|microsoft[- ]edge/i.test(command)
}

export async function waitForProfileUnlock(
  held: () => boolean | Promise<boolean>,
  waitMs: number,
  signal?: AbortSignal,
): Promise<void> {
  const deadline = Date.now() + waitMs
  while (await held()) {
    signal?.throwIfAborted()
    if (Date.now() >= deadline) throw new ProfileInUseError()
    await delay(100, undefined, { signal })
  }
}
