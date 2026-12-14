import { join } from 'node:path'
import { openDatabase } from '../src/main/db/connection'
import { createSessionStore } from '../src/main/db/session-store'
import { expect, it, vi } from 'vitest'
import { FakeRuntime, type FakeSessionHandle } from '@brobot2/runtime/testing'
import { hostsOverAScratchDatabase } from './lib/hosts-over-a-scratch-database'
import { RecordingSink } from './lib/host-fixture'
import { agentCallerId } from '../src/main/runtime/conversation-caller'

const scratch = hostsOverAScratchDatabase('plugin-conversation-', { synthetic: true })
const window = new RecordingSink('webContents:1')

async function busyConversation() {
  const host = scratch.host()
  const { sessionId } = await host.createSession(
    { provider: 'claude', approvalMode: 'ask' },
    window,
  )
  await host.send(sessionId, 'First turn', window)
  await vi.waitFor(() =>
    expect(
      scratch.store.events(sessionId).some((one) => one.event.type === 'permission_request'),
    ).toBe(true),
  )
  return { host, sessionId }
}

it.each(['idle', 'stopped', 'busy'] as const)(
  'a plugin message follows ordinary delivery to a conversation that is %s',
  async (state) => {
    const runtime = new FakeRuntime('claude')
    const start = runtime.start.bind(runtime)
    let handle!: FakeSessionHandle
    vi.spyOn(runtime, 'start').mockImplementation(async (options) => {
      handle = await start(options)
      return handle
    })
    const host = scratch.host({ createRuntime: () => runtime })
    const { sessionId } = await host.createSession(
      { provider: 'claude', approvalMode: 'auto' },
      window,
    )
    if (state === 'stopped') await host.close(sessionId, window)
    if (state === 'busy') {
      handle.holdNextTurn()
      await host.send(sessionId, 'Already working', window)
    }
    const receive = host.messageFromPlugin
    await expect(
      receive('fictional-plugin', {
        workspace: 'fictional-workspace',
        conversation: sessionId,
        label: 'Fictional conversation',
        id: 'fictional-message',
        text: 'A new event arrived.',
      }),
    ).resolves.toEqual({ accepted: true })
    const events = () => scratch.store.events(sessionId).map((one) => one.event)
    if (state === 'busy') {
      expect(scratch.store.messagesWaitingIn(sessionId)).toEqual([
        expect.objectContaining({
          text: 'From the fictional-plugin plugin:\n\nA new event arrived.',
        }),
      ])
      const sender = await host.createSession({ provider: 'claude', approvalMode: 'auto' }, window)
      await host.queueMessage(
        sessionId,
        'An ordinary conversation note',
        { ownerId: agentCallerId(sender.sessionId) },
        [],
        'work',
        { messageAct: 'ordinary-control' },
        'note',
      )
      host.noteUserCommand(sessionId, 'interrupted', window)
      await host.interrupt(sessionId, window)
      await vi.waitFor(() => {
        const turns = events().filter((one) => one.type === 'user_turn')
        expect(turns.some((one) => one.text.includes('A new event arrived.'))).toBe(true)
        expect(turns.some((one) => one.text.includes('An ordinary conversation note'))).toBe(true)
      })
      expect(scratch.store.messagesWaitingIn(sessionId)).toEqual([])
    } else {
      await vi.waitFor(() =>
        expect(events()).toContainEqual(
          expect.objectContaining({
            type: 'user_turn',
            text: 'From the fictional-plugin plugin:\n\nA new event arrived.',
            appNotice: 'a-plugin-message',
          }),
        ),
      )
    }
  },
)

it('delivers a held plugin message when the busy recipient finishes its ordinary turn', async () => {
  const { host, sessionId } = await busyConversation()
  await host.messageFromPlugin('fictional-plugin', {
    workspace: 'fictional-workspace',
    conversation: sessionId,
    label: 'Fictional',
    id: 'event',
    text: 'Next note',
  })
  expect(scratch.store.messagesWaitingIn(sessionId)).toHaveLength(1)
  await host.respondPermission(sessionId, 'turn_1_perm', { outcome: 'allow' }, window)
  await vi.waitFor(() =>
    expect(scratch.store.events(sessionId).map((one) => one.event)).toContainEqual(
      expect.objectContaining({
        type: 'user_turn',
        text: 'From the fictional-plugin plugin:\n\nNext note',
      }),
    ),
  )
})

it('does not acknowledge a message when no conversation can receive it', async () => {
  const receive = scratch.host().messageFromPlugin
  await expect(
    receive('fictional-plugin', {
      workspace: 'fictional-workspace',
      conversation: 'gone',
      label: 'Gone',
      id: 'event',
      text: 'Hello',
    }),
  ).rejects.toThrow('unknown session')
})

