import {
  pluginUnavailableNotice,
  pluginStartupDiagnosticNotice,
  PluginStartupDiagnosticSchema,
} from '../src/shared/plugin-settings'
import { mkdtemp, readFile, rm, symlink } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { EventEmitter } from 'node:events'
import type { ChildProcess } from 'node:child_process'
import { afterEach, expect, it, vi } from 'vitest'
import {
  PluginStartupError,
  PluginSupervisorLaunchFailure,
  observePluginSupervisorLaunch,
  pluginStartupDiagnostic,
  pluginStartupStderr,
  pluginStartupReason,
  recordPluginStartupFailure,
} from '../src/main/plugins/startup-failure'
import { PluginSupervisorError } from '../src/main/plugins/supervisor/protocol'
const roots: string[] = []
afterEach(async () => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true })
})
it('retains the failed phase through supervisor wrappers without exposing arbitrary messages', () => {
  const error = new PluginSupervisorError('unavailable', {
    cause: new PluginStartupError('runtime', new Error('fictional secret')),
  })
  expect(pluginStartupReason(error, 'service-start')).toBe('runtime')
  expect(pluginStartupReason({ code: 'busy' }, 'service-start')).toBe('cleanup-pending')
  expect(pluginUnavailableNotice(pluginStartupReason({ code: 'busy' }, 'service-start'))).toContain(
    'busy',
  )
  expect(pluginStartupReason({ code: 'incompatible' }, 'service-start')).toBe('service-version')
  expect(pluginStartupReason(new Error('fictional secret'), 'connection')).toBe('connection')
})
it('keeps the plain notice and errno, then the real error message', async () => {
  const root = await mkdtemp(join(tmpdir(), 'fictional-plugin-diagnostic-'))
  roots.push(root)
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
  await recordPluginStartupFailure(root, 'service-start', {
    cause: { code: 'EACCES', message: 'fictional-secret-key-and-path' },
  })
  const log = await readFile(join(root, 'plugin-startup.log'), 'utf8')
  expect(log).toContain("service-start: BroCrew couldn't start the plugin service.")
  expect(log).toContain('(EACCES)')
  expect(log).toContain('fictional-secret-key-and-path')
  expect(warn).toHaveBeenCalledTimes(2)
  await recordPluginStartupFailure(root, 'connection')
  expect(await readFile(join(root, 'plugin-startup.log'), 'utf8')).not.toContain('(EACCES)')
})
it.skipIf(process.platform === 'win32')(
  'replaces a diagnostic symlink without writing its target',
  async () => {
    const root = await mkdtemp(join(tmpdir(), 'fictional-plugin-diagnostic-'))
    roots.push(root)
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const target = join(root, 'untouched')
    const { writeFile } = await import('node:fs/promises')
    await writeFile(target, 'fictional existing file')
    await symlink(target, join(root, 'plugin-startup.log'))
    await recordPluginStartupFailure(root, 'runtime')
    expect(await readFile(target, 'utf8')).toBe('fictional existing file')
    expect(await readFile(join(root, 'plugin-startup.log'), 'utf8')).toContain('runtime')
  },
)
it('a log write failure does not replace the original startup failure or prevent Retry', async () => {
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  await expect(
    recordPluginStartupFailure(join(tmpdir(), 'fictional-absent', 'no-parent'), 'storage'),
  ).resolves.toBeUndefined()
})

