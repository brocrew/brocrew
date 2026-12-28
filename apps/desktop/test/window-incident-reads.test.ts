import { describe, expect, it, vi } from 'vitest'
import { WindowIncidentReads, INCIDENT_READ_LIMIT } from '../src/main/db/window-incident-reads'
import type { SessionStore } from '../src/main/db/session-store'
import { rowsUnreadOnce } from '../src/shared/rows-unread'
import type { WindowWriterStamp } from '../src/main/database/window-writer-stamp'
import type { LimitsWriterStamp } from '../src/main/database/limits-checks'
import { type WindowIncidents } from '../src/main/database/window-read-protocol'
import { WindowReadUnavailable } from '../src/main/database/window-reads'

function fixture() {
  const writer = {}
  let window: WindowWriterStamp | null = {
    writer,
    revision: 1n,
    dataVersion: 1n,
    schemaVersion: 1n,
    at: 100,
  }
  let content: LimitsWriterStamp | null = { writer, totalChanges: 1n, dataVersion: 1n, at: 100 }
  const cache = new WindowIncidentReads(
    () => window,
    () => content,
  )
  const held = vi.fn<SessionStore['messagesWaitingIn']>(() => [])
  const stop = vi.fn<SessionStore['lastAskToStop']>(() => null)
  const routes = vi.fn(() => [])
  const store = cache.store({
    messagesWaitingIn: held,
    lastAskToStop: stop,
    routedRequestsOf: routes,
  } as unknown as SessionStore)
  return {
    cache,
    store,
    held,
    stop,
    routes,
    window: (value: WindowWriterStamp | null) => {
      window = value
    },
    content: (value: LimitsWriterStamp | null) => {
      content = value
    },
    writer,
  }
}

