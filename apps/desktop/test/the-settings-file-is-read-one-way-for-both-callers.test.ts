import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it } from 'vitest'
import {
  HIDDEN_UPDATE_DEFAULTS,
  forgetUpdateWorkspaces,
  readUpdateSettings,
  rememberUpdateWorkspaces,
  UPDATE_DEFAULTS,
  updateWorkspacesToReopen,
  writeUpdateSettings,
} from '../src/main/update-settings'

const folders: string[] = []
afterEach(() => {
  for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true })
})
const aFolder = (): string => {
  const folder = mkdtempSync(join(tmpdir(), 'brobot-settings-'))
  folders.push(folder)
  return folder
}

// The two readers of one settings file keep their own policies for what the file does not say:
// the value reader answers its defaults, the whole-object reader answers a fresh empty object.
it('a file that cannot be read, or is not an object, gives the very defaults object', () => {
  const folder = aFolder()
  const missing = join(folder, 'missing.json')
  const unreadable = join(folder, 'a-folder')
  mkdirSync(unreadable)
  for (const file of [missing, unreadable]) {
    expect(readUpdateSettings(file, UPDATE_DEFAULTS)).toBe(UPDATE_DEFAULTS)
    expect(readUpdateSettings(file, HIDDEN_UPDATE_DEFAULTS)).toBe(HIDDEN_UPDATE_DEFAULTS)
  }
  const file = join(folder, 'settings.json')
  writeFileSync(file, '{')
  expect(readUpdateSettings(file, UPDATE_DEFAULTS)).toBe(UPDATE_DEFAULTS)
  // Valid JSON that is not an object holding updates: a fresh object, the default value.
  for (const text of ['null', '[]', '3', '"x"', '{}', '{"updates": null}', '{"updates": []}']) {
    writeFileSync(file, text)
    const read = readUpdateSettings(file, UPDATE_DEFAULTS)
    expect(read, text).toEqual(UPDATE_DEFAULTS)
    expect(read, text).not.toBe(UPDATE_DEFAULTS)
  }
})

it('an explicit true or false wins in both modes, and an invalid nested value does not', () => {
  const file = join(aFolder(), 'settings.json')
  for (const value of [true, false]) {
    writeFileSync(file, JSON.stringify({ other: 1, updates: { checkAutomatically: value } }))
    expect(readUpdateSettings(file, UPDATE_DEFAULTS)).toEqual({ checkAutomatically: value })
    expect(readUpdateSettings(file, HIDDEN_UPDATE_DEFAULTS)).toEqual({ checkAutomatically: value })
  }
  writeFileSync(file, JSON.stringify({ updates: { checkAutomatically: 'yes' } }))
  expect(readUpdateSettings(file, UPDATE_DEFAULTS)).toEqual(UPDATE_DEFAULTS)
  expect(readUpdateSettings(file, HIDDEN_UPDATE_DEFAULTS)).toEqual(HIDDEN_UPDATE_DEFAULTS)
})

it('a write starts from an empty object unless the file holds a plain object, and keeps its other keys', () => {
  const file = join(aFolder(), 'settings.json')
  const reopen = { executable: '/x', version: '1', folders: ['/w'] }
  for (const text of [undefined, '{', 'null', '[1]', '3', '"x"']) {
    if (text !== undefined) writeFileSync(file, text)
    writeUpdateSettings(file, { checkAutomatically: false })
    expect(JSON.parse(readFileSync(file, 'utf8')), String(text)).toEqual({
      updates: { checkAutomatically: false },
    })
    rmSync(file)
  }
  writeFileSync(file, JSON.stringify({ keep: 1, updates: { checkAutomatically: true } }))
  rememberUpdateWorkspaces(file, reopen)
  expect(updateWorkspacesToReopen(file, '/x', '1')).toEqual(reopen)
  forgetUpdateWorkspaces(file)
  expect(JSON.parse(readFileSync(file, 'utf8'))).toEqual({
    keep: 1,
    updates: { checkAutomatically: true },
  })
  for (const text of ['{', 'null', '[]']) {
    writeFileSync(file, text)
    expect(updateWorkspacesToReopen(file, '/x', '1'), text).toBeNull()
  }
})