it('accepts concurrent retries as one queued message and keeps the same evidence after delivery', async () => {
  const { host, sessionId } = await busyConversation()
  const message = {
    workspace: 'fictional-workspace',
    conversation: sessionId,
    label: 'Fictional',
    id: 'stable-event',
    text: 'One new event',
  }
  await Promise.all(
    Array.from({ length: 8 }, () => host.messageFromPlugin('fictional-plugin', message)),
  )
  expect(scratch.store.messagesWaitingIn(sessionId)).toHaveLength(1)
  await host.respondPermission(sessionId, 'turn_1_perm', { outcome: 'allow' }, window)
  await vi.waitFor(() => expect(scratch.store.messagesWaitingIn(sessionId)).toEqual([]))
  await Promise.all(
    Array.from({ length: 8 }, () => host.messageFromPlugin('fictional-plugin', message)),
  )
  const queued = scratch.store
    .events(sessionId)
    .filter(
      (one) => one.event.type === 'message_queued' && one.event.text.includes('One new event'),
    )
  expect(queued).toHaveLength(1)
  await host.messageFromPlugin('fictional-plugin', { ...message, id: 'different-event' })
  expect(scratch.store.messagesWaitingIn(sessionId)).toHaveLength(1)
})

it('uses the conversation record to recognize a delivered retry after a cold app restart', async () => {
  const runtime = new FakeRuntime('claude')
  const host = scratch.host({ createRuntime: () => runtime })
  const { sessionId } = await host.createSession(
    { provider: 'claude', approvalMode: 'auto' },
    window,
  )
  const message = {
    workspace: 'fictional-workspace',
    conversation: sessionId,
    label: 'Fictional',
    id: 'stable-event',
    text: 'One new event',
  }
  await host.messageFromPlugin('fictional-plugin', message)
  await vi.waitFor(() =>
    expect(
      scratch.store
        .events(sessionId)
        .some((one) => one.event.type === 'user_turn' && one.event.text.includes('One new event')),
    ).toBe(true),
  )
  await host.closeAll()
  const reopened = scratch.host({ createRuntime: () => runtime })
  await expect(reopened.messageFromPlugin('fictional-plugin', message)).resolves.toEqual({
    accepted: true,
  })
  expect(
    scratch.store
      .events(sessionId)
      .filter(
        (one) => one.event.type === 'message_queued' && one.event.text.includes('One new event'),
      ),
  ).toHaveLength(1)
})

it.each(['idle', 'stopped'] as const)(
  'does not acknowledge a failed mailbox write for an %s recipient',
  async (state) => {
    const host = scratch.host()
    const { sessionId } = await host.createSession(
      { provider: 'claude', approvalMode: 'auto' },
      window,
    )
    if (state === 'stopped') await host.close(sessionId, window)
    const append = scratch.store.append.bind(scratch.store)
    vi.spyOn(scratch.store, 'append').mockImplementation((...args) => {
      if (args[2].type === 'message_queued' && args[2].appNotice === 'a-plugin-message')
        throw new Error('fictional disk write failure')
      return append(...args)
    })
    await expect(
      host.messageFromPlugin('fictional-plugin', {
        workspace: 'fictional-workspace',
        conversation: sessionId,
        label: 'Fictional',
        id: 'event',
        text: 'Never accepted',
      }),
    ).rejects.toThrow()
    expect(
      scratch.store
        .events(sessionId)
        .some((one) => one.event.type === 'user_turn' && one.event.text.includes('Never accepted')),
    ).toBe(false)
  },
)

it('retains ordinary startup abandonment for accepted mail that had not reached the provider', async () => {
  const { host, sessionId } = await busyConversation()
  const message = {
    workspace: 'fictional-workspace',
    conversation: sessionId,
    label: 'Fictional',
    id: 'before-crash',
    text: 'Waiting when the process ended',
  }
  await host.messageFromPlugin('fictional-plugin', message)
  const waiting = scratch.store.messagesWaitingIn(sessionId)[0]
  if (!waiting) throw new Error('Expected the accepted note in the mailbox.')
  const file = join(scratch.dir, 'at-crash.sqlite')
  await scratch.db.backup(file) // Capture before any graceful-close mailbox handling.
  const db = scratch.alsoClose(openDatabase(file, { fileMustExist: true }))
  const recovered = createSessionStore(db)
  const reopened = scratch.host({ store: recovered, deferStartupUntilFirstList: false })
  await reopened.listConversations()
  await vi.waitFor(() =>
    expect(recovered.whatBecameOfAMessage(sessionId, waiting.messageId)).toBe('ended'),
  )
  expect(
    recovered
      .events(sessionId)
      .some(
        ({ event }) =>
          event.type === 'message_unqueued' &&
          event.messageId === waiting.messageId &&
          event.reason === 'abandoned',
      ),
  ).toBe(true)
  await expect(reopened.messageFromPlugin('fictional-plugin', message)).resolves.toEqual({
    accepted: true,
  })
  expect(
    recovered
      .events(sessionId)
      .filter(({ event }) => event.type === 'message_queued' && event.text.includes(message.text)),
  ).toHaveLength(1)
})
