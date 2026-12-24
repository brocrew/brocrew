import { join } from 'node:path'
import { expect, it, vi } from 'vitest'
import { FakeProviderSessions, FakeRuntime, type FakeSessionHandle } from '@brobot2/runtime/testing'
import { agentToolsFor } from '../src/main/runtime/agent-tools'
import { openDatabase } from '../src/main/db/connection'
import { createSessionStore } from '../src/main/db/session-store'
import { deferredRelease } from './helpers/test-timing'
import { RecordingSink } from './lib/host-fixture'
import { hostsOverAScratchDatabase } from './lib/hosts-over-a-scratch-database'

let clock = 1_800_000_000_000
const scratch = hostsOverAScratchDatabase('fictional-piece-stop-', {
  synthetic: true,
  idsAcrossHosts: true,
  now: () => clock++,
})

it.each(['claude', 'codex'] as const)('given work, answer half written, hard stop: %s', async (provider) => {
  const log: string[] = []
  const window = new RecordingSink('fictional-window')
  const sessions = new FakeProviderSessions()
  const ending = deferredRelease()
  let holdWorker = false
  const runtime = (): FakeRuntime => {
    const one = new FakeRuntime(provider, { sessions })
    const hold = (handle: FakeSessionHandle): FakeSessionHandle => {
      const theirs = handle.events.bind(handle)
      const mine = holdWorker
      handle.events = () =>
        (async function* held() {
          for await (const event of theirs()) {
            if (mine && event.type === 'assistant_message') await ending.promise
            yield event
          }
        })()
      return handle
    }
    const start = one.start.bind(one)
    one.start = async (options) => hold(await start(options))
    const resume = one.resume.bind(one)
    one.resume = async (ref, options) => hold(await resume(ref, options))
    return one
  }
  const host = scratch.host({ createRuntime: runtime })
  const cwd = scratch.folder('fictional-root-')
  try {
    const open = async (profileId: string) =>
      (await host.createSession({ provider, profileId, approvalMode: 'auto', cwd }, window)).sessionId
    const giver = await open('fictional-giver')
    holdWorker = true
    const worker = await open('fictional-worker')
    const tool = agentToolsFor(host, giver).tools.find((one) => one.name === 'give_work')!
    await tool.call({
      profile: 'fictional-worker',
      to: worker,
      title: 'Plants',
      brief: 'Water the fictional plants.',
      definition_of_done: 'They are wet.',
    } as never)
    await vi.waitFor(() =>
      expect(
        scratch.store.events(worker).some(({ event }) => event.type === 'assistant_delta'),
      ).toBe(true),
    )
    const copyPath = join(scratch.dir, 'after-the-stop.sqlite')
    await scratch.db.backup(copyPath)
    const copy = scratch.alsoClose(openDatabase(copyPath))
    const store = createSessionStore(copy, () => clock++)
    const next = scratch.host({ store, createRuntime: runtime })
    await next.listConversations()
    await new Promise((done) => setTimeout(done, 600))
    const rows = (id: string) =>
      store
        .events(id)
        .map(({ event }) => {
          const row = event as unknown as Record<string, unknown>
          const said = [row.text, row.state, row.cause, row.reason].find((one) => typeof one === 'string')
          return `${event.type}${said === undefined ? '' : `(${String(said).replace(/\s+/g, ' ').slice(0, 50)})`}`
        })
        .slice(-14)
        .join(' ')
    log.push(`worker rows: ${rows(worker)}`)
    log.push(`giver rows: ${rows(giver)}`)
    log.push(`pieces of the worker: ${JSON.stringify(store.piecesOwnedBy(worker)).slice(0, 700)}`)
    log.push(`turns: ${JSON.stringify(store.turns(worker).map((t) => t.endReason))}`)
  } finally {
    console.log(`HERE ${provider}\n${log.join('\n')}\nEND`)
    ending.release()
  }
  expect(log.length).toBeGreaterThan(2)
}, 30_000)
