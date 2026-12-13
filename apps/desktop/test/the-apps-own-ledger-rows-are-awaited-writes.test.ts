import { describe, expect, it } from 'vitest'
import type { RuntimeHost } from '../src/main/runtime/runtime-host'
import type { RuntimeEventMessage } from '../src/shared/runtime-ipc'
import { RecordingSink } from './lib/host-fixture'
import { hostsOverAScratchDatabase } from './lib/hosts-over-a-scratch-database'
import { appendsATurnLater } from './lib/ledger-appends-a-turn-later'

/**
 * Card 327 W7, row 1: a row this app writes into the ledger of a conversation nothing runs is in that
 * ledger, at its next ordinal, by the time the door that wrote it answers. A window looking at the
 * conversation is shown the row once it is down, never before and never for a row that failed. Two
 * writes in flight take their ordinals, and are shown, in the order they were asked for.
 */
const scratch = hostsOverAScratchDatabase('fictional-own-ledger-rows-')

interface LedgerRow {
  readonly ordinal: number
  readonly type: string
  readonly payload: string
}

function rowsOf(sessionId: string, type: string): LedgerRow[] {
  return scratch.db
    .prepare(
      `SELECT ordinal, type, payload FROM events WHERE session_id = ? AND type = ? ORDER BY ordinal`,
    )
    .all(sessionId, type) as LedgerRow[]
}

function lastOrdinalOf(sessionId: string): number {
  const row = scratch.db
    .prepare(`SELECT MAX(ordinal) AS last FROM events WHERE session_id = ?`)
    .get(sessionId) as { last: number | null }
  return row.last ?? -1
}

function shown(window: RecordingSink, sessionId: string, type: string): RuntimeEventMessage[] {
  return window.messages.filter(
    (message) => message.sessionId === sessionId && message.event.type === type,
  )
}

function theOwnRowCases(made: (host: RuntimeHost) => RuntimeHost): void {
  /** A conversation nothing runs, with a window looking at its record. */
  async function resting(): Promise<{
    host: RuntimeHost
    sessionId: string
    window: RecordingSink
  }> {
    const first = scratch.host()
    const { sessionId } = await first.createSession(
      { provider: 'claude', model: 'fake-claude-a' },
      new RecordingSink('webContents:1'),
    )
    await first.closeAll()
    const host = made(scratch.host())
    const window = new RecordingSink('webContents:2')
    await host.look(sessionId, window, false)
    return { host, sessionId, window }
  }

  it('a title a person gives it is in its ledger, at its next ordinal, when the rename answers', async () => {
    const { host, sessionId, window } = await resting()
    const before = lastOrdinalOf(sessionId)
    const answer = await host.renameConversation(
      { conversation: sessionId, title: 'Fictional title' },
      { kind: 'person' },
    )
    expect(answer).toMatchObject({ ok: true, title: 'Fictional title' })
    const titled = rowsOf(sessionId, 'titled')
    expect(titled.map((row) => row.ordinal)).toEqual([before + 1])
    expect(JSON.parse(titled[0]!.payload)).toMatchObject({ title: 'Fictional title' })
    expect(shown(window, sessionId, 'titled').map((message) => message.ordinal)).toEqual([
      before + 1,
    ])
  })

  it('current rules a person sets are in its ledger when the door answers', async () => {
    const { host, sessionId } = await resting()
    const before = lastOrdinalOf(sessionId)
    expect(
      await host.setCurrentRulesForAPerson({ conversation: sessionId, text: 'fictional rules' }),
    ).toEqual({ ok: true })
    const set = rowsOf(sessionId, 'current_rules_set')
    expect(set.map((row) => row.ordinal)).toEqual([before + 1])
    expect(JSON.parse(set[0]!.payload)).toMatchObject({ text: 'fictional rules' })
  })

  it('a compaction a person asks of it is in its ledger when the door answers', async () => {
    const { host, sessionId } = await resting()
    const before = lastOrdinalOf(sessionId)
    await host.compactForAPerson(sessionId)
    const pending = rowsOf(sessionId, 'pending_compaction')
    expect(pending.map((row) => row.ordinal)).toEqual([before + 1])
  })

  it('two titles asked for together take consecutive ordinals, and are shown, in that order', async () => {
    const { host, sessionId, window } = await resting()
    const before = lastOrdinalOf(sessionId)
    const [first, second] = await Promise.all([
      host.renameConversation(
        { conversation: sessionId, title: 'Fictional first' },
        { kind: 'person' },
      ),
      host.renameConversation(
        { conversation: sessionId, title: 'Fictional second' },
        { kind: 'person' },
      ),
    ])
    expect([first, second]).toMatchObject([{ ok: true }, { ok: true }])
    const titled = rowsOf(sessionId, 'titled')
    expect(titled.map((row) => [row.ordinal, JSON.parse(row.payload).title])).toEqual([
      [before + 1, 'Fictional first'],
      [before + 2, 'Fictional second'],
    ])
    expect(
      shown(window, sessionId, 'titled').map((message) => [
        message.ordinal,
        (message.event as { title: string }).title,
      ]),
    ).toEqual([
      [before + 1, 'Fictional first'],
      [before + 2, 'Fictional second'],
    ])
  })

  it('a title whose row could not be written is refused, kept out of the ledger and shown to nobody', async () => {
    const { host, sessionId, window } = await resting()
    scratch.db.exec(`
      CREATE TEMP TRIGGER stop_the_title BEFORE INSERT ON events WHEN NEW.type = 'titled'
      BEGIN SELECT RAISE(ABORT, 'fictional title write was interrupted'); END
    `)
    try {
      await expect(
        host.renameConversation(
          { conversation: sessionId, title: 'Fictional lost' },
          { kind: 'person' },
        ),
      ).rejects.toThrow('Could not record the conversation title.')
    } finally {
      scratch.db.exec('DROP TRIGGER stop_the_title')
    }
    expect(rowsOf(sessionId, 'titled')).toEqual([])
    expect(shown(window, sessionId, 'titled')).toEqual([])
  })
}

describe('a row this app writes into a resting conversation is down when its door answers', () => {
  theOwnRowCases((host) => host)
})

describe('…when each append starts a turn later', () => {
  theOwnRowCases(appendsATurnLater)
})
