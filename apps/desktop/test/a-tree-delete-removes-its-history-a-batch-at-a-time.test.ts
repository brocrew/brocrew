import { afterEach, describe, expect, it, vi } from 'vitest'
import { aToolWatchingWorld } from './lib/tool-watching-world'
import { ToolWatchingResumeRuntime } from './lib/provider-double'
import { windowWriterSampler } from '../src/main/database/window-writer-stamp'

/**
 * Card 1638: deleting a long conversation's records first removes every row the delete does not
 * read, a batch at a time, and only then deletes the tree in one transaction. Between two batches
 * main answers other reads; the rows the delete's decisions read (its folds, and the messages its
 * files were sent in) stay until the end. That transaction tells the window once that everything
 * changed, instead of row by row. A delete that fails after a batch removed rows says so.
 */
const STREAMED = 2_500
const AS_THEY_WERE = 'BroCrew couldn’t delete its records, so they are as they were'
const PARTLY_GONE =
  'Couldn’t finish deleting. Most of its history is already gone. Delete again to finish.'

describe('a tree delete', () => {
  const world = aToolWatchingWorld({
    prefix: 'history-first',
    clockStart: 9_000_000,
    runtime: ToolWatchingResumeRuntime,
  })
  afterEach(() => vi.restoreAllMocks())

  /** A conversation with `streamed` streamed rows, one ask and one sent message, and a count. */
  const aLongConversation = async (streamed: number) => {
    const id = await world.personOpens('long-talker')
    const insert = world.db.prepare(
      `INSERT INTO events (id, session_id, generation, ordinal, type, payload, created_at)
       VALUES (?, ?, 0, ?, ?, ?, 9000000)`,
    )
    world.db.transaction(() => {
      const first = world.store.nextOrdinal(id)
      for (let n = 0; n < streamed; n++) {
        insert.run(
          `streamed-${n}`,
          id,
          first + n,
          n % 2 === 0 ? 'assistant_delta' : 'tool_result',
          n % 2 === 0
            ? '{"type":"assistant_delta","text":"fictional words"}'
            : '{"type":"tool_result","toolCallId":"fictional","output":"fictional output"}',
        )
      }
      insert.run(
        'asked',
        id,
        first + streamed,
        'user_turn',
        '{"type":"user_turn","text":"A fictional ask."}',
      )
      insert.run(
        'sent',
        id,
        first + streamed + 1,
        'message_sent',
        '{"type":"message_sent","to":"fictional-elsewhere","text":"A fictional note."}',
      )
    })()
    const left = (type: string) =>
      (
        world.db
          .prepare('SELECT count(*) AS n FROM events WHERE session_id = ? AND type = ?')
          .get(id, type) as { n: number }
      ).n
    const streamedLeft = () => left('assistant_delta') + left('tool_result')
    return { id, left, streamedLeft }
  }
  const deletes = (id: string) => world.host.deleteConversation(id, ['records'], world.window)

  it('removes its history a batch at a time, answering reads between batches', async () => {
    const { id, left, streamedLeft } = await aLongConversation(STREAMED)
    expect(streamedLeft()).toBe(STREAMED)

    // A read made each time main is free, while the delete runs.
    const between: { results: number; asked: number; sent: number }[] = []
    let reading = true
    const read = () => {
      if (!reading) return
      const streamed = streamedLeft()
      if (streamed > 0 && streamed < STREAMED && world.store.recordedOne(id) !== null)
        between.push({
          results: left('tool_result'),
          asked: left('user_turn'),
          sent: left('message_sent'),
        })
      setImmediate(read)
    }
    setImmediate(read)
    const deleted = await deletes(id)
    reading = false

    expect(deleted, JSON.stringify(deleted)).toMatchObject({ done: true, left: [] })
    expect(between.length).toBeGreaterThan(0)
    // Tool results go in the batches too, not only the kinds the history trim removes.
    expect(between.some(({ results }) => results < STREAMED / 2)).toBe(true)
    expect(between.every(({ asked, sent }) => asked === 1 && sent === 1)).toBe(true)
    expect(world.store.recordedOne(id)).toBeNull()
    expect(streamedLeft() + left('user_turn') + left('message_sent')).toBe(0)
  })

  it('says some history is gone when it fails after removing some, and deleting again finishes', async () => {
    const { id, left, streamedLeft } = await aLongConversation(STREAMED)
    vi.spyOn(world.store, 'deleteTheTree').mockImplementationOnce(() => {
      throw new Error('fictional failure')
    })
    expect(await deletes(id)).toMatchObject({ done: true, recordsKept: PARTLY_GONE })
    expect(world.store.recordedOne(id)).not.toBeNull()
    expect(streamedLeft()).toBe(0)
    expect(left('user_turn') + left('message_sent')).toBe(2)

    expect(await deletes(id)).toMatchObject({ done: true, recordsKept: null })
    expect(world.store.recordedOne(id)).toBeNull()
  })

  it('still says the records are as they were when it fails before removing any', async () => {
    const { id, left } = await aLongConversation(0)
    vi.spyOn(world.store, 'removeRowsBeforeTheDelete').mockReturnValue(0)
    vi.spyOn(world.store, 'deleteTheTree').mockImplementationOnce(() => {
      throw new Error('fictional failure')
    })
    const kept = await deletes(id)
    expect(kept).toMatchObject({ done: true })
    expect(kept.done && kept.recordsKept).toContain(AS_THEY_WERE)
    expect(left('user_turn')).toBe(1)
  })

  it('tells the window once that everything changed, and keeps its watch afterwards', async () => {
    const { id } = await aLongConversation(0)
    const sample = windowWriterSampler(world.db, () => true)
    const watching = () =>
      (
        world.db
          .prepare(`SELECT count(*) AS n FROM sqlite_temp_master WHERE type = 'trigger'`)
          .get() as { n: number }
      ).n
    const triggers = watching()
    const before = sample({ kind: 'listing' })!
    expect(await deletes(id)).toMatchObject({ done: true, recordsKept: null })
    const after = sample({ kind: 'listing' })!
    // Not which conversations changed, row by row: that everything did, so every reading is read again.
    expect(sample.touchedOwners!(before, after)).toBeNull()
    expect(sample.changedOwners!(before, after)).toBeNull()
    expect(watching()).toBe(triggers)
  })
})
