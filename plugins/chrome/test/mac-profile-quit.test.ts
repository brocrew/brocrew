import { runInNewContext } from 'node:vm'
import { expect, it, vi } from 'vitest'
import { requestMacProfileQuit } from '../src/browser/macProfileQuit.js'

const dir = '/fictional/shared/profiles/fern'
const exe = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
const started = '99 Mon Dec  7 12:00:00 2026'
const owner = { pid: 99, birth: 'Mon Dec  7 11:59:00 2026' }
const command = `${exe} --user-data-dir=${dir} --remote-debugging-pipe`
const snapshot = `${started} ${command}`
const signal = new AbortController().signal

function fixture({
  initial = snapshot,
  final = initial,
  finalLink = 'fictional-mac-120',
  replaced = false,
  current = true,
  ownerBirth = owner.birth,
} = {}) {
  const quit = vi.fn(() => true)
  const app = {
    isNil: () => false,
    isEqual: (other: unknown): boolean => other === app,
    get terminate() {
      return quit()
    },
  }
  const replacement = { isNil: () => false }
  const task = {
    arguments: [] as string[],
    launch: undefined,
    waitUntilExit: undefined,
    terminationStatus: 0,
  }
  const lookUp = vi
    .fn()
    .mockReturnValueOnce(app)
    .mockReturnValue(replaced ? replacement : app)
  const run = vi.fn(async (_file: string, args: readonly string[]) => {
    if (args[0] === 'LC_ALL=C') return initial
    return runInNewContext(args[3]! + '\nrun(argv)', {
      argv: args.slice(5),
      ObjC: { import() {}, unwrap: (value: string) => value },
      $: {
        NSRunningApplication: { runningApplicationWithProcessIdentifier: lookUp },
        NSTask: { alloc: { init: task } },
        NSPipe: {
          pipe: {
            fileHandleForReading: {
              get readDataToEndOfFile() {
                return task.arguments[1] === '99' ? ownerBirth : final
              },
            },
          },
        },
        NSString: { alloc: { initWithDataEncoding: (value: string) => value } },
        NSFileManager: {
          defaultManager: { destinationOfSymbolicLinkAtPathError: () => finalLink },
        },
      },
    }) as string
  })
  const readLink = vi.fn(async () => 'fictional-mac-120')
  const close = () => requestMacProfileQuit(dir, owner, () => current, signal, { run, readLink })
  return { close, run, quit }
}

it('sends one native Quit request to the exact browser instance owning the profile', async () => {
  const f = fixture()
  await expect(f.close()).resolves.toBe(true)
  expect(f.run).toHaveBeenCalledTimes(2)
  expect(f.quit).toHaveBeenCalledOnce()
})

it.each([
  ['the default Chrome', `${exe} --remote-debugging-pipe`],
  ['another agent Chrome', `${exe} --user-data-dir=${dir}-other --remote-debugging-pipe`],
  ['a helper', `${exe} Helper --user-data-dir=${dir} --type=renderer`],
  ['an unrelated switch', `${exe} --other-parameter=${dir}`],
])('refuses %s even if the profile lock points to its PID', async (_label, wrongCommand) => {
  const f = fixture({ initial: `${started} ${wrongCommand}` })
  await expect(f.close()).resolves.toBe(false)
  expect(f.run).toHaveBeenCalledOnce()
  expect(f.quit).not.toHaveBeenCalled()
})

it('refuses a browser that opened the same folder outside the owning service', async () => {
  const f = fixture({ initial: snapshot.replace(/^99 /, '24 ') })
  await expect(f.close()).resolves.toBe(false)
  expect(f.run).toHaveBeenCalledOnce()
  expect(f.quit).not.toHaveBeenCalled()
})

it.each([
  ['the birth time changes', { final: `99 Mon Dec  7 12:00:01 2026 ${command}` }],
  ['the owning workspace PID is reused', { ownerBirth: 'Mon Dec  7 11:59:01 2026' }],
  ['the profile lock changes', { finalLink: 'fictional-mac-121' }],
  ['the application instance changes', { replaced: true }],
  ['the workspace reservation changes', { current: false }],
])('refuses the quit when %s', async (_label, options) => {
  const f = fixture(options)
  await expect(f.close()).resolves.toBe(false)
  expect(f.quit).not.toHaveBeenCalled()
})
