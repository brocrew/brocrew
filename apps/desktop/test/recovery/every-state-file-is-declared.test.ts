import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { RESTORE_RULES } from '../../src/main/recovery/contract'
import { DATABASE_FILE, familyOf, isSafeName } from '../../src/main/recovery/layout'
import { APP_STATE_FILES } from '../../src/main/recovery/state-files'
import { NOT_STATE } from './lib/not-state'
import { namesOnTheWorkspace } from './lib/names-on-the-workspace'

const MAIN = fileURLToPath(new URL('../../src/main', import.meta.url))
// The main process also names places by constants it imports from the shared vocabulary.
const SHARED = fileURLToPath(new URL('../../src/shared', import.meta.url))

function declared(name: string): boolean {
  if (APP_STATE_FILES.some((file) => file.name === name)) return true
  return NOT_STATE.some((entry) => {
    if (entry.name === name) return true
    if (!entry.name.includes('*')) return false
    const pattern = entry.name
      .split('*')
      .map((part) => part.replace(/[.+?^${}()|[\]\\]/g, '\\$&'))
      .join('.*')
    return new RegExp(`^${pattern}$`).test(name)
  })
}

describe('the registry', () => {
  const every = [...APP_STATE_FILES, ...NOT_STATE]

  it('names each thing once, with a reason', () => {
    const names = every.map((entry) => entry.name)
    expect(new Set(names).size).toBe(names.length)
    for (const entry of every) expect(entry.why.trim().length, entry.name).toBeGreaterThan(10)
  })

  it('gives each state file a restore rule and a name that is one plain file name', () => {
    for (const file of APP_STATE_FILES) {
      expect(RESTORE_RULES, file.name).toContain(file.restore)
      expect(isSafeName(file.name), file.name).toBe(true)
    }
    expect(APP_STATE_FILES.find((file) => file.name === 'drafts.json')?.restore).toBe(
      'with-the-database',
    )
  })

  it('keeps the database and its sidecars out of the state files', () => {
    for (const member of familyOf(DATABASE_FILE)) expect(declared(member), member).toBe(true)
    for (const member of familyOf(DATABASE_FILE)) {
      expect(APP_STATE_FILES.some((file) => file.name === member)).toBe(false)
    }
  })
})

describe('what the app puts in a workspace', () => {
  const undeclared = (root: string) =>
    [...namesOnTheWorkspace(root, [SHARED]).names].filter(([name]) => !declared(name))

  it('is each declared as state or as not state', () => {
    expect(undeclared(MAIN)).toEqual([])
  })

  it('names each place by a quoted name or a constant holding one', () => {
    expect(namesOnTheWorkspace(MAIN, [SHARED]).unread).toEqual([
      // Looks for each file builds before 0.2.18 kept, by the names in its own list.
      'database/sqlite/workspace/side-file-import.ts: name',
      // Reads the list of workspaces, which sits beside them.
      'dock-label.ts: basename(listFile)',
      // Writes the state files, by their declared names.
      'recovery/layout.ts: segment(file.name)',
    ])
  })

  it('shows a file the app would write that no list declares', () => {
    const root = mkdtempSync(join(tmpdir(), 'brocrew-names-'))
    try {
      writeFileSync(
        join(root, 'planted.ts'),
        [
          "const PLANTED_FILE = 'a-planted-file.json'",
          'export const plant = (userData: string) =>',
          "  writeFileSync(join(userData, PLANTED_FILE), '')",
          'export const plantAnother = (userData: string, which: string) =>',
          "  writeFileSync(join(userData, `${which}.json`), '')",
        ].join('\n'),
      )
      expect(undeclared(root)).toEqual([['a-planted-file.json', ['planted.ts']]])
      expect(namesOnTheWorkspace(root).unread).toEqual(['planted.ts: `${which}.json`'])
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })
})
