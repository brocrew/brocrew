import { EventEmitter } from 'node:events'
import { Worker } from 'node:worker_threads'
import { afterEach, expect, it, vi } from 'vitest'
import { openDatabase, type AppDatabase, type AppStatement } from '../src/main/db/connection'
import { statementWith } from '../src/main/db/statements'
import { createSessionStore } from '../src/main/db/session-store'
import { WindowReadEngine } from '../src/main/db/window-read-engine'
import { WindowWorkerReader } from '../src/main/db/window-worker-reader'
import {
  type WindowReadQuery,
  type WindowReadResult,
  type WindowStoreReader,
} from '../src/main/database/window-read-protocol'
import { WINDOW_READ_BOUNDS, WindowReadUnavailable } from '../src/main/database/window-reads'
import { windowWriterSampler } from '../src/main/database/window-writer-stamp'
import { filesLibraryRevision } from '../src/main/database/files-library-windows'
import { executeRuntimeCommand } from '../src/main/runtime/ipc'
import { aLibraryHost, filesLibraryFixture } from './helpers/files-library-fixture'
import { bundleAWorker } from './helpers/bundle-a-worker'
import { startAWindowReader } from './helpers/start-a-window-reader'
import { RecordingSink } from './lib/host-fixture'
import { withoutBrief } from './helpers/window-incident-cases'
import { answerOn } from './helpers/call-tool'
import { deferredRelease, waitFor } from './helpers/test-timing'
import { agentToolsFor } from '../src/main/runtime/agent-tools'

const cleanup: (() => void | Promise<void>)[] = []
afterEach(async () => {
  for (const close of cleanup.splice(0).reverse()) await close()
  vi.restoreAllMocks()
})

function fixture() {
  const f = filesLibraryFixture()
  cleanup.push(() => f.close())
  for (const id of ['giver', 'holder']) f.owner(id)
  give(f, 'given', 1, 'Fictional work')
  return f
}

/** The giver gives the holder one more piece under its root, numbered `number`. */
function give(
  f: ReturnType<typeof filesLibraryFixture>,
  piece: string,
  number: number,
  title: string,
  owner = 'holder',
  giver = 'giver',
) {
  const root = f.store.ensurePersonalRoot(giver, 1)
  f.store.recordGive(
    {
      piece,
      parent: root.piece,
      number,
      owner,
      givenBy: giver,
      title,
      brief: 'Report the result',
      folder: null,
      inputs: [],
    },
    f.store.nextOrdinal(owner),
    {
      type: 'work_given',
      piece,
      label: `${root.label}.${String(number)}`,
      parent: root.piece,
      givenBy: giver,
      title,
      brief: 'Report the result',
    },
    1 + number,
  )
}

function hostWith(f: ReturnType<typeof fixture>, reader?: WindowStoreReader) {
  const mainFold = vi.spyOn(f.store, 'workGivenOutBy').mockImplementation(() => {
    throw new Error('The window folded work on main')
  })
  const host = aLibraryHost(f.directory, {
    store: f.store,
    windowReader: reader,
    windowWriterStamp: windowWriterSampler(f.db, () => true),
  })
  cleanup.push(() => host.closeAll())
  return { host, mainFold }
}

/**
 * While `fails` says so, only `owner`'s own piece fold fails in this reader; a read goes on and says
 * that it skipped the ledger. Put in place before the first read: the reader keeps its statements.
 */
function theFoldOf(engine: WindowReadEngine, owner: string, fails: () => boolean) {
  const connection = (engine as unknown as { db: AppDatabase }).db
  const prepare = connection.prepare.bind(connection) as (sql: string) => AppStatement
  vi.spyOn(connection, 'prepare').mockImplementation(((sql: string) => {
    const statement = prepare(sql)
    if (!sql.startsWith('SELECT min(ordinal) AS ordinal FROM events')) return statement
    return statementWith(statement, {
      get: (session: string, generation: number) => {
        if (session === owner && fails()) throw new Error('fictional database read error')
        return statement.get(session, generation)
      },
    })
  }) as AppDatabase['prepare'])
}

const query = { kind: 'work-given', sessionId: 'giver' } as const

