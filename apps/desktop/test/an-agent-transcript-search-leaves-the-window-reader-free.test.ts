import { once } from 'node:events'
import { setTimeout as deadline } from 'node:timers/promises'
import { MessageChannel, Worker } from 'node:worker_threads'
import { expect, it, vi } from 'vitest'
import { PastWorkSearchReader } from '../src/main/database/past-work-search-reader'
import { agentToolsFor } from '../src/main/runtime/agent-tools'
import { bundleAWorker } from './helpers/bundle-a-worker'
import { startAWindowReader } from './helpers/start-a-window-reader'
import { answerOn } from './helpers/call-tool'
import { aLibraryHost } from './helpers/files-library-fixture'
import { world } from './profile-past-work-search-fixtures'

async function heldAgentReader(directory: string, file: string) {
  const entry = await bundleAWorker(
    'test/fixtures/held-transcript-search.worker.ts',
    directory,
    'agent-reader.cjs',
  )
  const gate = new Int32Array(new SharedArrayBuffer(Int32Array.BYTES_PER_ELEMENT))
  const signals = new MessageChannel()
  const start = vi.fn(
    () =>
      new Worker(entry, {
        workerData: { file, gate: gate.buffer, signals: signals.port2 },
        transferList: [signals.port2],
      }),
  )
  const reader = new PastWorkSearchReader(start)
  return {
    reader,
    start,
    port: signals.port1,
    release: () => {
      Atomics.store(gate, 0, 1)
      Atomics.notify(gate, 0)
    },
  }
}

it('answers the window while an agent searches, then serves both queued agent reads', async () => {
  const { directory, file, store, create, append } = world()
  const caller = 'fictional-reader'
  const session = 'fictional-conversation'
  create(caller)
  create(session)
  for (let turn = 0; turn < 4; turn++) {
    append(session, { type: 'user_turn', text: `Éclair question ${turn}` })
    append(session, { type: 'assistant_message', text: `Éclair answer ${turn}` })
    append(session, { type: 'turn', state: 'completed' })
  }
  const query = { back: 1, search: 'éclair', before: 9, kind: 'answers' } as const
  const expected = {
    lastExchange: store.lastExchange(session),
    ...store.transcript(session, query),
  }
  const source = store.pastWorkSearchSource(caller)!
  const expectedPastWork = store.searchPastWork(caller, 'éclair')
  expect(expectedPastWork.ok).toBe(true)

  const { reader: agent, start, port, release } = await heldAgentReader(directory, file)
  const window = await startAWindowReader(file, directory, 'window-reader.cjs')
  const mainRead = vi.spyOn(store, 'transcript')
  const host = aLibraryHost(directory, {
    store,
    pastWorkSearchReader: agent,
    readAgentTranscript: (target, read) => agent.readTranscript(target, read),
    windowReader: window,
    afterFirstWindowLoad: new Promise(() => {}),
  })
  try {
    const entered = once(port, 'message')
    const result = answerOn(agentToolsFor(host, caller), 'read_transcript', {
      agent: session,
      turns_back: 1,
      search: query.search,
      before: query.before,
      kind: query.kind,
    })
    let transcriptFinished = false
    void result.then(
      () => {
        transcriptFinished = true
      },
      () => {
        transcriptFinished = true
      },
    )
    await expect(
      Promise.race([entered, result.then(() => 'transcript answered without entering the worker')]),
    ).resolves.toEqual(['searching'])
    const pastWork = agent.read(source, caller, 'éclair')
    const pages = Promise.all(
      Array.from({ length: 10 }, () => agent.readTranscript(session, query)),
    )
    void pages.catch(() => {})
    await expect(
      window.read({ kind: 'work-given-edges', sessionId: session }),
    ).resolves.toMatchObject({ kind: 'work-given-edges' })
    expect(transcriptFinished).toBe(false)
    expect(mainRead).not.toHaveBeenCalled()

    release()
    const answer = await result
    expect(answer.structured).toMatchObject({ outcome: 'ok', matched: 3, older: true })
    expect(answer.text).toContain('Éclair answer 2')
    expect(answer.text).not.toContain('Éclair answer 3')
    await expect(pastWork).resolves.toEqual(expectedPastWork)
    await expect(pages).resolves.toEqual(
      Array(10).fill({ ...expected, readAt: expect.any(Number) }),
    )
    expect(start).toHaveBeenCalledTimes(1)
  } finally {
    release()
    port.close()
    await host.closeAll()
  }
}, 30_000)

it('quits with a transcript inside SQLite and both kinds of agent read queued', async () => {
  const { directory, file, store, create, append } = world()
  const caller = 'fictional-reader'
  const session = 'fictional-conversation'
  create(caller)
  create(session)
  append(session, { type: 'user_turn', text: 'Éclair question' })
  append(session, { type: 'assistant_message', text: 'Éclair answer' })
  append(session, { type: 'turn', state: 'completed' })
  const source = store.pastWorkSearchSource(caller)!
  const query = { back: 1, search: 'éclair' }
  const { reader, start, port, release } = await heldAgentReader(directory, file)
  const host = aLibraryHost(directory, {
    store,
    pastWorkSearchReader: reader,
    readAgentTranscript: (target, read) => reader.readTranscript(target, read),
    afterFirstWindowLoad: new Promise(() => {}),
  })
  try {
    const entered = once(port, 'message')
    const active = host.readTranscript(session, query)
    void active.catch(() => {})
    await expect(Promise.race([entered, active])).resolves.toEqual(['searching'])
    const exited = once(start.mock.results[0]!.value, 'exit')
    const unwound = once(port, 'message')
    const queuedSearch = reader.read(source, caller, 'éclair')
    const queuedPage = host.readTranscript(session, query)
    const pages = Promise.allSettled([active, queuedPage])
    await expect(
      Promise.race([host.closeAll(), deadline(5_000, 'shutdown stalled', { ref: false })]),
    ).resolves.toBeUndefined()
    await expect(exited).resolves.toEqual([0])
    await expect(unwound).resolves.toEqual(['unwound'])
    await expect(pages).resolves.toMatchObject([{ status: 'rejected' }, { status: 'rejected' }])
    await expect(queuedSearch).resolves.toEqual({ ok: false, reason: 'unavailable' })
    expect(start).toHaveBeenCalledTimes(1)
  } finally {
    release()
    port.close()
    await host.closeAll()
  }
}, 30_000)

it('reads the latest words of a conversation whole through that reader', async () => {
  const { directory, file, store, create, append } = world()
  const caller = 'fictional-reader'
  const session = 'fictional-conversation'
  create(caller)
  create(session)
  const report = `${'The survey goes well. '.repeat(200)}Two halls are left.`
  append(session, { type: 'user_turn', text: 'How far is the survey?' })
  append(session, { type: 'assistant_message', text: report })
  append(session, { type: 'turn', state: 'completed' })
  const entry = await bundleAWorker(
    'src/main/db/past-work-search.worker.ts',
    directory,
    'latest-words.cjs',
  )
  const reader = new PastWorkSearchReader(() => new Worker(entry, { workerData: { file } }))
  const host = aLibraryHost(directory, {
    store,
    pastWorkSearchReader: reader,
    readAgentTranscript: (target, read) => reader.readTranscript(target, read),
    afterFirstWindowLoad: new Promise(() => {}),
  })
  try {
    const answer = await answerOn(agentToolsFor(host, caller), 'read_transcript', {
      agent: session,
      last_answer: true,
    })
    expect(answer.text).toContain(report)
  } finally {
    await host.closeAll()
  }
}, 30_000)
