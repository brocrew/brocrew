/**
 * Codex answers a requested workspace-write with read-only on Windows while its sandbox is not set
 * up. It then asks before every command and file change, so an Ask conversation starts on it there.
 * Nowhere else, and in no other mode, is a read-only answer taken.
 */
import { afterEach, describe, expect, it } from 'vitest'
import type { RuntimeEvent } from '../src/index'
import { CodexRuntime } from '../src/codex'
import {
  adopt,
  collect,
  endTurn,
  FakeTransport,
  okThread,
  turnParams,
} from './helpers/fake-codex-transport'

const READ_ONLY = { type: 'readOnly', networkAccess: false }

const realPlatform = Object.getOwnPropertyDescriptor(process, 'platform')!
afterEach(() => Object.defineProperty(process, 'platform', realPlatform))

function runtimeOn(transport: FakeTransport, platform: NodeJS.Platform) {
  Object.defineProperty(process, 'platform', { value: platform, configurable: true })
  return new CodexRuntime(adopt(transport))
}

async function start(
  platform: NodeJS.Platform,
  answer: Record<string, unknown>,
  approvalMode: 'ask' | 'auto' = 'ask',
) {
  const transport = new FakeTransport()
  transport.onRequest('thread/start', () => ({ ...okThread('th_1'), ...answer }))
  const handle = await runtimeOn(transport, platform).start({
    cwd: '/tmp/x',
    providerHome: '/tmp/x/home',
    approvalMode,
  })
  return { transport, handle }
}

function settingsNow(transport: FakeTransport, sandboxPolicy: Record<string, unknown>): void {
  transport.notification('thread/settings/updated', {
    threadId: 'th_1',
    threadSettings: { approvalPolicy: 'on-request', approvalsReviewer: 'user', sandboxPolicy },
  })
}

describe('a Codex Ask conversation on Windows with no sandbox set up', () => {
  it('starts on the read-only answer, and its turns still ask a person', async () => {
    const { transport, handle } = await start('win32', { sandbox: READ_ONLY })
    await handle.send('go')
    expect(turnParams(transport)[0]).toMatchObject({
      approvalPolicy: 'on-request',
      approvalsReviewer: 'user',
    })
    expect((turnParams(transport)[0]!['sandboxPolicy'] as { type: string }).type).not.toBe(
      'dangerFullAccess',
    )
    await handle.close()
  })

  it('resumes on the read-only answer', async () => {
    const transport = new FakeTransport()
    transport.onRequest('thread/resume', () => ({ ...okThread('th_1'), sandbox: READ_ONLY }))
    const handle = await runtimeOn(transport, 'win32').resume(
      { provider: 'codex', sessionId: 'th_1', cwd: '/tmp/x', rotation: 0 },
      { providerHome: '/tmp/x/home', approvalMode: 'ask' },
    )
    expect(handle.ref?.sessionId).toBe('th_1')
    await handle.close()
  })

  it('goes on when Codex reports read-only during the conversation', async () => {
    const { transport, handle } = await start('win32', { sandbox: READ_ONLY })
    const events: RuntimeEvent[] = []
    const consumer = collect(handle, events)
    await handle.send('go')
    settingsNow(transport, READ_ONLY)
    await endTurn(transport, handle)
    expect(events.filter((e) => e.type === 'error')).toEqual([])
    await handle.close()
    await consumer
  })

  it('switched to Auto and back, asks a person again', async () => {
    const { transport, handle } = await start('win32', { sandbox: READ_ONLY })
    await handle.setApprovalMode('auto')
    await handle.send('one')
    await endTurn(transport, handle)
    await handle.setApprovalMode('ask')
    await handle.send('two')
    expect(turnParams(transport).map((t) => t['approvalPolicy'])).toEqual(['never', 'on-request'])
    expect((turnParams(transport)[1]!['sandboxPolicy'] as { type: string }).type).not.toBe(
      'dangerFullAccess',
    )
    await handle.close()
  })

  it('opened in Auto and switched to Ask, goes on when Codex reports read-only', async () => {
    const { transport, handle } = await start(
      'win32',
      { approvalPolicy: 'never', sandbox: { type: 'dangerFullAccess' } },
      'auto',
    )
    const events: RuntimeEvent[] = []
    const consumer = collect(handle, events)
    await handle.setApprovalMode('ask')
    await handle.send('one')
    settingsNow(transport, READ_ONLY)
    await endTurn(transport, handle)
    expect(events.filter((e) => e.type === 'error')).toEqual([])
    await handle.close()
    await consumer
  })
})

describe('where a read-only answer is still refused', () => {
  it.each(['darwin', 'linux'] as const)('in Ask on %s', async (platform) => {
    await expect(start(platform, { sandbox: READ_ONLY })).rejects.toThrow(/sandbox="readOnly"/)
  })

  it('in Auto on Windows', async () => {
    await expect(
      start('win32', { approvalPolicy: 'never', sandbox: READ_ONLY }, 'auto'),
    ).rejects.toThrow(/sandbox="readOnly"/)
  })

  it.each([
    ['a policy that does not ask', { approvalPolicy: 'never' }],
    ['a reviewer that is not the person', { approvalsReviewer: 'auto_review' }],
  ])('on Windows with %s', async (_name, wrong) => {
    await expect(start('win32', { sandbox: READ_ONLY, ...wrong })).rejects.toThrow(
      /did not honor the prompting approval profile/,
    )
  })
})
