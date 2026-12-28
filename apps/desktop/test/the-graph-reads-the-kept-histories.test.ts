import { expect, it, onTestFinished } from 'vitest'
import { WindowReadCache } from '../src/main/database/window-read-cache'
import type { WindowReadQuery, WindowReadResult } from '../src/main/database/window-read-protocol'
import { windowWriterSampler } from '../src/main/database/window-writer-stamp'
import { WindowReadEngine } from '../src/main/db/window-read-engine'
import type { TranscriptEvent } from '../src/shared/conversation-events'
import { filesLibraryFixture } from './helpers/files-library-fixture'
import { aFoldCountingEngine } from './helpers/fold-counting-engine'

/**
 * The Graph's two reads take the histories the worker keeps for the conversation list (card 1484).
 * No page is kept: each is put together anew, so it must be the page a worker that keeps nothing
 * gives, whatever was written before or while it was read.
 */
const PIECES = 3

function aWorkspace(conversations: number) {
  const f = filesLibraryFixture()
  onTestFinished(() => f.close())
  const ids = Array.from({ length: conversations }, (_, n) => `fictional-${n}`)
  let at = 1_000
  const write = (id: string, event: object) =>
    f.store.append(id, f.store.nextOrdinal(id), event as TranscriptEvent, at++)
  const ask = (id: string, requestId: string, piece: string) => {
    write(id, {
      type: 'question_asked',
      requestId,
      prompt: 'Which?',
      questions: [{ id: 'one', prompt: 'Which?', options: [{ label: 'Keep' }] }],
      piece,
    })
    write(id, { type: 'request_routed', requestId, to: 'a-person', parent: null, piece })
  }
  ids.forEach((id, n) => {
    f.store.create({
      id,
      provider: 'codex',
      profileId: 'brobot',
      cwd: f.directory,
      approvalMode: 'ask',
      ...(n < 3 ? {} : { parentSessionId: ids[n % 3]! }),
    })
    for (let piece = 0; piece < PIECES; piece++)
      write(id, {
        type: 'work_given',
        piece: `${id}-piece-${piece}`,
        label: `W${n + 1}.${piece + 1}`,
        parent: null,
        givenBy: ids[(n + piece) % ids.length],
        title: 'A fictional piece',
        brief: 'What is wanted and why.',
      })
    if (n % 2 === 0) ask(id, `${id}-first`, `${id}-piece-0`)
  })

  const sample = windowWriterSampler(f.db, () => true)
  const { engine, counted } = aFoldCountingEngine(f.file)
  const fresh = new WindowReadEngine(f.file)
  onTestFinished(() => fresh.close())
  const asked: WindowReadQuery[] = []
  let whileRead: (() => void) | undefined
  const cache = new WindowReadCache({
    windowReader: () => ({
      read: async (query) => {
        asked.push(query)
        const answer = engine.read(query)
        whileRead?.()
        return answer
      },
      close: async () => {},
    }),
    windowWriterStamp: () => sample,
    limitsWriterStamp: () => undefined,
    checkCommitted: () => {},
    closed: () => false,
    now: () => at,
    publicationEpoch: () => ({ run: 'fictional', n: 0 }),
    publicationSeq: () => 0,
    keepWindowFoldCheckpoint: async () => false,
  })
  const pages = {
    'the first page': {
      kind: 'forest',
      asked: {
        scope: { is: 'the-workspace', window: 'all' },
        measuredFrom: 1_000_000,
        running: [],
        hidden: [],
        insteadOf: [],
      },
    },
    'a later page': { kind: 'forest-nodes', conversations: ids, drawn: ids, hidden: [] },
  } satisfies Record<string, WindowReadQuery>
  return {
    f,
    ids,
    write,
    ask,
    fresh,
    engine,
    counted,
    asked,
    pages,
    page: (query: WindowReadQuery): Promise<WindowReadResult> =>
      cache.query(query, (result) => result),
    whileItIsRead: (run: (() => void) | undefined) => {
      whileRead = run
    },
  }
}

const reuseOf = (query: WindowReadQuery) => ('reuse' in query ? query.reuse : undefined)

it.each(['the first page', 'a later page'] as const)(
  '%s works no history out again when nothing moved',
  async (name) => {
    const w = aWorkspace(12)
    await w.page({ kind: 'listing' })
    await w.page(w.pages[name])
    w.counted.rows = 0
    const answer = await w.page(w.pages[name])
    expect(reuseOf(w.asked.at(-1)!)).toBeDefined()
    expect(w.counted.rows).toBe(0)
    expect(answer).toEqual(w.fresh.read(w.pages[name]))
  },
)

it.each(['the first page', 'a later page'] as const)(
  '%s follows what waits on the person, when only that moves',
  async (name) => {
    const w = aWorkspace(6)
    await w.page({ kind: 'listing' })
    const before = await w.page(w.pages[name])
    w.ask(w.ids[5]!, 'the-only-question', `${w.ids[5]}-piece-1`)
    const asked = await w.page(w.pages[name])
    expect(asked).not.toEqual(before)
    expect(asked).toEqual(w.fresh.read(w.pages[name]))
    w.write(w.ids[5]!, { type: 'request_resolved', id: 'the-only-question' })
    const answered = await w.page(w.pages[name])
    expect(answered).not.toEqual(asked)
    expect(answered).toEqual(w.fresh.read(w.pages[name]))
    expect(w.asked.slice(1).every((query) => reuseOf(query) !== undefined)).toBe(true)
  },
)

