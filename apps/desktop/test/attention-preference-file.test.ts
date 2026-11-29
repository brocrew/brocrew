import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it } from 'vitest'
import {
  readAttentionPreference,
  readUpdateSettings,
  UPDATE_DEFAULTS,
  writeAttentionPreference,
  writeUpdateSettings,
} from '../src/main/update-settings'

let folder: string
let file: string
beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), 'brobot2-attention-'))
  file = join(folder, 'settings.json')
})
afterEach(() => rmSync(folder, { recursive: true, force: true }))

it('is on until a person turns it off, and stays off after a restart with no window', () => {
  expect(readAttentionPreference(file)).toBe(true)
  writeAttentionPreference(file, false)
  expect(readAttentionPreference(file)).toBe(false)
  writeAttentionPreference(file, true)
  expect(readAttentionPreference(file)).toBe(true)
})

it('shares the computer’s settings file without touching the other settings', () => {
  writeUpdateSettings(file, { checkAutomatically: false })
  writeAttentionPreference(file, false)
  expect(readUpdateSettings(file, UPDATE_DEFAULTS)).toEqual({ checkAutomatically: false })
  writeUpdateSettings(file, { checkAutomatically: true })
  expect(readAttentionPreference(file)).toBe(false)
})

it('reads anything it does not understand as on', () => {
  writeFileSync(file, '{"attention":{"signals":"nope"}}')
  expect(readAttentionPreference(file)).toBe(true)
  writeFileSync(file, 'not json')
  expect(readAttentionPreference(file)).toBe(true)
  writeAttentionPreference(file, false)
  expect(JSON.parse(readFileSync(file, 'utf8'))).toEqual({ attention: { signals: false } })
})

it('fails the save, and leaves the file as it was, when the file is there and cannot be read', () => {
  // A directory where the file should be: present, and not readable as a file.
  mkdirSync(file)
  expect(() => writeAttentionPreference(file, false)).toThrow()
  expect(readAttentionPreference(file)).toBe(true)
})
