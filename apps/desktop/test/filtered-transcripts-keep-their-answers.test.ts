import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { expect, it } from 'vitest'
import type { TranscriptRead } from '../src/shared/last-exchange'
import { bundleAWorker } from './helpers/bundle-a-worker'
import { world } from './profile-past-work-search-fixtures'

const session = 'fictional-conversation'
const sender = {
  attribution: 'app_authored',
  relayedFrom: 'fictional-sender',
  says: 'note',
} as const
const from = { is: 'a-conversation', conversation: sender.relayedFrom } as const
const piece = 'fictional-piece'
const at = 1_800_000_000_000

it('keeps the old pages and counts for sender, piece and search filters', () => {
  const { db, store, create, append } = world()
  create(session)
  append(session, { type: 'user_turn', ...sender, drives: piece, text: 'Old note' })
  append(session, { type: 'assistant_message', text: 'Éclair answer' })
  append(session, { type: 'user_turn', text: 'Unreadable opening' })
  db.prepare('UPDATE events SET payload = ? WHERE session_id = ? AND ordinal = 2').run('{', session)
  append(session, {
    type: 'user_turn',
    text: 'Several messages',
    parts: [
      { ...sender, text: 'A note about another piece' },
      { text: 'My note about this piece', drives: piece },
    ],
  })
  append(session, { type: 'assistant_message', text: 'Another éclair answer' })
  append(session, { type: 'user_turn', ...sender, drives: piece, text: 'Newest note' })
  append(session, { type: 'user_turn', text: 'Éclair from the person' })

  const allTurns = store.transcript(session, { back: 20, search: null }).turns
  expect(allTurns.map((turn) => turn.at)).toEqual([0, 2, 3, 5, 6])
  const cases: [TranscriptRead, number[], number][] = [
    [{ back: 2, search: null, from }, [3, 5], 3],
    [{ back: 1, search: null, from, before: 5 }, [3], 2],
    [{ back: 1, search: null, from, about: piece }, [5], 2],
    [{ back: 20, search: null, about: piece }, [0, 3, 5], 3],
    [{ back: 20, search: 'ÉCLAIR', from, kind: 'answers' }, [0, 3], 2],
    [{ back: 20, search: 'ÉCLAIR', from, kind: 'received' }, [], 0],
    [{ back: 20, search: null, from, since: at, until: at + 3 }, [0, 3], 2],
    [{ back: 20, search: null, from: { is: 'a-person' } }, [3, 6], 2],
  ]
  for (const [read, ordinals, matched] of cases) {
    expect(store.transcript(session, read), JSON.stringify(read)).toEqual({
      turns: allTurns.filter((turn) => ordinals.includes(turn.at)),
      matched,
      older: matched > ordinals.length,
    })
  }
})

it('answers a long filtered transcript in the real reader within the heap budget', async () => {
  const { db, directory, file, create } = world()
  create(session)
  const turns = 12_000
  const payload = JSON.stringify({
    type: 'user_turn',
    ...sender,
    text: 'Fictional note about the work. '.repeat(290),
  })
  db.prepare(
    `WITH RECURSIVE rows(n) AS (SELECT 0 UNION ALL SELECT n + 1 FROM rows WHERE n + 1 < @turns)
     INSERT INTO events (id, session_id, generation, ordinal, type, payload, created_at)
     SELECT 'fictional-turn-' || n, @session, 0, n, 'user_turn', @payload, @at + n FROM rows`,
  ).run({ turns, session, payload, at })
  const bundle = await bundleAWorker(
    'src/main/db/past-work-search.worker.ts',
    directory,
    'transcript-reader.cjs',
  )
  // V8 can terminate a capped worker during a native call. A native abort must only
  // fail this test, so the worker belongs to a separate process.
  const child = await bundleAWorker(
    'test/fixtures/filtered-transcript.child.ts',
    directory,
    'transcript-check.cjs',
  )
  const query: TranscriptRead = { back: 2, search: null, from }
  const { stdout } = await promisify(execFile)(
    process.execPath,
    [child, bundle, file, session, JSON.stringify(query)],
    { timeout: 25_000, killSignal: 'SIGKILL' },
  )
  expect(JSON.parse(stdout)).toEqual({
    matched: turns,
    older: true,
    ordinals: [turns - 2, turns - 1],
  })
}, 30_000)
