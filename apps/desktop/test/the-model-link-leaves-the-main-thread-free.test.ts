import { Worker } from 'node:worker_threads'
import { expect, it } from 'vitest'
import { modelLinkReaderIn } from '../src/main/db/session-model-reader'
import { DEFAULT_PROFILE_ID } from '../src/main/profiles'
import { bundleAWorker } from './helpers/bundle-a-worker'
import { hostsOverAScratchDatabase } from './lib/hosts-over-a-scratch-database'

const scratch = hostsOverAScratchDatabase('brobot2-link-large-')
/** About a megabyte of structured launch record, which the ledger read must parse. */
const record = (model: string) => ({
  type: 'launched' as const,
  promptStart: { model },
  padding: Array.from({ length: 30_000 }, (_, n) => ({ id: n, name: 'fictional' })),
})

/** Adds conversations with no model whose launch records are large, as an old workspace's are. */
function conversationsWithLargeLaunchRecords(from: number, to: number): void {
  const { store } = scratch
  scratch.db.transaction(() => {
    for (let n = from; n < to; n += 1) {
      const id = `legacy-${n}`
      store.create({
        id,
        provider: 'codex',
        connectionId: 'codex:sign-in',
        cwd: scratch.dir,
        approvalMode: 'ask',
        profileId: DEFAULT_PROFILE_ID,
      })
      store.append(id, store.nextOrdinal(id), record(`fictional-model-${n}`) as never, 1)
    }
  })()
}

/** Grows the workspace until reading it on the store's own connection takes about `ms`. */
function aWorkspaceTakingToRead(ms: number): { conversations: number; readMs: number } {
  const timed = () => {
    const startedAt = performance.now()
    scratch.store.unrecordedLaunches()
    return performance.now() - startedAt
  }
  const probe = 4
  conversationsWithLargeLaunchRecords(0, probe)
  const conversations = Math.min(300, Math.ceil((ms / Math.max(timed(), 1)) * probe))
  conversationsWithLargeLaunchRecords(probe, conversations)
  return { conversations, readMs: timed() }
}

async function theWorkersReader() {
  const file = await bundleAWorker(
    'src/main/db/session-model-launches.worker.ts',
    scratch.dir,
    'session-model-launches.cjs',
  )
  return modelLinkReaderIn(
    (stop) => new Worker(file, { workerData: { file: scratch.db.name, stop } }),
  )
}

it('reads the same launches in a worker as on the store’s own connection', async () => {
  scratch.store.create({
    id: 'legacy-conversation',
    provider: 'codex',
    connectionId: 'codex:sign-in',
    cwd: scratch.dir,
    approvalMode: 'ask',
    profileId: DEFAULT_PROFILE_ID,
  })
  scratch.store.append(
    'legacy-conversation',
    0,
    { type: 'launched', promptStart: { model: 'fictional-model' } },
    1,
  )
  const reader = await theWorkersReader()

  const launches = await reader.read()

  expect(launches).toEqual([
    { id: 'legacy-conversation', provider: 'codex', model: 'fictional-model', settings: null },
  ])
  expect(launches).toEqual(scratch.store.unrecordedLaunches())
})

it('stops between two conversations when it is closed during the read', async () => {
  conversationsWithLargeLaunchRecords(0, 1)
  const reader = await theWorkersReader()
  const reading = expect(reader.read()).rejects.toThrow('asked to stop')

  await reader.close()

  await reading
})

it('links a large old workspace without holding the main thread while it reads', async () => {
  const { conversations, readMs } = aWorkspaceTakingToRead(800)
  const reader = await theWorkersReader()
  const host = scratch.host({ modelLinkReader: reader })
  let longestStall = 0
  let last = performance.now()
  const heartbeat = setInterval(() => {
    const now = performance.now()
    longestStall = Math.max(longestStall, now - last)
    last = now
  }, 5)
  await new Promise((resolve) => setTimeout(resolve, 30))
  longestStall = 0
  last = performance.now()

  await host.linkOlderConversations()
  clearInterval(heartbeat)

  expect(scratch.store.whatItRunsOn('legacy-0')?.model).toBe('fictional-model-0')
  expect(scratch.store.whatItRunsOn(`legacy-${conversations - 1}`)?.model).toBe(
    `fictional-model-${conversations - 1}`,
  )
  expect(scratch.db.pragma('user_version', { simple: true })).toBe(1)
  // Reading on this thread would hold it for readMs; the link holds it for a small part of that.
  expect(readMs).toBeGreaterThan(150)
  expect(longestStall).toBeLessThan(readMs / 3)
}, 120_000)
