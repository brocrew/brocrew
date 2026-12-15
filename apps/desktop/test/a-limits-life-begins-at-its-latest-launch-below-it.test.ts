import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Provider } from '@brobot2/shared'
import type { AppDatabase } from '../src/main/db/connection'
import { createSessionStore, type SessionStore } from '../src/main/db/session-store'
import { scratchStore, storedConversation } from './helpers/scratch-host'

/**
 * # A provider limit's life · when the life that recorded a limit began
 *
 * `providerLimitsSeen(now, signInChangedAt)` drops a limit recorded after its provider's sign-in
 * changed when the life that recorded it began before the change. That life's start is the latest
 * `created_at` among the conversation's `launched` rows whose ordinal is below the limit's, read
 * across every generation.
 *
 * | § | what it pins | why the existing tests do not reach it |
 * |---|---|---|
 * | 1 | of two launches below the limit, the later one counts: a relaunch after the change keeps the limit | every existing conversation has one launch, at ordinal 0 |
 * | 2 | a launch above the limit's ordinal is not its life | same: nothing is launched after a limit |
 * | 3 | a limit in a rebuilt generation takes its life from the launches of the generation before | every existing row is in generation 0 |
 * | 4 | a launch at the limit's own ordinal (in another generation) is not below it | same |
 * | 5 | the life is one launch row: reading ahead and reading never load a conversation's launch history (card 1213) | a cold read of 1,265 launches held the window for about a second |
 *
 * Rows are written straight into `events` so each one's generation, ordinal and stamp is exact.
 */

/** A Claude limit as the Claude adapter words a `rejected`. */
const claudeWall = (window: string, resetsAt: number): string =>
  `claude is rate-limited (${window}) — the turn may stall until it resets; resets ${new Date(resetsAt).toISOString()}`

/** The instant the sign-in changed. Fixed, so every boundary is exact. */
const CHANGED = Date.UTC(2026, 9, 5, 9, 0)
const NOW = CHANGED + 60_000
const RESETS = CHANGED + 2 * 86_400_000
const BEFORE = CHANGED - 60_000
const AFTER = CHANGED + 500
const RECORDED = CHANGED + 1_000