it('carries the full canonical walk across cold reads, malformed rows and an external commit', () => {
  const f = fixture()
  const engine = new WindowReadEngine(f.file)
  cleanup.push(() => engine.close())
  const compare = () => {
    const work = f.store.workGivenOutBy('giver')
    expect(work.rows.map((row) => row.piece)).toEqual(['given'])
    expect(engine.read(query)).toMatchObject({ kind: 'work-given', work })
    return work
  }
  expect(compare()).toMatchObject({ ledgers: 1, rowsUnread: 0 })
  expect(compare()).toMatchObject({ rowsUnread: 0 })
  const other = openDatabase(f.file)
  try {
    const store = createSessionStore(other)
    store.append(
      'holder',
      store.nextOrdinal('holder'),
      { type: 'work_replied', piece: 'given', outcome: 'done', summary: 'Done', resources: [] },
      3,
    )
  } finally {
    other.close()
  }
  f.store.checkCommitted()
  expect(compare().rows[0]?.state).toBe('answered')
  f.db
    .prepare(
      `INSERT INTO events (id,session_id,generation,ordinal,type,payload,created_at)
     VALUES ('bad','holder',0,?,'work_replied','{',4)`,
    )
    .run(f.store.nextOrdinal('holder'))
  f.store.checkCommitted()
  expect(compare().rowsUnread).toBe(1)
  expect(engine.read({ ...query, sessionId: 'unknown' })).toMatchObject({
    kind: 'work-given',
    work: f.store.workGivenOutBy('unknown'),
  })
})

it.each(['work', 'files'] as const)(
  "reads %s through the worker's kept piece folds, and a rewritten ledger again",
  async (kind) => {
    const f = fixture()
    f.keep('fictional-report', 'given', 'b'.repeat(64), { by: 'holder' })
    f.db
      .prepare(
        `WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM n WHERE i<3000)
        INSERT INTO events (id,session_id,generation,ordinal,type,payload,created_at)
        SELECT 'status-' || i, 'holder', 0, i+10, 'status', '{"type":"status","state":"idle"}', 2
        FROM n`,
      )
      .run()
    const engine = new WindowReadEngine(f.file)
    const worker = (engine as unknown as { db: AppDatabase }).db
    const prepare = worker.prepare.bind(worker)
    let rows = 0
    vi.spyOn(worker, 'prepare').mockImplementation((sql) => {
      const statement = prepare(sql)
      if (sql.includes('json_remove')) {
        const iterate = statement.iterate.bind(statement)
        vi.spyOn(statement, 'iterate').mockImplementation(function* (...args) {
          for (const row of iterate(...args)) yield (rows++, row)
        })
      }
      return statement
    })
    const { host } = hostWith(f, {
      read: async (input) => engine.read(input),
      close: async () => engine.close(),
    })
    const read = () =>
      kind === 'work' ? host.workGivenBy('giver') : host.filesKeptForWindow('giver')
    const cold = await read()
    expect(rows).toBeGreaterThanOrEqual(3000)
    await host.readForWindow(() => undefined, 'listing')
    rows = 0
    for (let i = 0; i < 3; i++) expect(await read()).toEqual(cold)
    expect(rows).toBe(0)
    // An append is carried forward; a rewrite of an existing row reads that ledger again.
    f.db
      .prepare(
        "UPDATE events SET type='work_replied', payload=? WHERE session_id='holder' AND ordinal=3010",
      )
      .run(
        JSON.stringify({
          type: 'work_replied',
          piece: 'given',
          outcome: 'done',
          summary: 'Fictional result',
          resources: ['fictional-report'],
        }),
      )
    const corrected = await read()
    expect(corrected).not.toEqual(cold)
    expect(rows).toBeGreaterThanOrEqual(3000)
  },
)

it('reads Files cold when the writer cannot be sampled during a main-store transaction', async () => {
  const f = fixture()
  const engine = new WindowReadEngine(f.file)
  const { host } = hostWith(f, {
    read: async (input) => engine.read(input),
    close: async () => engine.close(),
  })
  const before = await host.filesKeptForWindow('giver')
  f.db.exec('BEGIN')
  try {
    expect(await host.filesKeptForWindow('giver')).toEqual(before)
  } finally {
    f.db.exec('ROLLBACK')
  }
})

it('answers an unchanged files read without its rows, and a read after a file was kept with them', async () => {
  const f = fixture()
  const engine = new WindowReadEngine(f.file)
  const reads = vi.spyOn(engine, 'read')
  const host = aLibraryHost(f.directory, {
    store: f.store,
    windowReader: { read: async (input) => engine.read(input), close: async () => engine.close() },
    windowWriterStamp: windowWriterSampler(f.db, () => true),
    filesLibraryRevision: filesLibraryRevision(f.db, () => true),
  })
  cleanup.push(() => host.closeAll())
  const ask = (since?: string) =>
    executeRuntimeCommand(host, new RecordingSink('files-window'), {
      kind: 'filesKept',
      scope: 'tree',
      conversation: 'giver',
      withAdded: true,
      ...(since === undefined ? {} : { since }),
    })

  const first = (await ask()) as { ok: true; files: unknown[]; revision?: string }
  expect(first).toMatchObject({ ok: true, files: [] })
  const revision = first.revision
  expect(revision).toEqual(expect.any(String))
  reads.mockClear()
  expect(await ask(revision)).toEqual({ ok: true, unchanged: true, revision })
  expect(reads, 'an unchanged read reads nothing').not.toHaveBeenCalled()

  f.store.addResource(
    {
      piece: 'given',
      role: 'made',
      name: 'report.md',
      title: 'Fictional report',
      summary: null,
      sha256: 'a'.repeat(64),
      bytes: 10,
      addedBy: 'holder',
    },
    5,
  )
  const after = (await ask(revision)) as { ok: true; files: { name: string }[]; revision?: string }
  expect(after.files.map((file) => file.name)).toEqual(['report.md'])
  expect(after.revision).not.toBe(revision)
  expect(await ask(after.revision)).toEqual({ ok: true, unchanged: true, revision: after.revision })
})

