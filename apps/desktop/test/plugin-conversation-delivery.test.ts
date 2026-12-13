import { expect, it, vi } from 'vitest'
import { FakeRuntime, type FakeSessionHandle } from '@brobot2/runtime/testing'
import { hostsOverAScratchDatabase } from './lib/hosts-over-a-scratch-database'
import { RecordingSink } from './lib/host-fixture'
import { pluginConversationDelivery } from '../src/main/runtime/plugin-messages'
import { agentCallerId } from '../src/main/runtime/conversation-caller'

const scratch = hostsOverAScratchDatabase('plugin-conversation-', { synthetic: true })
const window = new RecordingSink('webContents:1')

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
    const { sessionId } = await host.createSession({ provider: 'claude', approvalMode: 'auto' }, window)
    if (state === 'stopped') await host.close(sessionId, window)
    if (state === 'busy') {
      handle.holdNextTurn()
      await host.send(sessionId, 'Already working', window)
    }
    const receive = pluginConversationDelivery(host)
    await expect(receive('fictional-plugin', {
      workspace: 'fictional-workspace', conversation: sessionId, label: 'Fictional conversation',
      id: 'fictional-message', text: 'A new event arrived.',
    })).resolves.toEqual({ accepted: true })
    const events = () => scratch.store.events(sessionId).map((one) => one.event)
    if (state === 'busy') {
      expect(scratch.store.messagesWaitingIn(sessionId)).toEqual([
        expect.objectContaining({ text: 'From the fictional-plugin plugin:\n\nA new event arrived.' }),
      ])
      const sender = await host.createSession({ provider: 'claude', approvalMode: 'auto' }, window)
      await host.queueMessage(sessionId, 'An ordinary conversation note',
        { ownerId: agentCallerId(sender.sessionId) }, [], 'work', { messageAct: 'ordinary-control' }, 'note')
      host.noteUserCommand(sessionId, 'interrupted', window)
      await host.interrupt(sessionId, window)
      expect(scratch.store.messagesWaitingIn(sessionId).map((one) => one.text)).toEqual([
        'From the fictional-plugin plugin:\n\nA new event arrived.', 'An ordinary conversation note',
      ])
      expect(events().some((one) => one.type === 'user_turn' && one.text.includes('A new event'))).toBe(false)
    } else {
      await vi.waitFor(() => expect(events()).toContainEqual(expect.objectContaining({
        type: 'user_turn', text: 'From the fictional-plugin plugin:\n\nA new event arrived.',
        appNotice: 'a-plugin-message',
      })))
    }
  },
)

it('delivers a held plugin message when the busy recipient finishes its ordinary turn', async () => {
  const host = scratch.host()
  const { sessionId } = await host.createSession({ provider: 'claude', approvalMode: 'ask' }, window)
  await host.send(sessionId, 'First turn', window)
  await vi.waitFor(() => expect(scratch.store.events(sessionId).some((one) => one.event.type === 'permission_request')).toBe(true))
  await pluginConversationDelivery(host)('fictional-plugin', {
    workspace: 'fictional-workspace', conversation: sessionId, label: 'Fictional', id: 'event', text: 'Next note',
  })
  expect(scratch.store.messagesWaitingIn(sessionId)).toHaveLength(1)
  await host.respondPermission(sessionId, 'turn_1_perm', { outcome: 'allow' }, window)
  await vi.waitFor(() => expect(scratch.store.events(sessionId).map((one) => one.event)).toContainEqual(
    expect.objectContaining({ type: 'user_turn', text: 'From the fictional-plugin plugin:\n\nNext note' }),
  ))
})

it('does not acknowledge a message when no conversation can receive it', async () => {
  const receive = pluginConversationDelivery(scratch.host())
  await expect(receive('fictional-plugin', {
    workspace: 'fictional-workspace', conversation: 'gone', label: 'Gone', id: 'event', text: 'Hello',
  })).rejects.toThrow('no longer exists')
})