describe('window incident dependency reuse', () => {
  it('does not fold given work missing from a reconciliation snapshot on main', () => {
    const f = fixture()
    const given = vi.fn<SessionStore['piecesGivenBy']>(() => [])
    const store = f.cache.store({ piecesGivenBy: given } as unknown as SessionStore)
    expect(() =>
      f.cache.run(() => store.piecesGivenBy('fictional-giver', undefined, 'open'), {
        kind: 'reconciliation-folds',
        owners: [],
        reads: [],
      }),
    ).toThrow(WindowReadUnavailable)
    expect(given).not.toHaveBeenCalled()
    // Without a worker snapshot, the existing local read remains available.
    expect(f.cache.run(() => store.piecesGivenBy('fictional-giver', undefined, 'open'))).toEqual([])
    expect(given).toHaveBeenCalledOnce()
  })

  it('uses only the scoped worker facts and replays each dependency’s unread rows', async () => {
    const f = fixture()
    const row = { piece: 'work_one', label: 'W1.1', title: 'Fictional piece' }
    type Owner = WindowIncidents['owners'][number]
    const snapshot: WindowIncidents = {
      kind: 'incidents',
      routing: {
        kind: 'routes',
        routes: [],
        questions: { rows: [], walk: 'every-conversation-that-routed', ledgers: 0, rowsUnread: 0 },
        decisions: { rows: [], walk: 'every-conversation-that-routed', ledgers: 0, rowsUnread: 0 },
      },
      reported: [],
      owners: [
        {
          sessionId: 'one',
          history: {
            roots: [],
            receipts: [],
            recovery: { value: null },
            newestTurn: null,
            driven: { value: [] },
            lastPerson: { value: null },
            legacy: [],
            states: [],
            statesSkipped: [],
          },
          pieces: [row as unknown as Owner['pieces'][number]],
          work: [row as unknown as Owner['work'][number]],
          routes: [],
          piecesSkipped: [],
          routesSkipped: [],
          messages: [
            {
              messageId: 'held',
              kind: 'work',
              text: 'Fictional words.',
              attachments: [],
              authorship: {},
              at: 1,
            },
          ],
          stop: null,
          messagesSkipped: [2],
          stopSkipped: [3, 'the-whole-ledger'],
        },
      ],
    }
    f.cache.run(() => {
      const unread = rowsUnreadOnce()
      const first = f.store.messagesWaitingIn('one', unread)
      expect(first).toEqual(snapshot.owners[0]?.messages)
      expect(unread.count).toBe(1)
      // The worker's facts are answered as they are: no copy is made for a read.
      expect(first).toBe(snapshot.owners[0]?.messages)
      expect(f.store.messagesWaitingIn('one')).toBe(first)
      expect(f.store.lastAskToStop('one', unread)).toBeNull()
      expect(f.store.reconciliationOwners()).toEqual(['one'])
      for (const [read] of [f.store.reconciliationWork(), f.store.openPiecesOf('one')]) {
        expect({ ...read }).toEqual(row)
        expect(() => read!.brief).toThrow(WindowReadUnavailable)
      }
      expect(f.store.routedRequestsOf('one')).toEqual([])
      expect(f.routes).not.toHaveBeenCalled()
      expect(unread.count).toBe(2)
      expect(unread.ledgersSkipped).toBe(1)
      expect(() => f.store.messagesWaitingIn('missing')).toThrow(WindowReadUnavailable)
      expect(() => f.store.lastAskToStop('missing')).toThrow(WindowReadUnavailable)
      expect(() => f.store.messagesWaitingIn('one', undefined, 1)).toThrow(WindowReadUnavailable)
      expect(f.held).not.toHaveBeenCalled()
      expect(f.stop).not.toHaveBeenCalled()
    }, snapshot)
    await f.cache.run(async () => {
      await Promise.resolve()
      f.store.messagesWaitingIn('one')
      f.store.lastAskToStop('one')
    }, snapshot)
    expect(f.held).toHaveBeenCalledOnce()
    expect(f.stop).toHaveBeenCalledOnce()
  })

  it('reuses only the two facts in scope, separates owners and row bounds, and answers a kept fact as it is', () => {
    const { cache, store, held, stop, routes } = fixture()
    const first = cache.run(() => store.messagesWaitingIn('one'))
    expect(cache.run(() => store.messagesWaitingIn('one'))).toBe(first)
    cache.run(() => {
      store.messagesWaitingIn('two')
      store.messagesWaitingIn('one', undefined, 1)
      store.lastAskToStop('one')
      store.lastAskToStop('one')
      store.routedRequestsOf('one')
      store.routedRequestsOf('one')
    })
    expect(held).toHaveBeenCalledTimes(3)
    expect(stop).toHaveBeenCalledTimes(1)
    expect(routes).toHaveBeenCalledTimes(2)
    store.messagesWaitingIn('one')
    store.lastAskToStop('one')
    expect(held).toHaveBeenCalledTimes(4)
    expect(stop).toHaveBeenCalledTimes(2)
  })

  it.each(['content', 'external', 'writer', 'routing', 'schema', 'clock'] as const)(
    'invalidates both facts when %s changes',
    (change) => {
      const f = fixture()
      const read = () =>
        f.cache.run(() => {
          f.store.messagesWaitingIn('one')
          f.store.lastAskToStop('one')
        })
      read()
      read()
      expect(f.held).toHaveBeenCalledTimes(1)
      if (change === 'content')
        f.content({ writer: f.writer, totalChanges: 2n, dataVersion: 1n, at: 101 })
      if (change === 'external')
        f.content({ writer: f.writer, totalChanges: 1n, dataVersion: 2n, at: 101 })
      if (change === 'writer') f.content({ writer: {}, totalChanges: 1n, dataVersion: 1n, at: 101 })
      if (change === 'routing')
        f.window({
          writer: f.writer,
          revision: 2n,
          dataVersion: 1n,
          schemaVersion: 1n,
          at: 101,
        })
      if (change === 'schema')
        f.window({
          writer: f.writer,
          revision: 1n,
          dataVersion: 1n,
          schemaVersion: 2n,
          at: 101,
        })
      if (change === 'clock')
        f.content({ writer: f.writer, totalChanges: 1n, dataVersion: 1n, at: 99 })
      read()
      expect(f.held).toHaveBeenCalledTimes(2)
      expect(f.stop).toHaveBeenCalledTimes(2)
    },
  )

  it('clears previous facts when stamps are unavailable and never retains the bypassed read', () => {
    const f = fixture()
    const read = () => f.cache.run(() => f.store.messagesWaitingIn('one'))
    read()
    f.content(null)
    read()
    read()
    f.content({ writer: f.writer, totalChanges: 1n, dataVersion: 1n, at: 101 })
    read()
    read()
    expect(f.held).toHaveBeenCalledTimes(4)
  })

  it.each([7, 'the-whole-ledger'] as const)(
    'never retains unread facts and preserves skip %s',
    (ordinal) => {
      const f = fixture()
      f.held.mockImplementation((id, unread) => {
        unread?.in(id)(ordinal)
        return []
      })
      for (let n = 0; n < 2; n++) {
        const unread = rowsUnreadOnce()
        f.cache.run(() => f.store.messagesWaitingIn('one', unread))
        expect(ordinal === 7 ? unread.count : unread.ledgersSkipped).toBe(1)
      }
      expect(f.held).toHaveBeenCalledTimes(2)
    },
  )

  it('never retains failed or changed-during-read facts', () => {
    const f = fixture()
    const read = () => f.cache.run(() => f.store.lastAskToStop('one'))
    f.stop.mockImplementationOnce(() => {
      throw new Error('fictional read failure')
    })
    expect(read).toThrow('fictional read failure')
    f.stop.mockImplementationOnce(() => {
      f.content({ writer: f.writer, totalChanges: 2n, dataVersion: 1n, at: 101 })
      return null
    })
    read()
    read()
    read()
    expect(f.stop).toHaveBeenCalledTimes(3)
  })

  it('bounds empty entries, and does not inherit the scope in asynchronous continuations', async () => {
    const f = fixture()
    f.cache.run(() => {
      for (let n = 0; n <= INCIDENT_READ_LIMIT.entries; n++) f.store.lastAskToStop(String(n))
    })
    f.stop.mockClear()
    f.cache.run(() => {
      f.store.lastAskToStop('0')
      f.store.lastAskToStop(String(INCIDENT_READ_LIMIT.entries))
    })
    expect(f.stop).toHaveBeenCalledTimes(1)
    await f.cache.run(async () => {
      await Promise.resolve()
      f.store.lastAskToStop(String(INCIDENT_READ_LIMIT.entries))
    })
    expect(f.stop).toHaveBeenCalledTimes(2)
    f.cache.invalidate()
    f.cache.run(() => f.store.lastAskToStop(String(INCIDENT_READ_LIMIT.entries)))
    expect(f.stop).toHaveBeenCalledTimes(3)
  })

  it('does not retain an oversized value, and evicts by the combined byte budget', () => {
    const f = fixture()
    const message = (text: string): ReturnType<SessionStore['messagesWaitingIn']> => [
      { messageId: 'fictional', kind: 'work', text, attachments: [], authorship: {}, at: 1 },
    ]
    f.held.mockReturnValue(message('x'.repeat(INCIDENT_READ_LIMIT.bytes)))
    f.cache.run(() => f.store.messagesWaitingIn('large'))
    f.cache.run(() => f.store.messagesWaitingIn('large'))
    expect(f.held).toHaveBeenCalledTimes(2)
    f.held.mockReturnValue(message('x'.repeat(INCIDENT_READ_LIMIT.bytes / 2)))
    f.cache.run(() => f.store.messagesWaitingIn('one'))
    f.cache.run(() => f.store.messagesWaitingIn('two'))
    f.cache.run(() => f.store.messagesWaitingIn('one'))
    expect(f.held).toHaveBeenCalledTimes(5)
  })
})
