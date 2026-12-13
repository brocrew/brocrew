import { execFile, execFileSync } from 'node:child_process'
import { accessSync, constants, lstatSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { promisify } from 'node:util'
const run = promisify(execFile)
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
const taskpolicy = '/usr/sbin/taskpolicy'
/**
 * taskpolicy execs the durable Node in place: the guardian still owns that exact PID and group.
 * Windows takes the preload only as a file URL; a drive path there reads as a URL scheme.
 */
export function pluginServerLaunch(node, preload, options = {}) {
  let applicationPolicy = false
  const platform = options.platform ?? process.platform
  if (platform === 'darwin') {
    try {
      const info = (options.stat ?? lstatSync)(taskpolicy)
      if (info.isFile()) {
        const checkAccess = options.access ?? accessSync
        checkAccess(taskpolicy, constants.X_OK)
        applicationPolicy = true
      }
    } catch {
      // Missing/non-executable system utility: use precisely the existing plain Node launch.
    }
  }
  return {
    execPath: applicationPolicy ? taskpolicy : node,
    execArgv: [
      ...(applicationPolicy ? ['-a', node] : []),
      '--import',
      platform === 'win32' ? pathToFileURL(preload).href : preload,
    ],
  }
}
/** A scheduling snapshot only, never ownership/admission evidence. Raw ps text never leaves here. */
export function readPriorityClamped(pid, options = {}) {
  if ((options.platform ?? process.platform) !== 'darwin' || !Number.isSafeInteger(pid) || pid <= 1)
    return null
  try {
    const read =
      options.read ??
      ((ownedPid) =>
        execFileSync('/bin/ps', ['-p', String(ownedPid), '-o', 'pri=,nice='], {
          timeout: 750,
          maxBuffer: 4096,
          encoding: 'utf8',
          env: { PATH: '/usr/bin:/bin', LC_ALL: 'C' },
        }))
    const value = read(pid)
    if (typeof value !== 'string' || value.length > 4096) return null
    const match = /^\s*(\d{1,3})\s+(-?\d{1,2})\s*$/.exec(value)
    if (!match) return null
    const priority = Number(match[1]),
      nice = Number(match[2])
    if (priority > 127 || nice < -20 || nice > 20) return null
    return priority <= 20 || nice > 0
  } catch {
    return null
  }
}
/**
 * A group leader's user and the second it started, as `uid:seconds`. `ps` prints a start in the
 * system's time zone, so it is asked in UTC: the same process keeps one birth across a zone change.
 */
export function groupIdentity(pid) {
  let output
  try {
    output = execFileSync('/bin/ps', ['-p', String(pid), '-o', 'uid=,pgid=,lstart='], {
      timeout: 2000,
      maxBuffer: 4096,
      encoding: 'utf8',
      env: { PATH: '/usr/bin:/bin', LC_ALL: 'C', TZ: 'UTC0' },
    })
  } catch (error) {
    if (error.status === 1) return null
    throw error
  }
  const found = /^\s*(\d+)\s+(\d+)\s+(.+?)\s*$/.exec(output)
  if (!found || Number(found[2]) !== pid) return null
  const started = Date.parse(`${found[3]} UTC`)
  return `${found[1]}:${Number.isFinite(started) ? started / 1000 : found[3]}`
}
/** A birth as `groupIdentity` gives it now. One recorded before that held a local-time text. */
const zoneFree = /^\d+:\d+$/
export async function liveGroupMembers(group) {
  const { stdout } = await run('/bin/ps', ['-axo', 'pid=,pgid=,stat='], {
    timeout: 2000,
    maxBuffer: 4 * 1024 * 1024,
    env: { PATH: '/usr/bin:/bin', LC_ALL: 'C' },
  })
  return stdout.split('\n').flatMap((line) => {
    const match = /^\s*(\d+)\s+(\d+)\s+(\S+)/.exec(line)
    return match && Number(match[2]) === group && !match[3].startsWith('Z')
      ? [Number(match[1])]
      : []
  })
}
/** On Windows the guardian's job ends the tree; a group here is the server by its creation time. */
export async function stopGroups(groups, graceMs = 1500, onFailure = () => {}) {
  const failed = (error) => {
    try {
      onFailure(error)
    } catch {
      /* Diagnostics never change the proof. */
    }
  }
  let stage = 'group-census'
  if (process.platform === 'win32')
    return (
      groups instanceof Map && groups.size > 0 && endProcessesByIdentity(groups, graceMs + 2000)
    )
  const source = groups instanceof Map ? groups : new Map([...groups].map((pid) => [pid, null]))
  const identities = new Map(source)
  const active = new Set(source.keys())
  const retired = new Set()
  let certain = true
  const refresh = () => {
    for (const [group, birth] of source) {
      if (!identities.has(group)) identities.set(group, birth)
      if (!retired.has(group)) active.add(group)
    }
  }
  if ([...active].some((pid) => !Number.isSafeInteger(pid) || pid <= 1 || pid === process.pid)) {
    failed(new Error('group-identity: invalid group'))
    return false
  }
  try {
    const signalled = { SIGTERM: new Set(), SIGKILL: new Set() }
    const signal = async (kind) => {
      refresh()
      for (const group of active) {
        stage = 'group-census'
        if ((await liveGroupMembers(group)).length === 0) {
          active.delete(group)
          retired.add(group)
          continue
        }
        stage = 'group-identity'
        const birth = groupIdentity(group)
        const recorded = identities.get(group)
        if (birth && recorded && birth !== recorded) {
          // Another process leads this number now. A number is not handed out again while its
          // group has a member, so the recorded group is gone, and this one is left alone. A birth
          // in the old local-time form may be this same process, which proves nothing.
          if (!zoneFree.test(recorded) || !zoneFree.test(birth)) {
            failed(new Error('group-identity: changed birth'))
            certain = false
          }
          active.delete(group)
          retired.add(group)
          continue
        }
        if (signalled[kind].has(group)) continue
        signalled[kind].add(group)
        try {
          stage = 'group-signal-' + kind
          process.kill(-group, kind)
        } catch (e) {
          if (e.code !== 'ESRCH') throw e
        }
      }
    }
    const gone = async () => {
      refresh()
      stage = 'group-census'
      for (const group of active)
        if ((await liveGroupMembers(group)).length === 0) {
          active.delete(group)
          retired.add(group)
        }
      return active.size === 0
    }
    await signal('SIGTERM')
    let end = performance.now() + graceMs
    while (!(await gone()) && performance.now() < end) {
      await signal('SIGTERM')
      await pause(25)
    }
    if (active.size) await signal('SIGKILL')
    end = performance.now() + 2000
    while (!(await gone()) && performance.now() < end) {
      await signal('SIGKILL')
      await pause(25)
    }
    if (active.size) failed(new Error('group-census: live members remain after cleanup'))
    return active.size === 0 && certain
  } catch (error) {
    failed(new Error(stage, { cause: error }))
    return false
  }
}
/** Windows' own PowerShell, by its full path: never found by name. */
export function powershellPath(environment = process.env) {
  const root = environment.SystemRoot
  if (!root || !/^[A-Za-z]:\\[^;"<>|?*\0]*$/.test(root)) return null
  return join(root, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
}
/**
 * For each process by number and creation time (a FILETIME, as the keeper gave it): ends it through
 * a handle opened on it if it still runs as that process, and waits for it. Resolves true once none
 * of them runs; a number now held by another process is left alone and counts as gone.
 */
export function endProcessesByIdentity(identities, ms = 3000) {
  const program = powershellPath()
  const list = [...identities]
    .filter(([pid, born]) => Number.isSafeInteger(pid) && pid > 0 && /^\d{1,20}$/.test(born ?? ''))
    .map(([pid, born]) => `${pid}:${born}`)
  if (!program || list.length !== identities.size) return Promise.resolve(false)
  const command =
    `$until = [DateTime]::UtcNow.AddMilliseconds(${Math.max(0, Math.trunc(ms))}); $all = $true; ` +
    `foreach ($t in '${list.join(' ')}'.Split(' ')) { $id, $born = $t.Split(':'); ` +
    'try { $p = [System.Diagnostics.Process]::GetProcessById([int]$id) } catch { continue }; ' +
    'try { $null = $p.Handle; ' +
    'if ([Math]::Abs($p.StartTime.ToFileTimeUtc() - [long]$born) -ge 10) { continue }; ' +
    '$p.Kill(); $left = [Math]::Max(0, [int]($until - [DateTime]::UtcNow).TotalMilliseconds); ' +
    'if (-not $p.WaitForExit($left)) { $all = $false } } ' +
    'catch { if (-not $p.HasExited) { $all = $false } } }; ' +
    "if ($all) { 'gone' } else { 'alive' }"
  return new Promise((resolve) => {
    execFile(
      program,
      ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command', command],
      { timeout: ms + 5000, windowsHide: true, maxBuffer: 4096, encoding: 'utf8' },
      (error, stdout) => resolve(!error && stdout.trim() === 'gone'),
    )
  })
}