describe('a provider limit’s life begins at the latest launch below it', () => {
  let dir: string
  let db: AppDatabase
  let store: SessionStore
  let rows = 0
  let close: () => void

  beforeEach(() => {
    ;({ folder: dir, db, store, close } = scratchStore('brobot2-limit-life-'))
  })

  afterEach(() => close())

  function aConversation(id: string): string {
    storedConversation(store, id, { cwd: dir })
    return id
  }

  function insert(
    sessionId: string,
    generation: number,
    ordinal: number,
    type: string,
    payload: string,
    at: number,
  ): void {
    db.prepare(
      `INSERT INTO events (id, session_id, generation, ordinal, type, payload, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
    ).run(`evt_life_${String(++rows)}`, sessionId, generation, ordinal, type, payload, at)
  }

  const launch = (sessionId: string, generation: number, ordinal: number, at: number): void =>
    insert(sessionId, generation, ordinal, 'launched', JSON.stringify({ type: 'launched' }), at)

  const limit = (sessionId: string, generation: number, ordinal: number, window: string): void =>
    insert(
      sessionId,
      generation,
      ordinal,
      'error',
      JSON.stringify({ type: 'error', message: claudeWall(window, RESETS), fatal: false }),
      RECORDED,
    )

  /** What stands, as `provider:window`, sorted. */
  const standing = (signInChangedAt?: ReadonlyMap<Provider, number>): string[] =>
    store
      .providerLimitsSeen(NOW, signInChangedAt)
      .rows.map((one) => `${one.provider}:${one.window}`)
      .sort()

  const changed = (): ReadonlyMap<Provider, number> =>
    new Map<Provider, number>([['claude', CHANGED]])

  it('⚑ relaunched after the change, below the limit → the limit stands; ⛔ one launch before the change → dropped', () => {
    const relaunched = aConversation('sess_relaunched')
    launch(relaunched, 0, 0, BEFORE)
    launch(relaunched, 0, 1, AFTER)
    limit(relaunched, 0, 2, 'five_hour')
    const oneLife = aConversation('sess_one_life')
    launch(oneLife, 0, 0, BEFORE)
    limit(oneLife, 0, 1, 'seven_day')

    expect(standing()).toEqual(['claude:five_hour', 'claude:seven_day'])
    expect(standing(changed())).toEqual(['claude:five_hour'])
  })

  it('⛔ a launch above the limit is not its life → dropped; ⚑ a life begun after the change → stands', () => {
    const later = aConversation('sess_launched_after_the_limit')
    launch(later, 0, 0, BEFORE)
    limit(later, 0, 1, 'five_hour')
    launch(later, 0, 2, CHANGED + 2_000)
    const fresh = aConversation('sess_fresh_life')
    launch(fresh, 0, 0, AFTER)
    limit(fresh, 0, 1, 'seven_day')

    expect(standing()).toEqual(['claude:five_hour', 'claude:seven_day'])
    expect(standing(changed())).toEqual(['claude:seven_day'])
  })

  it('⛔ a limit in generation 1 whose life began in generation 0 before the change → dropped; ⚑ one with no launch anywhere is judged by its own time → stands', () => {
    const rebuilt = aConversation('sess_rebuilt')
    launch(rebuilt, 0, 0, BEFORE)
    limit(rebuilt, 1, 1, 'five_hour')
    const neverLaunched = aConversation('sess_never_launched')
    limit(neverLaunched, 1, 0, 'seven_day')

    expect(standing()).toEqual(['claude:five_hour', 'claude:seven_day'])
    expect(standing(changed())).toEqual(['claude:seven_day'])
  })

  it('⛔ a launch at the limit’s own ordinal is not below it → dropped; ⚑ a limit one ordinal higher counts that launch → stands', () => {
    const both = aConversation('sess_two_generations')
    launch(both, 0, 0, BEFORE)
    launch(both, 0, 3, AFTER)
    limit(both, 1, 3, 'five_hour')
    limit(both, 1, 4, 'seven_day')

    expect(standing()).toEqual(['claude:five_hour', 'claude:seven_day'])
    expect(standing(changed())).toEqual(['claude:seven_day'])
  })
  it('reads one launch per limit, ahead and when the sign-in changed, among thousands of launches', () => {
    let launchRowsRead = 0
    const prepare = db.prepare.bind(db)
    vi.spyOn(db, 'prepare').mockImplementation((sql) => {
      const statement = prepare(sql)
      if (!sql.includes("'launched'")) return statement
      const all = statement.all.bind(statement)
      const get = statement.get.bind(statement)
      vi.spyOn(statement, 'all').mockImplementation((...args) => {
        const rows = all(...args)
        launchRowsRead += rows.length
        return rows
      })
      vi.spyOn(statement, 'get').mockImplementation((...args) => {
        const row = get(...args)
        if (row !== undefined) launchRowsRead += 1
        return row
      })
      return statement
    })
    const counted = createSessionStore(db)
    const relaunched = aConversation('sess_relaunched_long_ago_and_after')
    for (let ordinal = 0; ordinal < 1_999; ordinal++)
      launch(relaunched, 0, ordinal, BEFORE - 2_000 + ordinal)
    launch(relaunched, 0, 1_999, AFTER)
    limit(relaunched, 0, 2_000, 'five_hour')
    const oneLife = aConversation('sess_launched_before_only')
    for (let ordinal = 0; ordinal < 1_500; ordinal++)
      launch(oneLife, 0, ordinal, BEFORE - 1_500 + ordinal)
    limit(oneLife, 0, 1_500, 'seven_day')

    while (!counted.readAheadProviderWalls(NOW, 15));
    const standingOn = (signInChangedAt?: ReadonlyMap<Provider, number>) =>
      counted
        .providerLimitsSeen(NOW, signInChangedAt)
        .rows.map((one) => `${one.provider}:${one.window}`)
        .sort()

    expect(standingOn(changed())).toEqual(['claude:five_hour'])
    expect(standingOn()).toEqual(['claude:five_hour', 'claude:seven_day'])
    // One launch for each of the two limits, not their 3,500.
    expect(launchRowsRead).toBeLessThanOrEqual(2)
    vi.restoreAllMocks()
  })
})