it('reads Work cold after a rewrite overtakes its reused read', async () => {
  const f = fixture()
  const ordinal = f.store.nextOrdinal('holder')
  const reply = {
    type: 'work_replied' as const,
    piece: 'given',
    outcome: 'done' as const,
    summary: 'Fictional result',
    resources: [],
  }
  f.store.append('holder', ordinal, reply, 3)
  const engine = new WindowReadEngine(f.file)
  const asked: boolean[] = []
  const { host } = hostWith(f, {
    read: async (input) => {
      if (input.kind === 'work-given') {
        asked.push('reuse' in input)
        f.db
          .prepare("UPDATE events SET payload=? WHERE session_id='holder' AND ordinal=?")
          .run(
            JSON.stringify({ ...reply, outcome: asked.length === 1 ? 'failed' : 'blocked' }),
            ordinal,
          )
      }
      return engine.read(input)
    },
    close: async () => engine.close(),
  })
  await host.readForWindow(() => undefined, 'listing')
  const answer = await host.workGivenBy('giver')
  expect(asked).toEqual([true, false])
  expect(answer.rows[0]?.outcome).toBe('blocked')
  expect(answer).toEqual(createSessionStore(f.db).workGivenOutBy('giver'))
})

it('executes the window command in a real worker and handles input before its held reply', async () => {
  const f = fixture()
  const reader = await startAWindowReader(f.file, f.directory, 'work.cjs')
  let release!: () => void
  const hold = new Promise<void>((resolve) => {
    release = resolve
  })
  let arrived!: () => void
  const nativeRead = new Promise<void>((resolve) => {
    arrived = resolve
  })
  const { host, mainFold } = hostWith(f, {
    read: async (input, signal) => {
      const result = await reader.read(input, signal)
      if (input.kind === 'work-given') {
        arrived()
        await hold
      }
      return result
    },
    close: () => reader.close(),
  })
  const expected = createSessionStore(f.db).workGivenOutBy('giver')
  let settled = false
  const pending = executeRuntimeCommand(host, new RecordingSink('work-window'), {
    kind: 'workGivenBy',
    sessionId: 'giver',
  }).then((answer) => {
    settled = true
    return answer
  })
  try {
    await nativeRead
    await new Promise<void>((resolve) => setImmediate(resolve))
    expect(host.readConversationIdentity('giver')).not.toBeNull()
    expect(settled).toBe(false)
    expect(mainFold).not.toHaveBeenCalled()
  } finally {
    release()
  }
  expect(await pending).toEqual(expected)
  expect(mainFold).not.toHaveBeenCalled()
}, 60_000)

it.each(['missing', 'busy', 'failed'] as const)(
  'refuses a %s reader without folding on main',
  async (failure) => {
    const f = fixture()
    const { host, mainFold } = hostWith(
      f,
      failure === 'missing'
        ? undefined
        : {
            read: async () => {
              throw new WindowReadUnavailable(failure === 'busy' ? 'busy' : 'failed')
            },
            close: async () => {},
          },
    )
    await expect(host.workGivenBy('giver')).rejects.toThrow()
    expect(mainFold).not.toHaveBeenCalled()
  },
)

it('retains the generic two-attempt snapshot rule when a writer overtakes each reply', async () => {
  const f = fixture()
  const engine = new WindowReadEngine(f.file)
  const read = vi.fn(async (input: Parameters<WindowReadEngine['read']>[0]) => {
    const result = engine.read(input)
    if (input.kind === 'work-given')
      f.store.setAgentDisplayName('holder', `Moved ${read.mock.calls.length}`)
    return result
  })
  const { host, mainFold } = hostWith(f, { read, close: async () => engine.close() })
  const before = createSessionStore(f.db).workGivenOutBy('giver')
  expect(await host.workGivenBy('giver')).toEqual(before)
  expect(read.mock.calls.filter(([input]) => input.kind === 'work-given')).toHaveLength(2)
  expect(mainFold).not.toHaveBeenCalled()
})