it('keeps the one-line card text, forwards and logs all service stderr, replacing only the launch secret', async () => {
  const stderr = Object.assign(new EventEmitter(), { unref: vi.fn() })
  const child = { stderr, exitCode: null as number | null, signalCode: null }
  const forwarded: Buffer[] = []
  const write = vi
    .spyOn(process.stderr, 'write')
    .mockImplementation((chunk: string | Uint8Array) => (forwarded.push(Buffer.from(chunk)), true))
  const snapshot = observePluginSupervisorLaunch(child as unknown as ChildProcess, [
    'fictional-capability',
  ])
  stderr.emit('data', Buffer.from('Error: fictional bridge could not bind; personKey=fictional-'))
  stderr.emit('data', Buffer.from('capability\nsecond private stack line'))
  child.exitCode = 17
  const wrapped = new PluginStartupError('service-start', snapshot())
  const diagnostic = pluginStartupDiagnostic(wrapped)!
  expect(diagnostic).toEqual({
    exitCode: 17,
    signal: null,
    stderr: 'Error: fictional bridge could not bind; personKey=[redacted]',
  })
  expect(PluginStartupDiagnosticSchema.safeParse(diagnostic).success).toBe(true)
  expect(stderr.unref).toHaveBeenCalledOnce()
  stderr.emit('data', Buffer.alloc(100_000, 'x'))
  expect(pluginStartupDiagnostic(snapshot())).toEqual(diagnostic)
  const root = await mkdtemp(join(tmpdir(), 'fictional-plugin-exit-'))
  roots.push(root)
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  await recordPluginStartupFailure(root, 'service-start', wrapped)
  const log = await readFile(join(root, 'plugin-startup.log'), 'utf8')
  write.mockRestore()
  expect(log).toContain(pluginStartupDiagnosticNotice(diagnostic))
  expect(log).toContain('second private stack line')
  expect(log).not.toContain('fictional-capability')
  // Every byte reached this process's stderr unchanged, as it arrived.
  expect(Buffer.concat(forwarded).toString()).toBe(
    'Error: fictional bridge could not bind; personKey=fictional-capability\nsecond private stack line' +
      'x'.repeat(100_000),
  )
})
it('does not invent a child exit or stderr at an attachment timeout and bounds escaped text', () => {
  const snapshot = observePluginSupervisorLaunch(
    { exitCode: null, signalCode: null, stderr: null } as unknown as ChildProcess,
    [],
  )
  expect(pluginStartupDiagnostic(snapshot())).toEqual({
    exitCode: null,
    signal: null,
    stderr: null,
  })
  expect(pluginStartupDiagnosticNotice(pluginStartupDiagnostic(snapshot())!)).toBe(
    'Exit code not reported. No stderr was reported.',
  )
  expect(
    pluginStartupStderr('\u001b[31mError: denied token=fictional-token\u202e' + 'x'.repeat(2000)),
  ).toBe('Error: denied token=[redacted]')
  expect(pluginStartupStderr('x'.repeat(2000))).toHaveLength(512)
})

it('redacts a capability split by terminal escapes before display normalization', () => {
  const capability = 'abcd1234'.repeat(8)
  const escaped = capability.match(/.{16}/g)!.join('\u001b[0m')
  expect(pluginStartupStderr(`Error: ${escaped}`, [capability])).toBe('Error: [redacted]')
  const bounded = pluginStartupStderr('x'.repeat(511) + '😀')!
  expect(bounded).toBe('x'.repeat(511))
  expect(PluginStartupDiagnosticSchema.shape.stderr.safeParse(bounded).success).toBe(true)
})
it('drains stderr after exit before retaining the failure, within the original launch deadline', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] })
  try {
    const stderr = Object.assign(new EventEmitter(), {
      unref: vi.fn(),
      readableEnded: false,
      destroyed: false,
    })
    const child = { stderr, exitCode: 17, signalCode: null }
    const snapshot = observePluginSupervisorLaunch(child as unknown as ChildProcess, [])
    let settled = false
    const draining = snapshot.drainUntil(performance.now() + 100).then(() => {
      settled = true
    })
    await vi.advanceTimersByTimeAsync(20)
    expect(settled).toBe(false)
    stderr.emit('data', Buffer.from('Error: fictional late pipe failure\n'))
    stderr.emit('end')
    await draining
    expect(pluginStartupDiagnostic(snapshot())?.stderr).toBe('Error: fictional late pipe failure')
    expect(pluginStartupDiagnostic(snapshot())?.exitCode).toBe(17)
    const stuck = observePluginSupervisorLaunch(
      { ...child, stderr: new EventEmitter() } as unknown as ChildProcess,
      [],
    )
    const timed = stuck.drainUntil(performance.now() + 100)
    await vi.advanceTimersByTimeAsync(100)
    await timed
    expect(vi.getTimerCount()).toBe(0)
  } finally {
    vi.useRealTimers()
  }
})
