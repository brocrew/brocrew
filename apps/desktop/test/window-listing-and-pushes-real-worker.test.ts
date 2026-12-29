import Database from 'better-sqlite3'
import { EventEmitter, once } from 'node:events'
import { join } from 'node:path'
import { Worker } from 'node:worker_threads'
import { loadavg } from 'node:os'
import type { TranscriptEvent } from '../src/shared/conversation-events'
import type { PersonsQueue, PersonsQueueAnswer } from '../src/shared/persons-published'
import { PERSONS_PARTS } from '../src/shared/persons-published'
import { serialize } from 'node:v8'
import { expect, it, vi } from 'vitest'
import { heartbeatsDuringRead } from './helpers/heartbeats-during-read'
import { aServiceWorld } from './helpers/a-service-world'
import { bundleAWorker } from './helpers/bundle-a-worker'
import { observeLedgerFolds } from './helpers/observe-ledger-folds'
import { reportWindowReadFailure } from './helpers/report-window-read-failure'
import { WindowWorkerReader } from '../src/main/db/window-worker-reader'
import { windowWriterSampler } from '../src/main/database/window-writer-stamp'
import { limitsWriterSampler } from '../src/main/db/fresh-limits-snapshot'
import { executeRuntimeCommand } from '../src/main/runtime/ipc'
import type { RuntimeStatesMessage } from '../src/shared/runtime-ipc'

const largeBrief = 'A large fictional brief. '.repeat(2000)

function assertQueue(answer: PersonsQueueAnswer, questions: string[], workLabel: string): void {
  expect('refused' in answer).toBe(false)
  if ('refused' in answer) throw new Error(answer.refused)
  for (const part of PERSONS_PARTS) {
    expect(answer[part], part).not.toBeNull()
    expect(answer.published.covers[part].complete, part).toBe(true)
  }
  expect(answer.questions!.rows.map((one) => [one.request.requestId, one.request.state])).toEqual(
    questions.map((id) => [id, 'open']),
  )
  expect(answer.decisions!.rows.map((one) => [one.request.requestId, one.request.state])).toEqual([
    ['semantic-decision', 'open'],
  ])
  expect(answer.decisions!.rows[0]!.work).toEqual([{ label: workLabel }])
  expect(answer.instructionAsks!.rows.map((one) => one.asked.askId)).toEqual([
    'semantic-instruction',
  ])
  expect(answer.mcpServerRequests!.rows.map((one) => one.requested.requestId)).toEqual([
    'semantic-server',
  ])
  for (const part of ['stalled', 'stopped', 'incidents'] as const)
    expect(answer[part]!.rows, part).toEqual([])
}

it(
  'keeps real-worker window reads compact and current as agents work',
  ({ signal }) => exercise(false, signal),
  60_000,
)

it.runIf(process.env['BROBOT_WINDOW_READ_MEASUREMENTS'] !== undefined)(
  'measures window reads with 1960 conversations and nine live agents',
  ({ signal }) => exercise(true, signal),
  60_000,
)

