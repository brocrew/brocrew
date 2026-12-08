import { readlink } from 'node:fs/promises'
import path from 'node:path'
import { browserProcessesOf, realRun, type RunProgram } from './processes.js'
import { birthArgs, type ProcessIdentity } from '../profiles/sharedLock.js'

// Keep the AppKit application reference across the final birth and profile checks.
// Addressing the Quit request to that instance avoids signalling a recycled PID.
const quitScript = `
ObjC.import('AppKit')
function ps(args) {
  const task = $.NSTask.alloc.init
  const pipe = $.NSPipe.pipe
  task.launchPath = '/bin/ps'
  task.arguments = args
  task.environment = { LC_ALL: 'C', TZ: 'UTC' }
  task.standardOutput = pipe
  task.launch
  const data = pipe.fileHandleForReading.readDataToEndOfFile
  task.waitUntilExit
  if (task.terminationStatus !== 0) return null
  return ObjC.unwrap($.NSString.alloc.initWithDataEncoding(data, $.NSUTF8StringEncoding)).trim()
}
function run(argv) {
  const [pid, expected, lock, expectedLink, ownerBirth, ownerArgs] = argv
  const application = $.NSRunningApplication.runningApplicationWithProcessIdentifier(Number(pid))
  if (!application || application.isNil()) return 'refused'
  if (ps(JSON.parse(ownerArgs)) !== ownerBirth) return 'refused'
  const row = ps(['-ww', '-p', pid, '-o', 'ppid=', '-o', 'lstart=', '-o', 'command='])
  const link = ObjC.unwrap($.NSFileManager.defaultManager.destinationOfSymbolicLinkAtPathError(lock, null))
  const current = $.NSRunningApplication.runningApplicationWithProcessIdentifier(Number(pid))
  if (row !== expected || link !== expectedLink ||
      !current || current.isNil() || !application.isEqual(current)) return 'refused'
  return application.terminate ? 'quit' : 'refused'
}
`

export async function requestMacProfileQuit(
  dir: string,
  owner: ProcessIdentity,
  current: () => boolean,
  signal: AbortSignal,
  deps: { readLink?: typeof readlink; run?: RunProgram } = {},
): Promise<boolean> {
  const readLink = deps.readLink ?? readlink
  const run = deps.run ?? realRun
  const lock = path.join(dir, 'SingletonLock')
  const link = await readLink(lock).catch(() => undefined)
  const pid = link && /-(\d+)$/.exec(link)?.[1]
  if (!pid || !Number.isSafeInteger(Number(pid)) || Number(pid) <= 1) return false
  const observed = (
    await run(
      '/usr/bin/env',
      [
        'LC_ALL=C',
        'TZ=UTC',
        '/bin/ps',
        '-ww',
        '-p',
        pid,
        '-o',
        'ppid=',
        '-o',
        'lstart=',
        '-o',
        'command=',
      ],
      signal,
    )
  )?.trim()
  // The recorded workspace must be the browser's parent, even for this exact profile folder.
  const identity = /^(\d+)\s+\w{3}\s+\w{3}\s+\d{1,2}\s+\d\d:\d\d:\d\d\s+\d{4}\s+(.+)$/.exec(
    observed ?? '',
  )
  const command = identity?.[2]
  const profileArg = ` --user-data-dir=${dir}`
  const executable = command?.split(' --', 1)[0]
  if (
    !observed ||
    !command ||
    Number(identity?.[1]) !== owner.pid ||
    !executable ||
    /(?:\bhelper\b|crashpad)/i.test(path.basename(executable)) ||
    !browserProcessesOf(`${pid} ${command}`, dir, 'darwin').length ||
    !` ${command} `.includes(`${profileArg} `) ||
    / --type(?:=|\s)/.test(command.replace(profileArg, '')) ||
    !current()
  )
    return false
  const result = await run(
    '/usr/bin/osascript',
    [
      '-l',
      'JavaScript',
      '-e',
      quitScript,
      '--',
      pid,
      observed,
      lock,
      link,
      owner.birth,
      JSON.stringify(birthArgs(owner.pid)),
    ],
    signal,
  )
  return result?.trim() === 'quit'
}
