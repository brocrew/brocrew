import { describe, expect, it } from 'vitest'
import { aToolWatchingWorld } from './lib/tool-watching-world'
import { ToolWatchingResumeRuntime } from './lib/provider-double'

/**
 * Card 1638: deleting a long conversation's records first removes the rows the history trim
 * removes, a batch at a time, and only then deletes the tree in one transaction. Between two
 * batches main answers other reads; the rows the delete's decisions read stay until the end.
 */
const STREAMED = 2_500

describe('a tree delete', () => {
  const world = aToolWatchingWorld({
    prefix: 'history-first',
    clockStart: 9_000_000,
    runtime: ToolWatchingResumeRuntime,
  })

  it('removes its history a batch at a time, answering reads between batches', async () => {
    const id = await world.personOpens('long-talker')
    const insert = world.db.prepare(
      `INSERT INTO events (id, session_id, generation, ordinal, type, payload, created_at)
       VALUES (?, ?, 0, ?, ?, ?, 9000000)`,
    )
    world.db.transaction(() => {
      const first = world.store.nextOrdinal(id)
      for (let n = 0; n < STREAMED; n++) {
        insert.run(
          `streamed-${n}`,
          id,
          first + n,
          'assistant_delta',
          '{"type":"assistant_delta","text":"fictional words"}',
        )
      }
      insert.run(
        'asked',
        id,
        first + STREAMED,
        'user_turn',
        '{"type":"user_turn","text":"A fictional ask."}',
      )
    })()
    const left = (type: string) =>
      (
        world.db
          .prepare('SELECT count(*) AS n FROM events WHERE session_id = ? AND type = ?')
          .get(id, type) as { n: number }
      ).n
    expect(left('assistant_delta')).toBe(STREAMED)

    // A read made each time main is free, while the delete runs.
    const between: { streamed: number; asked: number }[] = []
    let reading = true
    const read = () => {
      if (!reading) return
      const streamed = left('assistant_delta')
      if (streamed > 0 && streamed < STREAMED && world.store.recordedOne(id) !== null)
        between.push({ streamed, asked: left('user_turn') })
      setImmediate(read)
    }
    setImmediate(read)
    const deleted = await world.host.deleteConversation(id, ['records'], world.window)
    reading = false

    expect(deleted, JSON.stringify(deleted)).toMatchObject({ done: true, left: [] })
    expect(between.length).toBeGreaterThan(0)
    expect(between.every(({ asked }) => asked === 1)).toBe(true)
    expect(world.store.recordedOne(id)).toBeNull()
    expect(left('assistant_delta') + left('user_turn')).toBe(0)
  })
})
