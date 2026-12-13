import { Worker } from 'node:worker_threads'
import { expect, it } from 'vitest'
import { modelLinkReaderIn } from '../src/main/db/session-model-reader'
import { DEFAULT_PROFILE_ID } from '../src/main/profiles'
import { bundleAWorker } from './helpers/bundle-a-worker'
import { hostsOverAScratchDatabase } from './lib/hosts-over-a-scratch-database'

const scratch = hostsOverAScratchDatabase('brobot2-link-large-')
const CONVERSATIONS = 160
const PROMPT_BYTES = 1_000_000

/** Conversations with no model whose launch records are large, as an old workspace's are. */
function aLargeOldWorkspace(): void {
  const { store } = scratch
  const systemHint = 'x'.repeat(PROMPT_BYTES)
  scratch.db.transaction(() => {
    for (let n = 0; n < CONVERSATIONS; n += 1) {
      const id = `legacy-${n}`
      store.create({
        id,
        provider: 'codex',
        connectionId: 'codex:sign-in',
        cwd: scratch.dir,
        approvalMode: 'ask',
        profileId: DEFAULT_PROFILE_ID,
      })
      store.append(
        id,
        store.nextOrdinal(id),
        { type: 'launched', promptStart: { model: `fictional-model-${n}`, systemHint } },
        1,
      )
    }
  })()
}

async function theWorkersReader() {
  const file = await bundleAWorker(
    'src/main/db/session-model-launches.worker.ts',
    scratch.dir,
    'session-model-launches.cjs',
  )
  return modelLinkReaderIn(() => new Worker(file, { workerData: { file: scratch.db.name } }))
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

it('links a large old workspace without holding the main thread while it reads', async () => {
  aLargeOldWorkspace()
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

  const startedAt = performance.now()
  await host.linkOlderConversations()
  const linkMs = performance.now() - startedAt
  clearInterval(heartbeat)

  expect(scratch.store.whatItRunsOn('legacy-0')?.model).toBe('fictional-model-0')
  expect(scratch.store.whatItRunsOn(`legacy-${CONVERSATIONS - 1}`)?.model).toBe(
    `fictional-model-${CONVERSATIONS - 1}`,
  )
  expect(scratch.db.pragma('user_version', { simple: true })).toBe(1)
  // The read is long enough to matter, and the main thread was never held for most of it.
  expect(linkMs).toBeGreaterThan(300)
  expect(longestStall).toBeLessThan(linkMs / 3)
}, 60_000)
