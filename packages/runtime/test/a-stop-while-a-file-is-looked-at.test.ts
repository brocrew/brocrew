import { beforeEach, expect, it, vi } from 'vitest'
import { has, init, startFake, toolOpts } from './fake-claude-query'
import { startCodexInTurn } from './helpers/fake-codex-transport'

/** Before a question about a file, the app looks whether it is there. A Stop meanwhile ends it. */

const held = vi.hoisted(() => ({ looks: 0, end: (): void => {} }))
vi.mock('node:fs/promises', async (actual) => ({
  ...(await actual<typeof import('node:fs/promises')>()),
  stat: () => {
    held.looks += 1
    return new Promise((resolve) => (held.end = () => resolve({ isFile: () => true })))
  },
}))
beforeEach(() => void (held.looks = 0))
const aLook = () => vi.waitFor(() => expect(held.looks).toBe(1))

it('Claude: no question appears after it, and the call is refused', async () => {
  const { fq, events, canUse, handle, consumer } = await startFake()
  fq.emit(init('sess_1', '/w'))
  await vi.waitFor(has(events, (e) => e.type === 'session'))
  await handle.send('write it')
  const answer = canUse('Write', { file_path: '/w/a', content: 'x' }, toolOpts('tu_1'))
  await aLook()
  const stopped = handle.interrupt()
  held.end()
  expect(await answer).toMatchObject({ behavior: 'deny' })
  expect(events.filter((e) => e.type === 'permission_request')).toEqual([])
  fq.end()
  await stopped
  await handle.close()
  await consumer
})

it('Codex: no question appears after it, and the call is declined', async () => {
  const { transport, events, handle, consumer } = await startCodexInTurn()
  const ids = { threadId: 'th_1', turnId: 'tn_1' }
  transport.notification('item/started', {
    ...ids,
    item: {
      type: 'fileChange',
      id: 'i',
      changes: [{ path: '/w/a', kind: { type: 'add' }, diff: 'x' }],
    },
  })
  transport.serverRequest(7, 'item/fileChange/requestApproval', { ...ids, itemId: 'i' })
  await aLook()
  const stopped = handle.interrupt()
  held.end()
  await vi.waitFor(() =>
    expect(transport.responses).toContainEqual({ id: 7, result: { decision: 'decline' } }),
  )
  expect(events.filter((e) => e.type === 'permission_request')).toEqual([])
  void stopped.catch(() => {})
  await handle.close()
  await consumer
})