it.each([
  ['another conversation', 'bystander', 1],
  ['the holder of its work', 'holder', 2],
])(
  'a Work read overtaken only by a write to %s is read %s time(s) (card 1378)',
  async (_, writer, reads) => {
    const f = fixture()
    f.owner('bystander')
    const engine = new WindowReadEngine(f.file)
    let written = false
    const read = vi.fn(async (input: Parameters<WindowReadEngine['read']>[0]) => {
      const result = engine.read(input)
      // A status line lands while the read waits, before its answer is judged.
      if (input.kind === 'work-given' && !written) {
        written = true
        f.store.append(writer, f.store.nextOrdinal(writer), { type: 'status', state: 'working' }, 5)
      }
      return result
    })
    const { host, mainFold } = hostWith(f, { read, close: async () => engine.close() })
    expect(await host.workGivenBy('giver')).toEqual(
      createSessionStore(f.db).workGivenOutBy('giver'),
    )
    expect(read.mock.calls.filter(([input]) => input.kind === 'work-given')).toHaveLength(reads)
    expect(mainFold).not.toHaveBeenCalled()
  },
)

it('settles a pending read on close and never starts another one', async () => {
  const f = fixture()
  let reject!: (error: Error) => void
  const read = vi.fn(
    () =>
      new Promise<WindowReadResult>((_resolve, failed) => {
        reject = failed
      }),
  )
  const { host, mainFold } = hostWith(f, {
    read,
    close: async () => reject(new WindowReadUnavailable()),
  })
  const pending = host.workGivenBy('giver')
  const refused = expect(pending).rejects.toThrow()
  await host.closeAll()
  await refused
  const calls = read.mock.calls.length
  await expect(host.workGivenBy('giver')).rejects.toThrow()
  expect(read).toHaveBeenCalledTimes(calls)
  expect(mainFold).not.toHaveBeenCalled()
})

it('admits Files and listing while two Work replies still hold their reader permits', async () => {
  const f = fixture()
  const bundle = await bundleAWorker(
    'src/main/db/window-reader.worker.ts',
    f.directory,
    'headroom.cjs',
  )
  expect(WINDOW_READ_BOUNDS.pending).toBe(16)

  for (const workCount of [4, 2]) {
    const worker = new Worker(bundle, { workerData: { file: f.file } })
    const transport = Object.assign(new EventEmitter(), {
      postMessage: worker.postMessage.bind(worker),
      terminate: worker.terminate.bind(worker),
    })
    const reader = new WindowWorkerReader(transport)
    const held: Array<{ id: number; type: 'read' | 'failed'; result?: WindowReadResult }> = []
    const occupied = 12 + workCount
    let withhold = true
    worker.on('message', (message) => {
      // A delivered reply, not the worker finishing its query, releases the reader permit.
      if (withhold && message.id <= occupied && ['read', 'failed'].includes(message.type))
        held.push(message)
      else transport.emit('message', message)
    })
    worker.on('error', (error) => transport.emit('error', error))
    worker.on('exit', (code) => transport.emit('exit', code))

    const earlier = Promise.allSettled([
      ...Array.from({ length: 12 }, () => reader.read({ kind: 'activity', from: 0, to: 10 })),
      ...Array.from({ length: workCount }, () => reader.read(query)),
    ])
    try {
      const files = reader.read({ kind: 'files', sessionId: 'giver', givers: ['giver'] })
      const listing = reader.read({ kind: 'listing' })
      if (workCount === 4) {
        await Promise.all([
          expect(files).rejects.toMatchObject({ why: 'busy' }),
          expect(listing).rejects.toMatchObject({ why: 'busy' }),
        ])
      } else {
        const meanwhile = (read: Promise<unknown>) =>
          Promise.race([
            read.then(
              () => 'answered',
              (error: { why?: string }) => error.why,
            ),
            new Promise((resolve) => setTimeout(() => resolve('waiting'), 200)),
          ])
        // Both are admitted. The worker runs one read at a time, so it holds only the first reply.
        await waitFor(() => held.length > 0, 'the worker to answer its first read')
        expect(await meanwhile(files)).toBe('waiting')
        expect(await meanwhile(listing)).toBe('waiting')
        expect(held).toHaveLength(1)
        withhold = false
        for (const message of held.splice(0)) transport.emit('message', message)
        await Promise.all([
          expect(files).resolves.toMatchObject({ kind: 'files' }),
          expect(listing).resolves.toMatchObject({ kind: 'listing' }),
        ])
      }
    } finally {
      withhold = false
      for (const message of held) transport.emit('message', message)
      await reader.close()
      await earlier
    }
  }
}, 60_000)

