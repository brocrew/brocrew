import { expect, it, vi } from 'vitest'
import type { LeftOnAServer } from '../src/main/runtime/host-dependencies'
import { executeRuntimeCommand } from '../src/main/runtime/ipc'
import { deferredRelease } from './helpers/test-timing'
import { stoppedWhileOutOfReach } from './lib/a-server-conversation-stopped-while-out-of-reach'
import { RecordingSink } from './lib/host-fixture'

type Stopped = Awaited<ReturnType<typeof stoppedWhileOutOfReach>>

/** BroCrew is closed and opened again with its server away; then the conversation is deleted. */
async function deletedAfterARestart(f: Stopped) {
  let left: readonly LeftOnAServer[] = []
  await f.app.recordOpenForQuit()
  await f.app.closeAll()
  const app = f.made.host(
    false,
    { closeDrainTimeoutMs: 200 },
    { leftOnServers: { read: () => left, write: (now) => void (left = now) } },
  )
  const command = { kind: 'deleteConversation', sessionId: f.id, parts: ['records'] }
  expect(
    await executeRuntimeCommand(app, new RecordingSink('fictional-window'), command),
  ).toMatchObject({ done: true, recordsKept: null })
  return {
    left: () => left,
    theServerIsBack: async () => {
      f.made.nextLink()
      await app['serverConversations'].retryDisconnected()
    },
    done: async () => {
      await app.recordOpenForQuit()
      await app.closeAll()
    },
  }
}

// Idle, it was stopped here while its server was away, so its record says it ended; its program
// there never heard of it.
it('a conversation the app stopped while out of reach, and then deleted, ends on its server', async () => {
  const f = await stoppedWhileOutOfReach(true)
  try {
    const app = await deletedAfterARestart(f)
    expect(app.left()).toHaveLength(1)
    await app.theServerIsBack()
    expect(f.steps).toEqual(['program 1 runs', 'program 1 exits'])
    expect(app.left()).toEqual([])
    await app.done()
  } finally {
    await f.done()
  }
}, 30_000)

it('a start cut by a lost link ends on its server once the conversation is deleted', async () => {
  const f = await stoppedWhileOutOfReach()
  const starting = deferredRelease()
  const goOn = deferredRelease()
  try {
    f.made.nextLink()
    const resume = f.made.resume.getMockImplementation()!
    f.made.resume.mockImplementationOnce(async (ref, options) => {
      starting.release()
      await goOn.promise
      return resume(ref, options)
    })
    const cut = f.send('Cut.').catch((error: unknown) => error)
    await starting.promise
    f.made.loseTheLinkUnnoticed()
    await cut
    goOn.release()
    await vi.waitFor(() => expect(f.steps).toContain('program 2 runs'))
    const app = await deletedAfterARestart(f)
    await app.theServerIsBack()
    expect(f.steps.at(-1)).toBe('program 2 exits')
    expect(app.left()).toEqual([])
    await app.done()
  } finally {
    goOn.release()
    await f.done()
  }
}, 30_000)
