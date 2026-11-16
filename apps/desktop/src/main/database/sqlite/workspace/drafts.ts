import { join } from 'node:path'
import { conversationOfSlot, type SavedDrafts } from '../../../../shared/saved-drafts'
import type { AppDatabase } from '../../../db/connection'
import { savedDraftsFrom } from '../../../saved-drafts'
import type { DraftWriter } from '../../workspace'
import { importSideFile, objectIn } from './side-file-import'

export const SAVED_DRAFTS_FILE = 'drafts.json'

/** The kept drafts as one book (`{ version, drafts }`), for `saved-drafts.ts` to read. */
function savedDraftsBook(database: AppDatabase): unknown {
  const rows = database.prepare('SELECT entry FROM draft ORDER BY rowid').all() as {
    entry: string
  }[]
  return { version: 1, drafts: rows.map(({ entry }) => JSON.parse(entry) as unknown) }
}

/** Imports `drafts.json` from `userData` once, each entry with a slot kept as it was written. */
export async function importDraftsFile(database: AppDatabase, userData: string): Promise<void> {
  importSideFile(database, join(userData, SAVED_DRAFTS_FILE), (said) => {
    const insert = database.prepare('INSERT OR IGNORE INTO draft (slot, entry) VALUES (?, ?)')
    const listed = objectIn(said)['drafts']
    for (const entry of Array.isArray(listed) ? listed : []) {
      const slot = objectIn(entry)['slot']
      if (typeof slot === 'string') insert.run(slot, JSON.stringify(entry))
    }
  })
}

/**
 * The one writer of the drafts. Each save is one transaction: the slots it names are upserted over
 * their rows, keeping the fields this build does not read, and only an explicit removal deletes a
 * slot. Quit snapshots cannot clear slots. A save that fails is merged into the next one; a save
 * after the database closed is dropped.
 */
export function createSqliteDraftWriter(database: AppDatabase): DraftWriter {
  let quitting = false
  let expected = 0
  let arrived = 0
  let accepted = 0
  let saved = 0
  let lastSavedAt: number | null = null
  let lastFailed = false
  let failed: SavedDrafts | null = null
  const listeners = new Set<() => void>()

  const keep = (packet: SavedDrafts): void => {
    const was = database.prepare('SELECT entry FROM draft WHERE slot = ?')
    const upsert = database.prepare(
      'INSERT INTO draft (slot, entry) VALUES (?, ?) ON CONFLICT(slot) DO UPDATE SET entry = excluded.entry',
    )
    const remove = database.prepare('DELETE FROM draft WHERE slot = ?')
    database.transaction(() => {
      for (const slot of packet.cleared ?? []) remove.run(slot)
      for (const draft of packet.drafts) {
        const row = was.get(draft.slot) as { entry: string } | undefined
        const entry = row === undefined ? {} : objectIn(JSON.parse(row.entry))
        upsert.run(draft.slot, JSON.stringify({ ...entry, ...draft }))
      }
    })()
  }

  return {
    async write(raw) {
      if (typeof raw !== 'object' || raw === null || !Array.isArray((raw as SavedDrafts).drafts))
        return
      accepted += 1
      const packet = raw as SavedDrafts
      const slots = new Map(failed?.drafts.map((draft) => [draft.slot, draft]))
      const cleared = new Set(failed?.cleared)
      if (!quitting && Array.isArray(packet.cleared)) {
        for (const slot of packet.cleared) {
          if (typeof slot !== 'string' || conversationOfSlot(slot) === undefined) continue
          slots.delete(slot)
          cleared.add(slot)
        }
      }
      for (const draft of savedDraftsFrom(raw).drafts) {
        slots.set(draft.slot, draft)
        cleared.delete(draft.slot)
      }
      const next = { drafts: [...slots.values()], cleared: [...cleared] }
      if (expected > 0 && packet.last === true) arrived += 1
      if (!database.open) {
        failed = null
      } else {
        try {
          keep(next)
          failed = null
          lastFailed = false
          saved += 1
          lastSavedAt = Date.now()
        } catch (error) {
          console.warn(`the unsent drafts could not be saved: ${String(error)}`)
          failed = next
          lastFailed = true
        }
      }
      for (const listener of listeners) listener()
    },

    async expectQuitSaves(windows) {
      const book = database.open ? savedDraftsFrom(savedDraftsBook(database)).drafts : []
      console.info(
        'BroCrew draft save status:',
        JSON.stringify({
          accepted,
          saved,
          lastSavedAt,
          slots: book.map((draft) => ({
            slot: draft.slot,
            characters: draft.text.length,
            attachments: draft.attached.length,
          })),
          characters: book.reduce((sum, draft) => sum + draft.text.length, 0),
        }),
      )
      quitting = true
      expected = windows
      arrived = 0
    },

    quitSaves() {
      if (arrived >= expected) return Promise.resolve(lastFailed ? 'failed' : 'saved')
      return new Promise((resolve) => {
        const check = (): void => {
          if (arrived >= expected) finish(lastFailed ? 'failed' : 'saved')
        }
        function finish(outcome: 'saved' | 'failed'): void {
          listeners.delete(check)
          resolve(outcome)
        }
        listeners.add(check)
      })
    },
  }
}

export async function readSavedDraftsBook(database: AppDatabase): Promise<unknown> {
  return savedDraftsBook(database)
}