it('reads relationship edges without folding recipient history on main', async () => {
  const f = fixture()
  f.db.exec(`WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM n WHERE i<3000)
    INSERT INTO events (id,session_id,generation,ordinal,type,payload,created_at)
    SELECT 'recipient-status-' || i, 'holder', 0, i+10, 'status', '{"type":"status","state":"idle"}', 2
    FROM n`)
  f.store.append(
    'holder',
    f.store.nextOrdinal('holder'),
    { type: 'work_replied', piece: 'given', outcome: 'done', summary: 'Done', resources: [] },
    3,
  )
  const expected = createSessionStore(f.db).workThisOneGaveOut('giver')
  const reader = await startAWindowReader(f.file, f.directory, 'relationships.cjs')
  const { host } = hostWith(f, reader)
  const foldedOnMain = vi.spyOn(f.store, 'workThisOneGaveOut')
  const answer = await executeRuntimeCommand(host, new RecordingSink('relationships-window'), {
    kind: 'whoCalledWhom',
    sessionId: 'giver',
  })
  expect(answer).toMatchObject({ workGivenOut: expected })
  expect(foldedOnMain).not.toHaveBeenCalled()
}, 60_000)

it('answers the relationship read from the second snapshot when a writer moves during both', async () => {
  const f = fixture()
  const engine = new WindowReadEngine(f.file)
  const changes = [
    { type: 'work_retitled', piece: 'given', title: 'Revised work', by: 'giver' },
    { type: 'work_replied', piece: 'given', outcome: 'done', summary: 'Done', resources: [] },
  ] as const
  let attempts = 0
  let afterTheFirst: ReturnType<typeof f.store.workThisOneGaveOut> | undefined
  const { host } = hostWith(f, {
    read: async (input) => {
      const result = engine.read(input)
      if (input.kind === 'work-given-edges') {
        if (attempts === 1) afterTheFirst = f.store.workThisOneGaveOut('giver')
        const change = changes[attempts++]
        if (change !== undefined)
          f.store.append('holder', f.store.nextOrdinal('holder'), change, 3 + attempts)
      }
      return result
    },
    close: async () => engine.close(),
  })

  const answered = await host.whoCalledWhom('giver')
  expect(attempts).toBe(2)
  // The second snapshot, taken before the second write. The answer also marks what a person may
  // do with each piece, so it is compared as a superset of the store's walk.
  expect(answered.workGivenOut).toMatchObject(afterTheFirst!)
  expect(answered.workGivenOut.rows[0]).not.toMatchObject({ state: 'answered' })
  expect(answered.workGivenOut.rows[0]).toMatchObject({ title: 'Revised work' })
  const current = await host.whoCalledWhom('giver')
  expect(current.workGivenOut).toEqual(f.store.workThisOneGaveOut('giver'))
  expect(current.workGivenOut.rows[0]).toMatchObject({
    title: 'Revised work',
    state: 'answered',
    outcome: 'done',
  })
})

it('prepares footer facts through the worker, with no given work folded on main', async () => {
  const f = fixture()
  const reader = await startAWindowReader(f.file, f.directory, 'footer-facts.cjs')
  const { host } = hostWith(f, reader)
  const foldedOnMain = vi.spyOn(f.store, 'piecesGivenBy').mockImplementation(() => {
    throw new Error('Given work was folded on main')
  })
  const prepared = await host['prepareTurnBlock'](
    { id: 'giver' } as Parameters<(typeof host)['prepareTurnBlock']>[0],
    null,
  )
  expect(prepared.unmoved()).toBe(true)
  expect(prepared.facts.helpers.map((row) => row.piece)).toEqual(['given'])
  expect(prepared.facts.helpersIncomplete).toBe(false)
  expect(foldedOnMain).not.toHaveBeenCalled()
}, 60_000)

