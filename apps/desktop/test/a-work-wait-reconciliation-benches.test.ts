import { settle } from './helpers/persisted-wait-revision-cases'
import type { WorkReconciliationEvent } from '../src/shared/reconciliation-contracts'
import type { TranscriptEvent } from '../src/shared/conversation-events'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { Worker } from 'node:worker_threads'
import { describe, expect, it, vi } from 'vitest'
import { WindowWorkerReader } from '../src/main/db/window-worker-reader'
import { bundleAWorker } from './helpers/bundle-a-worker'
import { type RuntimeHostDeps } from '../src/main/runtime/runtime-host'
import {
  installWorkWaitFixture,
  userData,
  db,
  store,
  host,
  clock,
  build,
  setHost,
  setFirstLoad,
  tick,
  record,
  receipts,
  create,
  waiting,
} from './helpers/a-work-wait-fixture'

/**
 * A work wait is reconciled without a window: the three benches that run only when their environment
 * variable is set. The fourth of four files that split `a-work-wait-is-reconciled.test.ts`, with the
 * same describe name.
 */

describe('a work wait is reconciled without a window', () => {
  installWorkWaitFixture()

  it.runIf(process.env['W736_INCIDENT_BENCH'] !== undefined)(
    'measures main-thread incident reads by dependency on a large fictional ledger',
    async () => {
      const owners: Awaited<ReturnType<typeof create>>[] = []
      for (let i = 0; i < 8; i++) owners.push(await create())
      await settle()
      ;(host as unknown as { workReconciler: { close(): void } }).workReconciler.close()
      clearInterval(
        (host as unknown as { reconciliationTimer: ReturnType<typeof setInterval> })
          .reconciliationTimer,
      )
      const ordinals = new Map(owners.map(({ owner }) => [owner, store.nextOrdinal(owner)]))
      const append = (owner: string, event: TranscriptEvent) => {
        const n = ordinals.get(owner)!
        ordinals.set(owner, n + 1)
        store.append(owner, n, event, tick())
      }
      db.transaction(() => {
        for (const { owner } of owners) {
          append(owner, {
            type: 'question_asked',
            requestId: 'bench-request',
            prompt: 'Fictional question',
            questions: [{ id: 'part', prompt: 'Which option?', options: [] }],
          })
          append(owner, { type: 'request_routed', requestId: 'bench-request', to: 'a-person' })
          append(owner, { type: 'request_resolved', id: 'bench-request' })
          for (let i = 0; i < 4375; i++) append(owner, { type: 'status', state: 'working' })
        }
        for (let i = 1; i <= 5050; i++) {
          const { owner, work } = owners[i % owners.length]!
          const piece = `incident-bench-${i}`
          const n = ordinals.get(owner)!
          ordinals.set(owner, n + 1)
          store.recordGive(
            {
              piece,
              parent: work.piece,
              number: i,
              owner,
              givenBy: null,
              title: piece,
              brief: 'Fictional work.',
              folder: null,
              inputs: [],
            },
            n,
            {
              type: 'work_given',
              piece,
              label: `${work.label}.${i}`,
              parent: work.piece,
              givenBy: null,
              title: piece,
              brief: 'Fictional work.',
            },
            tick(),
          )
          append(
            owner,
            i <= 5000
              ? { type: 'work_replied', piece, outcome: 'done', summary: 'Checked.', resources: [] }
              : {
                  type: 'work_status_set',
                  piece,
                  line: 'Fictional waiting',
                  by: owner,
                  waiting: true,
                },
          )
          if (i <= 5000)
            for (let j = 0; j < 2; j++)
              append(owner, {
                type: 'work_reconciliation',
                piece,
                incident: piece,
                kind: 'wait-target-ended',
                since: clock,
                step: 'resolved',
                outcome: 'resolved',
              })
        }
        for (const { owner } of owners)
          for (let i = 0; i < 1000; i++) {
            const messageId = `fictional-held-${i}`
            const text = 'Fictional words. ' + 'x'.repeat(1000)
            append(owner, {
              type: 'message_queued',
              messageId,
              kind: 'work',
              text,
            })
            append(owner, { type: 'message_unqueued', messageId, text, reason: 'sent' })
          }
        const count = (db.prepare('SELECT count(*) AS n FROM events').get() as { n: number }).n
        for (let i = count; i < 100000; i++)
          append(owners[0]!.owner, {
            type: 'memory_note',
            check: 'finished',
            notes: [{ path: '/fictional/notes/benchmark.md', bytes: 0 }],
          })
      })()
      const histogram = db
        .prepare('SELECT type, count(*) AS n FROM events GROUP BY type ORDER BY type')
        .all()
      expect((db.prepare('SELECT count(*) AS n FROM events').get() as { n: number }).n).toBe(100000)
      const classify = (name: string): string => {
        if (name === 'messagesWaitingIn') return 'held messages'
        if (/Receipts|Receipt|reconciliationDelivery/.test(name)) return 'receipts'
        if (/Recovery|DrivenByTurn|theNewestTurn/.test(name)) return 'recovery'
        if (/routedRequests|questionsRaised/.test(name)) return 'routes and questions'
        if (
          /reconciliation|Pieces|pieces|rootLines|RootLines|lastAskToStop|lastEndedTurn|workReportedTo/.test(
            name,
          )
        )
          return 'pieces and waits'
        return 'other'
      }
      let trace: Record<string, { calls: number; ms: number }> | undefined
      const scope = store as unknown as Record<string, (...args: unknown[]) => unknown>
      for (const name of Object.keys(scope)) {
        const original = scope[name]
        if (typeof original !== 'function') continue
        scope[name] = (...args) => {
          if (trace === undefined) return original.apply(store, args)
          const began = performance.now()
          try {
            return original.apply(store, args)
          } finally {
            const entry = trace[name] ?? { calls: 0, ms: 0 }
            entry.calls++
            entry.ms += performance.now() - began
            trace[name] = entry
          }
        }
      }
      const mode = process.env['W896_INCIDENT_MODE'] ?? 'main'
      let reader: WindowWorkerReader | undefined
      if (mode === 'worker') {
        const entry = await bundleAWorker(
          'src/main/db/window-reader.worker.ts',
          userData,
          'incident-worker.cjs',
        )
        reader = new WindowWorkerReader(
          new Worker(entry, { workerData: { file: join(userData, 'brobot2.sqlite') } }),
        )
        ;(host as unknown as { deps: RuntimeHostDeps }).deps.windowReader = reader
      }
      const measure = async (name: string) => {
        trace = {}
        const began = performance.now()
        const cpu = process.threadCpuUsage()
        const answer =
          mode === 'worker' ? await host.workIncidentsForWindow() : host.workIncidentsForAPerson()
        const used = process.threadCpuUsage(cpu)
        const mainThreadMs = (used.user + used.system) / 1000
        const ms = performance.now() - began
        const methods = trace
        trace = undefined
        const groups: Record<string, { calls: number; ms: number }> = {}
        for (const [method, value] of Object.entries(methods)) {
          const group = groups[classify(method)] ?? { calls: 0, ms: 0 }
          group.calls += value.calls
          group.ms += value.ms
          groups[classify(method)] = group
        }
        expect(answer.rowsUnread).toBe(0)
        return { name, ms, mainThreadMs, rows: answer.rows.length, groups, methods }
      }
      // Unadopted conversations read their held messages from the record, not a live mailbox.
      const slots = (host as unknown as { slots: Map<string, unknown> }).slots
      const adopted = new Map(slots)
      slots.clear()
      try {
        const cold = await measure('cold')
        const steady: Awaited<ReturnType<typeof measure>>[] = []
        for (let i = 0; i < 10; i++) steady.push(await measure('unchanged'))
        const writing: Awaited<ReturnType<typeof measure>>[] = []
        for (let i = 0; i < 10; i++) {
          append(owners[0]!.owner, { type: 'status', state: 'working' })
          writing.push(await measure('after working status'))
        }
        const result = {
          mode,
          source: process.env['W736_INCIDENT_BENCH'],
          adopted: false,
          owners: owners.length,
          ended: 5000,
          open: 50,
          routedStatuses: 35000,
          heldMessagePairs: 8000,
          historicalReceipts: 10000,
          eventsBeforeMeasurement: 100000,
          histogram,
          cold,
          steady,
          writing,
        }
        console.log('Main-thread incidents', JSON.stringify(result))
        if (process.env['W736_INCIDENT_OUTPUT'])
          writeFileSync(process.env['W736_INCIDENT_OUTPUT'], JSON.stringify(result, null, 2))
        if (mode === 'worker') {
          expect(writing.every((one) => one.mainThreadMs < 10)).toBe(true)
          expect(
            writing.every(
              (one) =>
                one.methods['messagesWaitingIn'] === undefined &&
                one.methods['lastAskToStop'] === undefined,
            ),
          ).toBe(true)
        }
      } finally {
        await reader?.close()
        for (const [id, slot] of adopted) slots.set(id, slot)
      }
    },
    120000,
  )

  it.runIf(process.env['W671_RECONCILIATION_BENCH'] !== undefined)(
    'measures the same 5000-ended 50-open 100000-event ledger',
    async () => {
      const { owner, work } = await create()
      clearInterval(
        (host as unknown as { reconciliationTimer: ReturnType<typeof setInterval> })
          .reconciliationTimer,
      )
      let ordinal = store.nextOrdinal(owner)
      db.transaction(() => {
        for (let i = 1; i <= 5050; i++) {
          const piece = `bench-${i}`
          store.recordGive(
            {
              piece,
              parent: work.piece,
              number: i,
              owner,
              givenBy: null,
              title: piece,
              brief: 'Fictional performance work.',
              folder: null,
              inputs: [],
            },
            ordinal++,
            {
              type: 'work_given',
              piece,
              label: `${work.label}.${i}`,
              parent: work.piece,
              givenBy: null,
              title: piece,
              brief: 'Fictional performance work.',
            },
            tick(),
          )
          store.append(
            owner,
            ordinal++,
            i <= 5000
              ? {
                  type: 'work_replied',
                  piece,
                  outcome: 'done',
                  summary: 'Checked.',
                  resources: [],
                }
              : {
                  type: 'work_status_set',
                  piece,
                  line: 'Until tomorrow',
                  by: owner,
                  waiting: true,
                  on: { kind: 'time', at: clock + 86_400_000 },
                },
            tick(),
          )
        }
        const count = (db.prepare('SELECT count(*) AS n FROM events').get() as { n: number }).n
        for (let i = count; i < 100000; i++)
          store.append(
            owner,
            ordinal++,
            {
              type: 'memory_note',
              check: 'finished',
              notes: [{ path: '/fictional/notes/benchmark.md', bytes: 0 }],
            },
            tick(),
          )
      })()
      const engine = (
        host as unknown as { workReconciler: { run(owners?: ReadonlySet<string>): Promise<void> } }
      ).workReconciler
      const trace: Record<string, { calls: number; ms: number }> = {}
      if (process.env['W671_PROFILE']) {
        const scope = store as unknown as Record<string, (...args: unknown[]) => unknown>
        for (const name of [
          'reconciliationWork',
          'openPiecesOf',
          'piecesOwnedBy',
          'turnBlockRootLines',
          'rootLines',
          'routedRequestsOf',
          'questionsRaisedIn',
          'piecesGivenBy',
          'messagesWaitingIn',
          'reconciliationRecovery',
          'reconciliationReceiptsForOwner',
        ]) {
          const original = scope[name]
          if (original === undefined) continue
          scope[name] = (...args) => {
            const began = performance.now()
            try {
              return original.apply(store, args)
            } finally {
              const entry = trace[name] ?? { calls: 0, ms: 0 }
              entry.calls++
              entry.ms += performance.now() - began
              trace[name] = entry
            }
          }
        }
      }
      const sample = async (owners?: ReadonlySet<string>) => {
        const began = performance.now()
        await engine.run(owners)
        return performance.now() - began
      }
      const cold = await sample()
      const full = []
      const touched = []
      for (let i = 0; i < (process.env['W671_RECONCILIATION_BENCH'] === 'before' ? 1 : 10); i++) {
        full.push(await sample())
        touched.push(await sample(new Set([owner])))
      }
      expect(store.openPiecesOf(owner)).toHaveLength(50)
      expect((db.prepare('SELECT count(*) AS n FROM events').get() as { n: number }).n).toBe(100000)
      const result = {
        source: process.env['W671_RECONCILIATION_BENCH'],
        cold,
        full,
        touched,
        ended: 5000,
        open: 50,
        events: 100000,
        trace,
      }
      console.log(
        'Reconciliation benchmark:',
        JSON.stringify(result),
        'trace',
        JSON.stringify(trace),
      )
      if (process.env['W671_BENCH_OUTPUT'])
        writeFileSync(process.env['W671_BENCH_OUTPUT'], JSON.stringify(result, null, 2))
      if (process.env['W671_RECONCILIATION_BENCH'] === 'after') {
        expect(Math.max(...full)).toBeLessThan(20)
        expect(Math.max(...touched)).toBeLessThan(2)
      }
    },
    360000,
  )

  it.runIf(process.env['W671_RECEIPT_BENCH'] !== undefined)(
    'measures a write-heavy touched pass beside 10000 historical receipts',
    async () => {
      const { owner, work } = await create()
      await settle()
      clearInterval(
        (host as unknown as { reconciliationTimer: ReturnType<typeof setInterval> })
          .reconciliationTimer,
      )
      await host.closeAll()
      let ordinal = store.nextOrdinal(owner)
      db.transaction(() => {
        for (let i = 1; i <= 2000; i++) {
          const piece = `past-${i}`
          store.recordGive(
            {
              piece,
              parent: work.piece,
              number: i,
              owner,
              givenBy: null,
              title: piece,
              brief: 'Fictional past work.',
              folder: null,
              inputs: [],
            },
            ordinal++,
            {
              type: 'work_given',
              piece,
              label: `${work.label}.${i}`,
              parent: work.piece,
              givenBy: null,
              title: piece,
              brief: 'Fictional past work.',
            },
            tick(),
          )
          store.append(
            owner,
            ordinal++,
            { type: 'work_replied', piece, outcome: 'done', summary: 'Checked.', resources: [] },
            tick(),
          )
          for (let j = 0; j < 5; j++)
            store.append(
              owner,
              ordinal++,
              {
                type: 'work_reconciliation',
                piece,
                incident: piece,
                kind: 'wait-target-ended',
                since: clock,
                step: j === 4 ? 'resolved' : 'holder',
                outcome: j === 4 ? 'resolved' : 'delivered',
                target: owner,
                messageId: `past-message-${i}-${j}`,
              },
              tick(),
            )
        }
      })()
      expect(store.reconciliationReceiptsForOwner(owner)).toHaveLength(10000)
      setFirstLoad(new Promise<void>(() => {}))
      setHost(build())
      const engine = (
        host as unknown as { workReconciler: { run(owners?: ReadonlySet<string>): Promise<void> } }
      ).workReconciler
      const keep = vi.spyOn(
        host as unknown as {
          keepReconciliation(owner: string, event: WorkReconciliationEvent): boolean
        },
        'keepReconciliation',
      )
      // A stopped holder records the person step synchronously; no provider is timed here.
      record(owner, { type: 'work_interrupted', by: 'a-person' })
      const trace: Record<string, { calls: number; ms: number }> = {}
      if (process.env['W671_PROFILE']) {
        const scope = store as unknown as Record<string, (...args: unknown[]) => unknown>
        for (const name of [
          'reconciliationWork',
          'piecesOwnedBy',
          'turnBlockRootLines',
          'rootLines',
          'reconciliationReceipts',
          'reconciliationReceiptsForOwner',
          'append',
          'lastAskToStop',
          'routedRequestsOf',
          'messagesWaitingIn',
          'nextOrdinal',
        ]) {
          const original = scope[name]
          if (original === undefined) continue
          scope[name] = (...args) => {
            const began = performance.now()
            try {
              return original.apply(store, args)
            } finally {
              const entry = trace[name] ?? { calls: 0, ms: 0 }
              entry.calls++
              entry.ms += performance.now() - began
              trace[name] = entry
            }
          }
        }
      }
      const times: number[] = []
      for (let i = 0; i < 10; i++) {
        waiting(owner, work.piece, { kind: 'agent', piece: `missing-${i}`, label: 'W99.1' })
        // Warm the canonical work fold equally before each paired transition measurement.
        ;(host as unknown as { reconciliationReading(): unknown }).reconciliationReading()
        const began = performance.now()
        await engine.run(new Set([owner]))
        times.push(performance.now() - began)
      }
      const result = {
        source: process.env['W671_RECEIPT_BENCH'],
        times,
        max: Math.max(...times),
        history: 10000,
        historicalPieces: 2000,
        transitions: keep.mock.calls.length,
        trace,
      }
      console.log('Receipt benchmark:', JSON.stringify(result))
      if (process.env['W671_BENCH_OUTPUT'])
        writeFileSync(process.env['W671_BENCH_OUTPUT'], JSON.stringify(result, null, 2))
      expect(keep.mock.calls).toHaveLength(19)
      expect(keep.mock.results.every((one) => one.type === 'return' && one.value === true)).toBe(
        true,
      )
      expect(receipts(owner, work.piece)).toHaveLength(19)
      if (process.env['W671_RECEIPT_BENCH'] === 'after') expect(result.max).toBeLessThan(2)
    },
    120000,
  )
})
