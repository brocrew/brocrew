import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, expect, it } from 'vitest'
import { applyMigrations } from '../src/main/db/migrate'
import { openDatabase } from '../src/main/db/connection'
import { seedWindowWorkspace } from './helpers/fictional-window-workspace'

const here = dirname(fileURLToPath(import.meta.url))
let directory: string | undefined

afterEach(() => {
  if (directory !== undefined) rmSync(directory, { recursive: true, force: true })
  directory = undefined
})

it('the fictional scale seed writes every user turn with its text, as a real one has', () => {
  directory = mkdtempSync(join(tmpdir(), 'fictional-seed-shape-'))
  const db = openDatabase(join(directory, 'seed.sqlite'))
  try {
    applyMigrations(db, join(here, '../src/main/db/migrations'))
    const scale = seedWindowWorkspace(db, directory, { conversations: 2, turnsPerConversation: 3 })
    const turns = (
      db.prepare("SELECT payload FROM events WHERE type = 'user_turn'").all() as {
        payload: string
      }[]
    ).map((row) => JSON.parse(row.payload) as Record<string, unknown>)

    expect(turns).toHaveLength(scale.turns)
    for (const turn of turns) {
      expect(turn.type).toBe('user_turn')
      expect(typeof turn.text).toBe('string')
      expect((turn.text as string).length).toBe(scale.textCharacters)
    }
  } finally {
    db.close()
  }
})