it('asks for all the open work a footer needs in one read, however many helpers there are', async () => {
  const f = fixture()
  const helpers = Array.from({ length: 12 }, (_, at) => `helper-${String(at).padStart(2, '0')}`)
  for (const [at, helper] of helpers.entries()) {
    f.owner(helper)
    give(f, `open-${helper}`, 2 + at, 'Open work', helper)
    f.owner(`${helper}-own`)
    give(f, `deep-${helper}`, 1, 'Work a helper gave', `${helper}-own`, helper)
  }
  // Forty pieces that ended long ago are no reason to open their holders.
  for (let at = 0; at < 40; at++) {
    f.owner(`done-${at}`)
    give(f, `ended-${at}`, 100 + at, 'Ended work', `done-${at}`)
    f.store.append(
      `done-${at}`,
      f.store.nextOrdinal(`done-${at}`),
      { type: 'work_replied', piece: `ended-${at}`, outcome: 'done', summary: '', resources: [] },
      200,
    )
  }
  const engine = new WindowReadEngine(f.file)
  const asked: WindowReadQuery[] = []
  const { host } = hostWith(f, {
    read: async (query) => {
      asked.push(query)
      return engine.read(query)
    },
    close: async () => engine.close(),
  })
  // The folds this read keeps are used again by the ones that follow.
  await host['windowReads'].query({ kind: 'routes' }, () => null)
  const opened = vi.spyOn(f.store, 'turnBlockPiecesOwnedBy')
  asked.length = 0
  const { facts } = await host['prepareTurnBlock'](
    { id: 'giver' } as Parameters<(typeof host)['prepareTurnBlock']>[0],
    null,
  )
  expect(asked).toEqual([
    { kind: 'pieces-given', givers: ['giver'], andTheirHolders: true, reuse: expect.anything() },
  ])
  expect(facts.helpersIncomplete).toBe(false)
  expect(facts.helpers.map((row) => row.piece)).toEqual([
    'given',
    ...helpers.map((helper) => `open-${helper}`),
  ])
  // Main opens the holders of its open work and nobody below or behind them.
  expect([...new Set(opened.mock.calls.map(([owner]) => owner))].sort()).toEqual(
    ['giver', 'holder', ...helpers].sort(),
  )

  // A holder that took another's place: what that one gave is asked for as well, all in one more read.
  give(f, 'given-before', 1, 'Given before the change of place', 'done-0', 'helper-00-own')
  const standsFor = host['deliveryAndWindow'].theIdsItStandsFor.bind(host['deliveryAndWindow'])
  vi.spyOn(host['deliveryAndWindow'], 'theIdsItStandsFor').mockImplementation((id) =>
    id === 'helper-00' ? ['helper-00', 'helper-00-own'] : standsFor(id),
  )
  asked.length = 0
  const again = await host['prepareTurnBlock'](
    { id: 'giver' } as Parameters<(typeof host)['prepareTurnBlock']>[0],
    null,
  )
  expect(asked.map((query) => (query.kind === 'pieces-given' ? query.givers : query.kind))).toEqual(
    [['giver'], ['helper-00-own']],
  )
  expect(again.facts.helpers).toEqual(
    facts.helpers.map((row) => expect.objectContaining({ piece: row.piece })),
  )
  expect(again.facts.helpersIncomplete).toBe(false)
})

it.each([1, 2])(
  'stops preparing the footer when batch %s answers after the deadline',
  async (late) => {
    const f = fixture()
    f.owner('previous')
    f.owner('broken')
    give(f, 'other', 2, 'Other work', 'broken')
    const engine = new WindowReadEngine(f.file)
    theFoldOf(engine, 'broken', () => true)
    const held = deferredRelease()
    const asked: (readonly string[])[] = []
    const { host } = hostWith(f, {
      read: async (query) => {
        const answer = engine.read(query)
        if (query.kind === 'pieces-given') {
          asked.push(query.givers)
          if (asked.length === late) await held.promise
        }
        return answer
      },
      close: async () => engine.close(),
    })
    const standsFor = host['deliveryAndWindow'].theIdsItStandsFor.bind(host['deliveryAndWindow'])
    vi.spyOn(host['deliveryAndWindow'], 'theIdsItStandsFor').mockImplementation((id) =>
      id === 'holder' ? ['holder', 'previous'] : standsFor(id),
    )
    const routed = vi.spyOn(f.store, 'routedRequestsOf')
    const warned = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    try {
      const { facts } = await host['prepareTurnBlock'](
        { id: 'giver' } as Parameters<(typeof host)['prepareTurnBlock']>[0],
        null,
      )
      expect(facts).toMatchObject({ helpers: [], helpersIncomplete: true })
    } finally {
      // The host's own first look at all work opened ledgers during the wait; only later ones count.
      routed.mockClear()
      held.release()
    }
    // Let the late reply reach the host before checking for extra work and warnings.
    await new Promise<void>((resolve) => setImmediate(resolve))
    expect(asked).toEqual(late === 1 ? [['giver']] : [['giver'], ['previous']])
    const warnings = warned.mock.calls.map(([line]) => String(line))
    const deadline = warnings.filter((line) =>
      line.startsWith(`turn block limit passed for giver after ${late} reads`),
    )
    expect(deadline).toHaveLength(1)
    expect([
      ...new Set(warnings.filter((line) => line.includes('could not be read and was skipped'))),
    ]).toEqual([
      'session ledger: broken could not be read and was skipped (fictional database read error)',
    ])
    expect(routed.mock.calls.map(([id]) => id)).not.toContain('holder')
  },
)

it.each(['in time', 'after the deadline'])(
  "says why a holder's other question failed, and stops when it fails %s",
  async (when) => {
    const f = fixture()
    f.owner('previous')
    const engine = new WindowReadEngine(f.file)
    const held = deferredRelease()
    if (when === 'in time') held.release()
    const { host } = hostWith(f, {
      read: async (query) => {
        if (query.kind === 'pieces-given' && query.givers.includes('previous')) {
          await held.promise
          throw new Error('fictional second read error')
        }
        return engine.read(query)
      },
      close: async () => engine.close(),
    })
    const standsFor = host['deliveryAndWindow'].theIdsItStandsFor.bind(host['deliveryAndWindow'])
    vi.spyOn(host['deliveryAndWindow'], 'theIdsItStandsFor').mockImplementation((id) =>
      id === 'holder' ? ['holder', 'previous'] : standsFor(id),
    )
    const warned = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    try {
      const { facts } = await host['prepareTurnBlock'](
        { id: 'giver' } as Parameters<(typeof host)['prepareTurnBlock']>[0],
        null,
      )
      expect(facts.helpersIncomplete).toBe(true)
    } finally {
      held.release()
    }
    await new Promise<void>((resolve) => setImmediate(resolve))
    const lines = warned.mock.calls.map(([line]) => String(line))
    expect(lines.filter((line) => line.includes('turn helper was not read'))).toEqual([])
    expect(lines.some((line) => line.includes('fictional second read error'))).toBe(
      when === 'in time',
    )
  },
)

