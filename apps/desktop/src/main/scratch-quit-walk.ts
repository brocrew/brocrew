// Used only by the scratch workflow. No provider or network is part of this walk.
import { existsSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { app } from 'electron'
import type { AppDatabase } from './db/connection'
import type { SessionStore } from './db/session-store'
import type { PastWorkSearchReader } from './database/past-work-search-reader'

const history = 'quit-walk-history'
const held = 'quit-walk-held'
const marked = 'quit-walk-marked'
const turns = 12_000

export function startQuitWalk(
  db: AppDatabase,
  store: SessionStore,
  reader: PastWorkSearchReader,
): void {
  const root = process.env.SCRATCH_QUIT_WALK
  if (!root) return
  const mark = (step: string, evidence: object = {}) => {
    writeFileSync(join(root, step + '.json'), JSON.stringify({ at: Date.now(), ...evidence }))
  }
  const mode = process.env.SCRATCH_QUIT_MODE
  if (mode !== 'reopen') {
    const count = mode === 'idle' ? 3 : 10_000
    const began = Date.now()
    const sample = JSON.stringify({
      type: 'user_turn',
      attribution: 'app_authored',
      relayedFrom: 'fictional-sender',
      says: 'note',
      text: 'Fictional note about the work. '.repeat(290),
    })
    db.transaction(() => {
      const add = (id: string) =>
        store.create({
          id,
          provider: 'codex',
          profileId: 'fictional-reader',
          cwd: root,
          approvalMode: 'ask',
        })
      for (const id of [history, held, marked]) add(id)
      for (let n = 3; n < count; n++) add(`quit-walk-idle-${n}`)
      if (mode !== 'idle') {
        db.prepare(
          `
          WITH RECURSIVE rows(n) AS (SELECT 0 UNION ALL SELECT n+1 FROM rows WHERE n+1<@turns)
          INSERT INTO events (id, session_id, generation, ordinal, type, payload, created_at)
          SELECT 'quit-walk-turn-' || n, @history, 0, n, 'user_turn', @sample, @began + n FROM rows
        `,
        ).run({ turns, history, sample, began: began - 60_000 })
      }
    })()
    mark('seeded', { count, turns: mode === 'idle' ? 0 : turns, ms: Date.now() - began })
  }
  const control = setInterval(() => {
    if (
      existsSync(join(root, 'begin')) &&
      !existsSync(join(root, 'begun.json')) &&
      mode !== 'reopen'
    ) {
      for (const id of [held, marked]) {
        store.append(
          id,
          store.nextOrdinal(id),
          {
            type: 'message_queued',
            messageId: id,
            kind: 'work',
            text: `Keep these words: ${id}`,
          },
          Date.now(),
        )
      }
      // Positive recovery control: one previously recorded quit and one absent quit record.
      store.closedByTheQuit([marked], Date.now())
      db.prepare('INSERT INTO draft(slot, entry) VALUES (?, ?)').run(
        `session:${held}`,
        JSON.stringify({
          slot: `session:${held}`,
          text: 'Keep this draft through the quit.',
          attached: [],
        }),
      )
      mark('begun')
      if (mode !== 'idle') {
        void reader
          .readTranscript(history, {
            back: 2,
            search: null,
            from: { is: 'a-conversation', conversation: 'fictional-sender' },
          })
          .then(
            (page) => mark('read-result', { matched: page.matched }),
            (error: Error) => mark('read-result', { error: error.message }),
          )
      }
    }
    for (const step of ['first-quit', 'repeat-quit']) {
      if (existsSync(join(root, step)) && !existsSync(join(root, step + '.json'))) {
        mark(step)
        app.quit()
      }
    }
  }, 25)
  control.unref()
}