async function exercise(measureAtScale: boolean, signal: AbortSignal) {
  const conversationCount = measureAtScale ? 1960 : 96
  const workCount = measureAtScale ? 5108 : 256
  const historyPerAgent = measureAtScale ? 4000 : 100
  const previousStackLimit = Error.stackTraceLimit
  Error.stackTraceLimit = 50
  const mainHistory: { sql: string; rows: number; caller: string }[] = []
  const otherMainHistory: { sql: string; rows: number; caller: string; phase: string }[] = []
  let phase = 'startup'
  let measuring = false
  const nativePrepare = Database.prototype.prepare
  vi.spyOn(Database.prototype, 'prepare').mockImplementation(function (
    this: Database.Database,
    sql: string,
  ) {
    const statement = nativePrepare.call(this, sql) as Database.Statement<unknown[], unknown>
    if (!/^\s*(SELECT|WITH)\b/i.test(sql) || !/\bevents\b/i.test(sql) || !/\bpayload\b/i.test(sql))
      return statement
    const record = () => {
      const caller = measuring ? (new Error().stack ?? '') : ''
      const row = { sql, rows: 0, caller, phase }
      if (measuring) {
        if (
          /theListing|statesThatMoved|whatWasKept|personsQueue|ForAPerson/.test(caller) &&
          !/reconciliationReading|reconcileWork/.test(caller)
        )
          mainHistory.push(row)
        else otherMainHistory.push(row)
      }
      return row
    }
    return new Proxy(statement, {
      get(native, key) {
        if (key === 'iterate')
          return function* (...args: unknown[]) {
            const read = record()
            for (const row of native.iterate(...args)) {
              read.rows++
              yield row
            }
          }
        if (key === 'get')
          return (...args: unknown[]) => {
            const read = record()
            const value = native.get(...args)
            read.rows = value === undefined ? 0 : 1
            return value
          }
        if (key === 'all')
          return (...args: unknown[]) => {
            const read = record()
            const value = native.all(...args)
            read.rows = value.length
            return value
          }
        const value: unknown = Reflect.get(native, key, native)
        return typeof value === 'function' ? value.bind(native) : value
      },
    })
  })
  const world = aServiceWorld()
  const pushed: RuntimeStatesMessage[] = []
  const notices = new EventEmitter()
  const waitForPush = async (matches: () => boolean, deadline = signal) => {
    while (!matches()) await once(notices, 'push', { signal: deadline })
  }
  const readings: {
    kind: string
    queries: number
    rows: number
    startCountQueries: number
    startCountRows: number
    rootStatusQueries: number
    rootStatusRows: number
    elapsedMs: number
    bytes: number
    routingBytes: number
    carriesBrief: boolean
    capability: 'cold' | 'match' | 'miss'
    startedAt: number
    finishedAt: number
  }[] = []
  const phases: { phase: string; elapsedMs: number; reads: number; rows: number }[] = []
  reportWindowReadFailure(() => ({ phase, phases, readCount: readings.length, readings }))
  const bundle = await bundleAWorker(
    'test/helpers/measured-window-worker.ts',
    world.folder,
    'measured-window.cjs',
    [observeLedgerFolds()],
  )
  const worker = new Worker(bundle, {
    workerData: { file: join(world.folder, 'brobot2.sqlite') },
    resourceLimits: { maxOldGenerationSizeMb: 128, maxYoungGenerationSizeMb: 16 },
  })
  const workerReady = new Promise<void>((resolve) =>
    worker.on('message', (message) => {
      if (message.type === 'ready') resolve()
    }),
  )
  worker.on('message', (message) => {
    if (measureAtScale && (message.type === 'read' || message.type === 'failed'))
      console.info(
        JSON.stringify({
          windowReadFinished: message.id,
          kind: message.result?.kind,
          outcome: message.type,
          measurement: message.measurement,
        }),
      )
    if (message.type === 'read') {
      const serialized = serialize(message.result)
      readings.push({
        kind: message.result.kind,
        ...message.measurement,
        bytes: serialized.byteLength,
        routingBytes:
          message.result.kind === 'incidents' ? serialize(message.result.routing).byteLength : 0,
        carriesBrief: serialized.includes('A large fictional brief.'),
      })
    }
  })
  const reader = new WindowWorkerReader(worker)
  let release!: () => void
  const ready = new Promise<void>((resolve) => {
    release = resolve
  })
  const host = world.aHost({
    windowReader: {
      read: async (query, signal) => {
        // Window looks wait for the measurement; the work reconciler's own reads do not, since the
        // setup waits for its sweep to finish.
        if (!query.kind.startsWith('reconciliation-')) await ready
        return reader.read(query, signal)
      },
      close: () => reader.close(),
    },
    windowWriterStamp: windowWriterSampler(world.db, () => true),
    limitsWriterStamp: limitsWriterSampler(world.db, () => true),
    statesMoved: (message) => {
      pushed.push(message)
      notices.emit('push')
    },
  })
  const gaps: number[] = []
  const heartbeats: number[] = []
  const longGaps: { phase: string; elapsedMs: number }[] = []
  let last = performance.now()
  let heartbeat: ReturnType<typeof setInterval> | undefined
  let streaming: ReturnType<typeof setInterval> | undefined
  const laneLoad = loadavg()
  try {
    const ids: string[] = []
    for (let n = 0; n < 9; n++) {
      const profile = `fictional-agent-${n}`
      world.anAgent(profile, 'normal')
      ids.push(await world.aPersonOpens(host, profile))
    }
    const allIds = [...ids]
    world.db.transaction(() => {
      for (let n = ids.length; n < conversationCount; n++) {
        const id = `fictional-recorded-${n}`
        world.store.create({
          id,
          provider: 'codex',
          profileId: 'fictional-recorded',
          cwd: world.folder,
          approvalMode: 'ask',
        })
        allIds.push(id)
      }
    })()
    world.clockStep = 0
    world.db.transaction(() => {
      for (const id of ids) {
        const start = world.store.nextOrdinal(id)
        const root = world.store.rootOf(id)!
        world.store.append(
          id,
          start,
          {
            type: 'work_given',
            piece: `${id}-piece`,
            label: `${root.label}.1`,
            parent: root.piece,
            givenBy: ids[0]!,
            title: 'Fictional child',
            brief: largeBrief,
          },
          world.clock,
        )
        world.db
          .prepare(
            `WITH RECURSIVE n(value) AS (SELECT 1 UNION ALL SELECT value + 1 FROM n WHERE value < ?)
          INSERT INTO events(id,session_id,generation,ordinal,type,payload,created_at)
          SELECT ? || '-' || value, ?, 0, ? + value, 'status',
            '{"type":"status","state":"idle"}', ? FROM n`,
          )
          .run(historyPerAgent, `seed-${id}`, id, start, world.clock)
      }
    })()
    world.db.transaction(() => {
      const addWork = world.db.prepare(`INSERT INTO work
        (id, parent_id, number, owner_session_id, given_by_session_id, title, brief, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)`)
      for (let n = 0; n < workCount; n++) {
        const owner = allIds[n % allIds.length]!
        const root = world.store.rootOf(owner)!
        const piece = n < 9 ? `${owner}-piece` : `fictional-piece-${n}`
        const number = Math.floor(n / allIds.length) + 1
        addWork.run(
          piece,
          root.piece,
          number,
          owner,
          ids[0],
          'Fictional child',
          n < 9 ? largeBrief : 'Fictional brief',
          world.clock,
        )
        if (n >= 9) {
          world.store.append(
            owner,
            world.store.nextOrdinal(owner),
            {
              type: 'work_given',
              piece,
              label: `${root.label}.${number}`,
              parent: root.piece,
              givenBy: ids[0]!,
              title: 'Fictional child',
              brief: 'Fictional brief',
            },
            world.clock,
          )
          world.store.append(
            owner,
            world.store.nextOrdinal(owner),
            { type: 'work_closed', piece, by: ids[0]! },
            world.clock,
          )
        }
      }
    })()
    const semanticOwner = allIds[conversationCount - 60]!
    const appendSemantic = (event: TranscriptEvent) =>
      world.store.append(semanticOwner, world.store.nextOrdinal(semanticOwner), event, world.clock)
    for (const event of [
      {
        type: 'question_asked',
        requestId: 'semantic-question',
        prompt: 'Fictional choice?',
        questions: [{ id: 'part', prompt: 'Which?', options: [] }],
      },
      { type: 'request_routed', requestId: 'semantic-question', to: 'a-person' },
      {
        type: 'permission_request',
        id: 'semantic-decision',
        kind: 'command',
        action: 'Fictional',
        detail: 'Fictional action',
      },
      {
        type: 'request_routed',
        requestId: 'semantic-decision',
        to: 'a-person',
        because: 'a-permission-decision',
      },
      {
        type: 'instruction_proposed',
        askId: 'semantic-instruction',
        ask: 'propose',
        about: 'fictional-recorded',
        proposedBy: 'fictional-recorded',
        text: 'Fictional rules.',
        why: 'Fictional',
      },
      {
        type: 'mcp_server_requested',
        requestId: 'semantic-server',
        name: 'fictional-notes',
        url: 'http://127.0.0.1:8765/mcp',
        reaches: 'Fictional notes',
        whoGetsIt: 'everyone',
        requestedBy: 'fictional-recorded',
      },
    ])
      appendSemantic(event as TranscriptEvent)
    const setupStarted = performance.now()
    let setupLast = setupStarted
    const setupGaps: number[] = []
    if (measureAtScale)
      heartbeat = setInterval(() => {
        const now = performance.now()
        setupGaps.push(Math.max(0, now - setupLast - 10))
        setupLast = now
      }, 10)
    for (const { handle } of world.handles)
      handle.simulateThinking({ text: 'Fictional active stream starts', redacted: false })
    // Let the independent startup reconciler finish before measuring the window read boundary.
    await new Promise<void>((resolve) => setImmediate(resolve))
    await workerReady
    // The whole sweep yields between slices, so it can still be running here.
    const reconciler = (host as unknown as { workReconciler: { running: Promise<void> | null } })
      .workReconciler
    while (reconciler.running !== null) await reconciler.running
    const setupSettledMs = performance.now() - setupStarted
    clearInterval(heartbeat)
    setupGaps.push(Math.max(0, performance.now() - setupLast - 10))
    heartbeat = undefined
    const population = {
      total: allIds.length,
      active: ids.length,
      workRows: (world.db.prepare('SELECT count(*) AS n FROM work').get() as { n: number }).n,
    }
    readings.length = 0
    measuring = true
    last = performance.now()
    if (measureAtScale)
      heartbeat = setInterval(() => {
        const now = performance.now()
        const elapsedMs = now - last
        heartbeats.push(performance.timeOrigin + now)
        gaps.push(Math.max(0, elapsedMs - 10))
        if (elapsedMs > 30) longGaps.push({ phase, elapsedMs })
        last = now
      }, 10)
    release()
    const list = async (label: string) => {
      phase = label
      const before = readings.length
      const started = performance.now()
      const answer = await executeRuntimeCommand(host, world.window, { kind: 'listResumable' })
      expect(Array.isArray(answer)).toBe(true)
      expect(answer).toHaveLength(9)
      expect(answer).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ sessionId: ids[0], startedHereCount: 0 }),
        ]),
      )
      if (phase.includes('commit'))
        expect(answer).toEqual(
          expect.arrayContaining([
            expect.objectContaining({
              sessionId: ids[0],
              named: expect.objectContaining({ title: 'Changed fictional title' }),
              namingTaskStatus: 'Fictional root progress',
            }),
          ]),
        )
      phases.push({
        phase,
        elapsedMs: performance.now() - started,
        reads: readings.length - before,
        rows: readings.slice(before).reduce((sum, one) => sum + one.rows, 0),
      })
    }
    await list('cold')
    await list('warm')
    expect(
      await executeRuntimeCommand(host, world.window, { kind: 'listUnresumable' }),
    ).toHaveLength(conversationCount - ids.length)
    const beforePush = pushed.length
    const movedConversations = () =>
      new Set(pushed.slice(beforePush).flatMap((p) => p.moved.map((m) => m.conversation)))
    phase = 'nine-provider-notices'
    for (const { handle } of world.handles)
      handle.simulateBackgroundWork({
        running: [{ id: 'fictional-job', description: 'Fictional running job' }],
      })
    await waitForPush(
      () => {
        const moved = movedConversations()
        return ids.every((id) => moved.has(id))
      },
      AbortSignal.any([signal, AbortSignal.timeout(10_000)]),
    )
    expect(movedConversations()).toEqual(new Set(ids))
    await list('after-nine-notices')
    const root = world.store.rootOf(ids[0]!)!
    phase = 'one-owner-write'
    world.store.append(
      ids[0]!,
      world.store.nextOrdinal(ids[0]!),
      {
        type: 'work_retitled',
        piece: root.piece,
        title: 'Changed fictional title',
        by: null,
      },
      world.clock,
    )
    world.store.append(
      ids[0]!,
      world.store.nextOrdinal(ids[0]!),
      { type: 'work_status_set', piece: root.piece, line: 'Fictional root progress', by: ids[0]! },
      world.clock,
    )
    await list('after-one-owner-commit')
    await list('warm-after-commit')
    const failures: string[] = []
    let acceptedListings = 0
    let acceptedQueues = 0
    let streamRounds = 0
    const beforeLoadPush = pushed.length
    const stream = () => {
      streamRounds++
      for (const { handle } of world.handles)
        handle.simulateThinking({ text: 'Fictional stream text', redacted: false })
    }
    if (measureAtScale) streaming = setInterval(stream, 20)
    phase = 'concurrent-stream-and-work'
    for (let round = 0; round < 6; round++) {
      if (!measureAtScale) stream()
      if (round === 3)
        appendSemantic({ type: 'user_decision', requestId: 'semantic-question', outcome: 'allow' })
      const { handle } = world.handles[round % world.handles.length]!
      handle.simulateBackgroundWork({
        running: [{ id: `fictional-job-${round}`, description: 'Fictional ordinary work' }],
      })
      await Promise.all([
        executeRuntimeCommand(host, world.window, { kind: 'listResumable' })
          .then((answer) => {
            if (Array.isArray(answer) && answer.length === 9) acceptedListings++
            else failures.push('listing did not answer')
          })
          .catch((error: unknown) => failures.push(`listing: ${String(error)}`)),
        host
          .personsQueue()
          .then((answer) => {
            assertQueue(
              answer,
              round < 3 ? ['semantic-question'] : [],
              world.store.rootOf(semanticOwner)!.label,
            )
            if (round === 0 && !('refused' in answer)) {
              const partial: PersonsQueue = {
                ...answer,
                published: {
                  ...answer.published,
                  covers: {
                    ...answer.published.covers,
                    questions: {
                      population: 'persons',
                      scope: 'questions',
                      complete: false,
                      ids: [],
                    },
                  },
                },
              }
              expect(() =>
                assertQueue(
                  partial,
                  ['semantic-question'],
                  world.store.rootOf(semanticOwner)!.label,
                ),
              ).toThrow()
              expect(() =>
                assertQueue(answer, ['wrong-question'], world.store.rootOf(semanticOwner)!.label),
              ).toThrow()
            }
            acceptedQueues++
          })
          .catch((error: unknown) => failures.push(`queue: ${String(error)}`)),
      ])
      if (measureAtScale) await new Promise((resolve) => setTimeout(resolve, 100))
    }
    clearInterval(streaming)
    streaming = undefined
    if (measureAtScale) await new Promise((resolve) => setTimeout(resolve, 40))
    await waitForPush(() => pushed.length > beforeLoadPush)
    const summarize = (calls: typeof mainHistory) => ({
      queries: calls.length,
      rows: calls.reduce((sum, one) => sum + one.rows, 0),
      examples: [...new Map(calls.map((one) => [one.sql, one])).values()].map((one) => ({
        sql: one.sql,
        caller: one.caller,
      })),
    })
    const coldReadHeartbeats = readings
      .filter((one) => one.capability === 'cold')
      .map((one) => ({
        kind: one.kind,
        elapsedMs: one.elapsedMs,
        beats: heartbeatsDuringRead(heartbeats, one),
      }))
    if (measureAtScale)
      console.info(
        JSON.stringify({
          phases,
          readings,
          mainHistory: summarize(mainHistory),
          otherMainHistory: summarize(otherMainHistory),
          longGaps,
          laneLoad,
          population,
          setupSettledMs,
          setupAddedDelaysMs: setupGaps,
          wholeRunMaxAddedMs: Math.max(...setupGaps, ...gaps),
          load: {
            acceptedListings,
            acceptedQueues,
            streamRounds,
            pushes: pushed.length - beforeLoadPush,
            failures,
          },
          heartbeat: {
            count: gaps.length,
            coldReadHeartbeats,
            addedDelaysMs: gaps,
            maxAddedMs: Math.max(...gaps),
            p95AddedMs: [...gaps].sort((a, b) => a - b)[Math.floor(gaps.length * 0.95)],
          },
        }),
      )
    const observedListings = readings.filter((one) => one.kind === 'listing')
    expect(observedListings.length).toBeGreaterThan(0)
    for (const reading of observedListings) {
      expect(reading.startCountQueries).toBe(1)
      expect(reading.startCountRows).toBe(population.total)
      // A cold listing reads each conversation's root status; one with the token reads only the
      // conversations a write touched since (card 1360).
      if (reading.capability === 'cold') expect(reading.rootStatusQueries).toBe(population.total)
      else expect(reading.rootStatusQueries).toBeLessThanOrEqual(population.total)
      expect(reading.rootStatusRows).toBeLessThanOrEqual(1)
    }
    expect(observedListings.some((one) => one.rootStatusRows === 1)).toBe(true)
    expect(mainHistory.length).toBe(0)
    expect(failures).toEqual([])
    expect(acceptedListings).toBe(6)
    expect(acceptedQueues).toBe(6)
    expect(pushed.length - beforeLoadPush).toBeGreaterThan(0)
    if (measureAtScale) {
      expect(gaps.length).toBeGreaterThan(0)
      // Mixed-load delays include foreground writes; native reads must let the caller schedule.
      expect(coldReadHeartbeats.length).toBeGreaterThan(0)
      for (const one of coldReadHeartbeats) expect(one.beats, one.kind).toBeGreaterThan(0)
    }
    expect(pushed.length).toBeGreaterThan(0)
    // No read carries a brief; the rest grows with conversations: measured 353 B each for listing
    // and routes, 817 B each for incidents beside its routing snapshot.
    for (const kind of ['incidents', 'routes'])
      expect(
        readings.some((one) => one.kind === kind),
        kind,
      ).toBe(true)
    const bytesPerConversation: Record<string, number> = {
      // 1259: the listing carries each conversation's address and saved title, about 50 bytes.
      listing: 450,
      routes: 400,
      incidents: 900,
      // Card 1344 follow-up: a start notice's open given work, without briefs.
      'pieces-given': 400,
      // Card 1512: one starting conversation's scheduling rows, read once for it.
      'schedule-evidence': 400,
      // The state of one conversation that moved, read alone.
      'link-state': 400,
    }
    for (const one of readings) {
      expect(one.carriesBrief, one.kind).toBe(false)
      expect((one.bytes - one.routingBytes) / population.total, one.kind).toBeLessThan(
        bytesPerConversation[one.kind]!,
      )
      expect(one.routingBytes / population.total, one.kind).toBeLessThan(400)
    }
  } finally {
    release()
    measuring = false
    if (streaming !== undefined) clearInterval(streaming)
    if (heartbeat !== undefined) clearInterval(heartbeat)
    await host.closeAll()
    await reader.close()
    await world.cleanUp()
    Error.stackTraceLimit = previousStackLimit
    vi.restoreAllMocks()
  }
}