it.each([
  ['its own helper', 'holder'],
  ["its helper's helper", 'below'],
  ['a helper that ended long ago', 'done'],
])(
  'says a footer is incomplete when the whole ledger of %s cannot be read',
  async (_who, broken) => {
    const f = fixture()
    for (const id of ['below', 'done']) f.owner(id)
    give(f, 'deep', 1, 'Work a helper gave', 'below', 'holder')
    give(f, 'ended', 2, 'Ended work', 'done')
    f.store.append(
      'done',
      f.store.nextOrdinal('done'),
      { type: 'work_replied', piece: 'ended', outcome: 'done', summary: '', resources: [] },
      3,
    )
    const engine = new WindowReadEngine(f.file)
    let failing = false
    theFoldOf(engine, broken, () => failing)
    const { host } = hostWith(f, {
      read: async (query) => engine.read(query),
      close: async () => engine.close(),
    })
    const footer = async () =>
      (
        await host['prepareTurnBlock'](
          { id: 'giver' } as Parameters<(typeof host)['prepareTurnBlock']>[0],
          null,
        )
      ).facts
    expect(await footer()).toMatchObject({ helpersIncomplete: false })

    // One unread row in a ledger that ended long ago does not mark the footer for good.
    f.db
      .prepare(
        `INSERT INTO events (id,session_id,generation,ordinal,type,payload,created_at)
     VALUES ('bad','done',0,?,'work_replied','{',4)`,
      )
      .run(f.store.nextOrdinal('done'))
    f.store.checkCommitted()
    expect(await footer()).toMatchObject({ helpersIncomplete: false })

    failing = true
    const read = engine.read({ kind: 'pieces-given', givers: ['giver'], andTheirHolders: true })
    expect(read.kind === 'pieces-given' && read.pieces.skipped).toContainEqual([
      broken,
      ['the-whole-ledger'],
    ])
    expect(await footer()).toMatchObject({ helpersIncomplete: true, nobodyWaiting: false })
  },
)

it('discards the whole prepared footer after two moving snapshots', async () => {
  const f = fixture()
  const engine = new WindowReadEngine(f.file)
  let attempts = 0
  let moving = true
  const { host } = hostWith(f, {
    read: async (query) => {
      const answer = engine.read(query)
      if (moving && query.kind === 'pieces-given' && query.givers.includes('giver')) {
        f.store.append(
          'holder',
          f.store.nextOrdinal('holder'),
          {
            type: 'work_status_set',
            piece: 'given',
            line: `Update ${++attempts}`,
            by: 'holder',
          },
          10 + attempts,
        )
      }
      return answer
    },
    close: async () => engine.close(),
  })
  const session = { id: 'giver' } as Parameters<(typeof host)['prepareTurnBlock']>[0]
  const moved = await host['prepareTurnBlock'](session, null)
  expect(attempts).toBe(2)
  expect(moved.facts).toMatchObject({ helpers: [], helpersIncomplete: true, nobodyWaiting: false })
  moving = false
  const fresh = await host['prepareTurnBlock'](session, null)
  expect(fresh.unmoved()).toBe(true)
  expect(fresh.facts.helpers.map((row) => row.piece)).toEqual(['given'])
  expect(fresh.facts.helpersIncomplete).toBe(false)
})

// Card 1344 follow-up: a giver's pieces fold every ledger it gave to, so the window worker folds
// what is still open for the start notice, and the main thread does not.
it('the worker answers what givers gave that is still open, as the store does, without briefs', () => {
  const f = fixture()
  const engine = new WindowReadEngine(f.file)
  cleanup.push(() => engine.close())
  const result = engine.read({ kind: 'pieces-given', givers: ['giver', 'holder'] })
  expect(result.kind).toBe('pieces-given')
  if (result.kind !== 'pieces-given') return
  const open = [
    ...f.store.piecesGivenBy('giver', undefined, 'open'),
    ...f.store.piecesGivenBy('holder', undefined, 'open'),
  ]
  expect(open.length).toBeGreaterThan(0)
  expect(result.pieces.value).toEqual(open.map(withoutBrief))
  expect(JSON.stringify(result)).not.toContain('Report the result')
})

