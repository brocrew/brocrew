import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

/** One read of the settings file fails the way a busy computer can: too many files open. */
const failing = vi.hoisted(() => ({ next: null as string | null, passes: 0 }))
vi.mock('node:fs', async (importOriginal) => {
  const real = await importOriginal<typeof import('node:fs')>()
  const readFileSync = ((path: Parameters<typeof real.readFileSync>[0], ...rest: unknown[]) => {
    if (failing.next !== null && String(path) === failing.next) {
      if (failing.passes > 0) {
        failing.passes -= 1
        return (real.readFileSync as (...args: unknown[]) => unknown)(path, ...rest)
      }
      failing.next = null
      throw Object.assign(new Error(`EMFILE: too many open files, open '${String(path)}'`), {
        code: 'EMFILE',
      })
    }
    return (real.readFileSync as (...args: unknown[]) => unknown)(path, ...rest)
  }) as typeof real.readFileSync
  return { ...real, default: { ...real, readFileSync }, readFileSync }
})

const {
  readUpdateSettings,
  rememberUpdateWorkspaces,
  UPDATE_DEFAULTS,
  takeUpdateWorkspaces,
  updateWorkspacesToReopen,
  writeAttentionPreference,
  writeUpdateSettings,
} = await import('../src/main/update-settings')

let folder: string
let file: string
const reopen = { executable: '/Apps/BroCrew', version: '9.9.9', folders: ['/w/first', '/w/second'] }

beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), 'settings-'))
  file = join(folder, 'settings.json')
  failing.next = null
  failing.passes = 0
})
afterEach(() => rmSync(folder, { recursive: true, force: true }))

const saved = () => readFileSync(file, 'utf8')

it('control: a save that reads the file keeps the parts it does not change', () => {
  writeFileSync(file, JSON.stringify({ updates: { checkAutomatically: false } }))
  rememberUpdateWorkspaces(file, reopen)
  expect(readUpdateSettings(file, UPDATE_DEFAULTS).checkAutomatically).toBe(false)
  expect(updateWorkspacesToReopen(file, reopen.executable, reopen.version)).toEqual(reopen)
})

it('an update that cannot read the file does not turn the person’s automatic checks back on', () => {
  writeFileSync(file, JSON.stringify({ updates: { checkAutomatically: false } }))
  failing.next = file
  try {
    rememberUpdateWorkspaces(file, reopen)
  } catch {
    // A save that says it could not read the file has lost nothing.
  }
  expect(failing.next).toBeNull()
  expect(saved()).toContain('checkAutomatically')
  expect(readUpdateSettings(file, UPDATE_DEFAULTS).checkAutomatically).toBe(false)
})

it('a choice saved while the file cannot be read keeps the workspaces an update reopens', () => {
  writeFileSync(file, JSON.stringify({ updateReopen: reopen }))
  failing.next = file
  try {
    writeUpdateSettings(file, { checkAutomatically: false })
  } catch {
    // As above: refusing the save keeps the file as it was.
  }
  expect(failing.next).toBeNull()
  expect(updateWorkspacesToReopen(file, reopen.executable, reopen.version)).toEqual(reopen)
})

it('the Dock choice saved while the file cannot be read keeps the person’s other settings', () => {
  writeFileSync(file, JSON.stringify({ updates: { checkAutomatically: false } }))
  failing.next = file
  try {
    writeAttentionPreference(file, false)
  } catch {
    // As above: refusing the save keeps the file as it was.
  }
  expect(failing.next).toBeNull()
  expect(readUpdateSettings(file, UPDATE_DEFAULTS).checkAutomatically).toBe(false)
})

it('a launch that cannot clear the reopen list still reopens the workspaces and leaves the file as it was', () => {
  const body = JSON.stringify({ updates: { checkAutomatically: false }, updateReopen: reopen })
  writeFileSync(file, body)
  // The launch reads the list, then reads the file again to clear it, and that second read fails.
  failing.next = file
  failing.passes = 1
  const error = vi.spyOn(console, 'error').mockImplementation(() => {})
  expect(takeUpdateWorkspaces(file, reopen.executable, reopen.version, '/w/first')).toEqual(
    reopen.folders,
  )
  error.mockRestore()
  expect(saved()).toBe(body)
})
