import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { WindowReadEngine } from '../src/main/db/window-read-engine'
import { recordedReadKey, type WindowStoreReader } from '../src/main/database/window-read-protocol'
import { WindowReadUnavailable } from '../src/main/database/window-reads'
import { settle } from './helpers/persisted-wait-revision-cases'
import { waitFor } from './lib/f093-host'
import { registerOrphanedFailurePlanCase } from './helpers/provider-failure-fallback-cases'
import {
  installWorkWaitFixture,
  host,
  store,
  userData,
  build,
  setHost,
  setFirstLoad,
  create,
  tick,
  cycle,
  notices,
  receipts,
} from './helpers/a-work-wait-fixture'

describe('reconciliation preparation stays off main', () => {
  installWorkWaitFixture()

  it.each(['missing facts', 'busy'] as const)(
    'the first pass with %s defers, and its existing next tick tells once',
    async (missing) => {
      const { owner, work } = await create()
      await host.closeAll()
      store.append(
        owner,
        store.nextOrdinal(owner),
        {
          type: 'work_status_set',
          piece: work.piece,
          line: 'Waiting for a fictional result',
          by: owner,
          waiting: true,
        },
        tick(),
      )
      let loaded!: () => void
      setFirstLoad(
        new Promise<void>((resolve) => {
          loaded = resolve
        }),
      )
      const engine = new WindowReadEngine(join(userData, 'brobot2.sqlite'))
      let ready = false
      let asked = 0
      const reader: WindowStoreReader = {
        async read(query) {
          if (query.kind === 'reconciliation-folds') {
            asked++
            if (!ready && missing === 'busy') throw new WindowReadUnavailable('busy')
          }
          const result = engine.read(query)
          if (!ready && result.kind === 'reconciliation-folds') return { ...result, reads: [] }
          return result
        },
        close: () => engine.close(),
      }
      setHost(build(reader))
      const stacks: string[] = []
      const originalGiven = store.piecesGivenBy.bind(store)
      const given = vi.spyOn(store, 'piecesGivenBy').mockImplementation((...args) => {
        const limit = Error.stackTraceLimit
        Error.stackTraceLimit = 40
        try {
          stacks.push(new Error('main given-work read').stack ?? '')
        } finally {
          Error.stackTraceLimit = limit
        }
        return originalGiven(...args)
      })
      const failureNotices: Pick<typeof host['reconciliation'], 'reconcileProviderFailureNotices'> =
        host['reconciliation']
      const providerNotices = vi.spyOn(failureNotices, 'reconcileProviderFailureNotices')
      loaded()
      await settle()
      await host['workReconciler']?.currentPass()
      expect(asked).toBe(2)
      expect(given).not.toHaveBeenCalled()
      expect(providerNotices).not.toHaveBeenCalled()
      expect(receipts(owner, work.piece)).toEqual([])
      expect(notices(owner)).toEqual([])
      ready = true
      await cycle()
      await waitFor(() => notices(owner).length === 1, 'the reminder on the next ordinary tick')
      await cycle()
      expect(notices(owner)).toHaveLength(1)
      expect(stacks.join('\n')).toBe('')
    },
  )

  it('a preparation overtaken by its own write is read again without repeating the effect', async () => {
    const { owner } = await create()
    await host.closeAll()
    setFirstLoad(new Promise(() => {}))
    const engine = new WindowReadEngine(join(userData, 'brobot2.sqlite'))
    const reader: WindowStoreReader = {
      read: async (query) => engine.read(query),
      close: () => engine.close(),
    }
    setHost(build(reader))
    const check = host['reconciliation']
    const given = vi.spyOn(store, 'piecesGivenBy')
    const idleBefore = store
      .events(owner)
      .filter(({ event }) => event.type === 'status' && event.state === 'idle').length
    let written = false
    const failureNotices: Pick<typeof check, 'reconcileProviderFailureNotices'> = check
    const effects = vi.spyOn(failureNotices, 'reconcileProviderFailureNotices').mockImplementation(() => {
      if (written) return
      written = true
      store.append(
        owner,
        store.nextOrdinal(owner),
        {
          type: 'status',
          state: 'idle',
        },
        tick(),
      )
    })
    const first = await check.preparePieces(new Set([owner]))
    expect(first).toBeTypeOf('function')
    expect(first!()).toBeUndefined()
    expect(written).toBe(true)
    const second = await check.preparePieces(new Set([owner]), true)
    expect(second!()).toEqual(expect.any(Array))
    expect(effects).toHaveBeenCalledTimes(2)
    expect(
      store.events(owner).filter(({ event }) => event.type === 'status' && event.state === 'idle'),
    ).toHaveLength(idleBefore + 1)
    expect(given).not.toHaveBeenCalled()
  })

  registerOrphanedFailurePlanCase(
    {
      host: () => host,
      replaceHost: setHost,
      create,
      store: () => store,
      build: () => {
        const engine = new WindowReadEngine(join(userData, 'brobot2.sqlite'))
        let first = true
        return build({
          read: async (query) => {
            const result = engine.read(query)
            if (
              first &&
              query.kind === 'reconciliation-folds' &&
              result.kind === 'reconciliation-folds'
            ) {
              first = false
              return {
                ...result,
                reads: result.reads?.filter(
                  (read) =>
                    !query.holders.some(
                      (id) => read.key === recordedReadKey(['piecesGivenBy', id, 'open']),
                    ),
                ),
              }
            }
            return result
          },
          close: () => engine.close(),
        })
      },
    },
    tick,
    cycle,
  )
})