it('every page is the one a fresh reading gives, whatever was written before it', async () => {
  const w = aWorkspace(30)
  await w.page({ kind: 'listing' })
  let seed = 11
  const pick = (n: number): number => (seed = (seed * 48271) % 2147483647) % n
  let n = 0
  const aPieceOf = (id: string): string => `${id}-piece-${pick(PIECES)}`
  const writes: ((id: string) => void)[] = [
    (id) => w.write(id, { type: 'work_status_set', piece: aPieceOf(id), status: `Step ${n}` }),
    (id) =>
      w.write(id, { type: 'work_retitled', piece: aPieceOf(id), title: `Title ${n}`, by: id }),
    (id) =>
      w.write(id, {
        type: 'work_replied',
        piece: aPieceOf(id),
        outcome: 'done',
        summary: 'Done',
        resources: [],
      }),
    // What waits on the person moves alone: a question comes, and its answer.
    (id) => w.ask(id, `asked-${n}`, aPieceOf(id)),
    (id) => w.write(id, { type: 'request_resolved', id: `${id}-first` }),
    (id) => w.write(id, { type: 'assistant_delta', text: 'made-up words' }),
    // A row rewritten in place, and a conversation moved under another.
    (id) =>
      void w.f.db
        .prepare(
          `UPDATE events SET payload = json_set(payload, '$.title', ?)
            WHERE session_id = ? AND type = 'work_given' AND json_extract(payload, '$.piece') = ?`,
        )
        .run(`Rewritten ${n}`, id, `${id}-piece-1`),
    (id) =>
      void w.f.db
        .prepare('UPDATE provider_session SET parent_session_id = ? WHERE id = ?')
        .run(w.ids[pick(3)], id),
  ]
  let hiddenChangesShow = 0
  for (let round = 0; round < 30; round++) {
    for (let write = 0; write < 4; write++) {
      n++
      writes[pick(writes.length)]!(w.ids[3 + pick(w.ids.length - 3)]!)
    }
    for (const query of Object.values(w.pages)) {
      const expected = w.fresh.read(query)
      // The same page when the worker isn't told what was rewritten: it has to differ at times,
      // or this test would not notice a history that is out of date.
      const kept = reuseOf(w.asked.filter((one) => reuseOf(one) !== undefined).at(-1) ?? query)
      if (kept !== undefined) {
        const untold = w.engine.read({ ...query, reuse: { token: kept.token, changed: [] } })
        if (JSON.stringify(untold) !== JSON.stringify(expected)) hiddenChangesShow++
      }
      expect(await w.page(query)).toEqual(expected)
      expect(reuseOf(w.asked.at(-1)!)).toBeDefined()
    }
  }
  expect(hiddenChangesShow).toBeGreaterThan(0)
})

it.each(['the first page', 'a later page'] as const)(
  '%s is read once more, afresh, when a history is rewritten while it is read',
  async (name) => {
    const w = aWorkspace(6)
    await w.page({ kind: 'listing' })
    w.asked.length = 0
    let n = 0
    // Every read is overtaken, so the page has to be taken from the second one.
    w.whileItIsRead(() => {
      w.f.db
        .prepare(
          `UPDATE events SET payload = json_set(payload, '$.title', ?)
            WHERE session_id = ? AND type = 'work_given'`,
        )
        .run(`Rewritten ${++n}`, w.ids[4])
    })
    const answer = await w.page(w.pages[name])
    expect(w.asked.map((query) => reuseOf(query) !== undefined)).toEqual([true, false])
    expect(JSON.stringify(answer)).toContain('Rewritten 1')
  },
)

it.each(['the first page', 'a later page'] as const)(
  '%s still answers when a new row overtakes it, and then a rewrite',
  async (name) => {
    const w = aWorkspace(6)
    await w.page({ kind: 'listing' })
    w.asked.length = 0
    w.whileItIsRead(() => {
      if (w.asked.length === 1) return w.write(w.ids[4]!, { type: 'status', state: 'working' })
      w.f.db
        .prepare(
          `UPDATE events SET payload = json_set(payload, '$.title', ?)
            WHERE session_id = ? AND type = 'work_given'`,
        )
        .run(`Rewritten ${w.asked.length}`, w.ids[4])
    })
    const answer = await w.page(w.pages[name])
    expect(w.asked.map((query) => reuseOf(query) !== undefined)).toEqual([true, true, false])
    expect(JSON.stringify(answer)).toContain('Rewritten 2')
  },
)

it.each(['the first page', 'a later page'] as const)(
  "%s isn't read twice for the words of an agent at work",
  async (name) => {
    const w = aWorkspace(6)
    await w.page({ kind: 'listing' })
    w.asked.length = 0
    w.whileItIsRead(() => w.write(w.ids[4]!, { type: 'assistant_delta', text: 'made-up words' }))
    await w.page(w.pages[name])
    expect(w.asked).toHaveLength(1)
  },
)
