import { afterEach, beforeEach, expect, it } from 'vitest'
import { type AppDatabase, openDatabase } from '../src/main/db/connection'
import { createSessionStore, type SessionStore } from '../src/main/db/session-store'
import type { TranscriptEvent } from '../src/shared/conversation-events'
import { rowsUnreadOnce } from '../src/shared/rows-unread'
import {
  aQuestionRouted,
  aRawRow,
  aRecordedStore,
  wholeRoutedFoldsIn,
} from './helpers/kept-fold-ledgers'

/**
 * Inside a store transaction a kept fold that is still current answers: every write on the store's
 * connection forgets the folds of the conversation it touched, inside a transaction too, and a
 * rollback only undoes writes whose folds are already gone. Nothing folded there is kept.
 */
const NOW = Date.UTC(2026, 9, 16, 4)

let folder: string
let file: string
let db: AppDatabase
let store: SessionStore
let ran: string[]
let close: () => void
beforeEach(() => {
  ;({ folder, file, db, store, ran, close } = aRecordedStore('brobot2-kept-in-a-transaction-', NOW))
})
afterEach(() => close())

const conversation = (id: string): void =>
  store.create({ id, provider: 'claude', cwd: folder, approvalMode: 'ask', profileId: 'agent' })
const put = (id: string, event: TranscriptEvent): void =>
  store.append(id, store.nextOrdinal(id), event, NOW)
const raw = (id: string, type: string, payload: object, at: number): void => {
  aRawRow(db, store, id, type, payload, at)
}
const routed = (id: string, requestId: string): void => aQuestionRouted(put, id, requestId)
const wholeRoutedFolds = (): number => wholeRoutedFoldsIn(ran)
/** What reading everything again says: a store on a connection of its own. */
const routedAgain = (id: string) => {
  const other = openDatabase(file)
  try {
    return createSessionStore(other, () => NOW).routedRequestsOf(id, rowsUnreadOnce())
  } finally {
    other.close()
  }
}

it('inside a store transaction an untouched conversation answers from its kept fold', () => {
  conversation('c')
  conversation('d')
  routed('c', 'r1')
  routed('d', 'r1')
  const kept = store.routedRequestsOf('c', rowsUnreadOnce())
  store.routedRequestsOf('d', rowsUnreadOnce())
  store.atomically(() => {
    put('d', { type: 'user_decision', requestId: 'r1', outcome: 'answered' })
    ran.length = 0
    expect(store.routedRequestsOf('c', rowsUnreadOnce())).toEqual(kept)
    expect(wholeRoutedFolds()).toBe(0)
  })
  expect(store.routedRequestsOf('c', rowsUnreadOnce())).toEqual(routedAgain('c'))
})

it('a write inside a store transaction makes a read in it fold the touched conversation whole', () => {
  conversation('c')
  routed('c', 'r1')
  store.routedRequestsOf('c', rowsUnreadOnce())
  store.atomically(() => {
    put('c', { type: 'user_decision', requestId: 'r1', outcome: 'answered' })
    ran.length = 0
    expect(store.routedRequestsOf('c', rowsUnreadOnce()).map((one) => one.state)).toEqual([
      'answered',
    ])
    expect(wholeRoutedFolds()).toBe(1)
    raw('c', 'user_decision', { type: 'user_decision', requestId: 'r2', outcome: 'answered' }, NOW)
    routed('c', 'r2')
    ran.length = 0
    expect(store.routedRequestsOf('c', rowsUnreadOnce()).map((one) => one.state)).toEqual([
      'answered',
      'open',
    ])
    expect(wholeRoutedFolds()).toBe(1)
  })
  expect(store.routedRequestsOf('c', rowsUnreadOnce())).toEqual(routedAgain('c'))
})

it('a transaction rolled back after its reads leaves no kept fold of what it wrote', () => {
  conversation('c')
  conversation('d')
  routed('c', 'r1')
  routed('d', 'r1')
  store.routedRequestsOf('c', rowsUnreadOnce())
  store.routedRequestsOf('d', rowsUnreadOnce())
  expect(() =>
    store.atomically(() => {
      put('c', { type: 'user_decision', requestId: 'r1', outcome: 'answered' })
      raw('d', 'request_resolved', { type: 'request_resolved', id: 'r1' }, NOW)
      expect(store.routedRequestsOf('c', rowsUnreadOnce())[0]!.state).toBe('answered')
      expect(store.routedRequestsOf('d', rowsUnreadOnce())[0]!.state).toBe('withdrawn')
      throw new Error('fictional failure after the reads')
    }),
  ).toThrow('fictional failure after the reads')
  for (const id of ['c', 'd']) {
    const read = store.routedRequestsOf(id, rowsUnreadOnce())
    expect(read.map((one) => one.state)).toEqual(['open'])
    expect(read).toEqual(routedAgain(id))
  }
  put('c', { type: 'user_decision', requestId: 'r1', outcome: 'rejected' })
  expect(store.routedRequestsOf('c', rowsUnreadOnce())).toEqual(routedAgain('c'))
})