it('with a window worker, the start notice folds no given work on main', async () => {
  const f = fixture()
  const engine = new WindowReadEngine(f.file)
  const asked: string[] = []
  const { host } = hostWith(f, {
    read: async (input) => {
      asked.push(input.kind)
      return engine.read(input)
    },
    close: async () => engine.close(),
  })
  const open = f.store.piecesGivenBy('giver', undefined, 'open')
  const foldedOnMain = vi.spyOn(f.store, 'piecesGivenBy')

  const given = await host.openWorkGivenBy(['giver'])
  expect(given.map(({ piece, state }) => ({ piece, state }))).toEqual(
    open.map(({ piece, state }) => ({ piece, state })),
  )
  expect(() => given[0]!.brief).toThrow()
  expect(foldedOnMain).not.toHaveBeenCalled()
  expect(asked).toEqual(['pieces-given'])
})

it('without a window worker, the start notice reads what was given at once, as before', () => {
  const f = fixture()
  const { host } = hostWith(f)
  expect(host.openWorkGivenBy(['giver'])).toEqual(f.store.piecesGivenBy('giver', undefined, 'open'))
})

// Card 1344, part 3: with a window worker, list_tasks folds the given half there and gets back only
// what its listing can show, with the rest counted. The board must read the same either way.
it('list_tasks reads the same board with and without a window worker, for every listing', async () => {
  const f = fixture()
  for (const [piece, number] of [
    ['second', 2],
    ['third', 3],
    ['fourth', 4],
  ] as const) {
    give(f, piece, number, `Fictional ${piece}`)
  }
  for (const [piece, outcome] of [
    ['second', 'done'],
    ['third', 'failed'],
    ['fourth', 'done'],
  ] as const) {
    f.store.append(
      'holder',
      f.store.nextOrdinal('holder'),
      { type: 'work_replied', piece, outcome, summary: 'Fictional summary', resources: [] },
      10 + f.store.nextOrdinal('holder'),
    )
  }
  const engine = new WindowReadEngine(f.file)
  const asked: string[] = []
  const withWorker = hostWith(f, {
    read: async (input) => {
      asked.push(input.kind)
      return engine.read(input)
    },
    close: async () => engine.close(),
  }).host
  const onMain = hostWith(f).host
  const listings = [
    {},
    { state: 'all', limit: 1 },
    { state: 'ended', limit: 2 },
    { state: 'ended' },
  ]
  for (const args of listings) {
    const expected = await answerOn(agentToolsFor(onMain, 'giver'), 'list_tasks', args)
    const foldedOnMain = vi.spyOn(f.store, 'piecesGivenBy')
    const answered = await answerOn(agentToolsFor(withWorker, 'giver'), 'list_tasks', args)
    // The giver's own board is not folded on main. What an open piece's holder is waiting on is
    // still read for that holder, as before.
    const folded = foldedOnMain.mock.calls.map(([giver]) => giver)
    expect(folded, JSON.stringify(args)).not.toContain('giver')
    foldedOnMain.mockRestore()
    expect(answered.text, JSON.stringify(args)).toBe(expected.text)
    expect(answered.structured, JSON.stringify(args)).toEqual(expected.structured)
  }
  expect(asked.filter((kind) => kind === 'board-given')).toHaveLength(listings.length)
})

it('list_tasks keeps a piece whose answer became held for the giver while the worker read', async () => {
  // Card 1525: the piece ends, and its answer is held for the giver, after list_tasks began but
  // before the worker read the board. It must stay listed as held, not counted as done.
  const f = fixture()
  give(f, 'late', 2, 'Fictional late work')
  const held = new Set<string>()
  const end = () => {
    f.store.append(
      'holder',
      f.store.nextOrdinal('holder'),
      { type: 'work_replied', piece: 'late', outcome: 'done', summary: 'Fictional', resources: [] },
      10 + f.store.nextOrdinal('holder'),
    )
    held.add('late')
  }
  const engine = new WindowReadEngine(f.file)
  const withWorker = hostWith(f, {
    read: async (input) => {
      if (input.kind === 'board-given' && !held.has('late')) end()
      return engine.read(input)
    },
    close: async () => engine.close(),
  }).host
  vi.spyOn(withWorker, 'answersHeldFor').mockImplementation(() => new Set(held))
  const answered = await answerOn(agentToolsFor(withWorker, 'giver'), 'list_tasks', {})
  expect(held.has('late')).toBe(true)

  const onMain = hostWith(f).host
  vi.spyOn(onMain, 'answersHeldFor').mockImplementation(() => new Set(held))
  const expected = await answerOn(agentToolsFor(onMain, 'giver'), 'list_tasks', {})
  expect(expected.text).toContain('Fictional late work')
  expect(answered.text).toBe(expected.text)
  expect(answered.structured).toEqual(expected.structured)
})
