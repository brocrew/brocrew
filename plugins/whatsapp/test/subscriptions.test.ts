import fs from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, expect, it, vi } from 'vitest'
import { createSettingsStore } from '../src/settings.js'
import { watchGroupMessages } from '../src/subscriptions.js'
import { silentLogger } from '../src/logger.js'
import { FakeBridge, ROWING, ALLOTMENT } from './fakes.js'
import type { ConversationMessage } from '../../shared/conversation-messages.js'
import { removeTempHome } from '../../shared/test/remove-temp-home.js'

const cleanup: Array<() => void | Promise<void>> = []
afterEach(async () => {
  vi.restoreAllMocks()
  for (const close of cleanup.splice(0).reverse()) await close()
})
const caller = { workspace: 'fictional-workspace', conversation: 'one', label: 'Rowing assistant' }
function fixture() {
  const home = fs.mkdtempSync(path.join(tmpdir(), 'fictional-subscriptions-'))
  cleanup.push(() => removeTempHome(home))
  const settings = createSettingsStore(home)
  settings.setWritable(ROWING.jid, true)
  const bridge = new FakeBridge()
  const sent: ConversationMessage[] = []
  const listeners = new Set<(workspace: string) => void>()
  const messages = {
    send: vi.fn(async (message: ConversationMessage): Promise<{ accepted: true }> => {
      sent.push(message)
      return { accepted: true }
    }),
    onWorkspaceConnected(fn: (workspace: string) => void) {
      listeners.add(fn)
      return () => {
        listeners.delete(fn)
      }
    },
    close() {},
  }
  const start = (store = settings) => {
    const manager = watchGroupMessages({
      home,
      bridge,
      settings: store,
      logger: silentLogger,
      messages,
    })
    cleanup.push(() => manager.close())
    return manager
  }
  const receive = (id = 'NEW00001', time = 1) => bridge.receive({ ...bridge.messages[0], id, time })
  return { home, settings, bridge, sent, messages, listeners, start, receive }
}

it('keeps subscriptions across restart and applies group-off even with global reading on', () => {
  const { home, settings } = fixture()
  settings.setRead(true)
  const subscription = settings.subscribeGroup(ROWING.jid, caller, 2)
  settings.subscribeGroup(ALLOTMENT.jid, caller, 0)
  settings.advanceSubscription(subscription.id, 7)
  const restored = createSettingsStore(home)
  expect(restored.subscriptions().find((one) => one.group === ROWING.jid)?.cursor).toBe(7)
  restored.setWritable(ROWING.jid, false)
  expect(restored.subscriptions().map((one) => one.group)).toEqual([ALLOTMENT.jid])
  restored.setRead(false)
  expect(restored.subscriptions()).toEqual([])
})

it('retains selected-group subscriptions when global reading is turned off and clears them on logout', () => {
  const { settings } = fixture()
  settings.setRead(true)
  settings.subscribeGroup(ROWING.jid, caller, 2)
  settings.subscribeGroup(ALLOTMENT.jid, caller, 0)
  settings.setRead(false)
  expect(settings.subscriptions().map((one) => one.group)).toEqual([ROWING.jid])
  settings.forgetGroups()
  expect(settings.subscriptions()).toEqual([])
})

it('delivers new insertion events to each watcher without polling or replaying the baseline', async () => {
  const { settings, bridge, sent, start, receive } = fixture()
  settings.subscribeGroup(ROWING.jid, caller, 2)
  settings.subscribeGroup(
    ROWING.jid,
    { ...caller, workspace: 'other-workspace', conversation: 'two' },
    2,
  )
  start()
  await vi.waitFor(() => expect(bridge.requests).toHaveLength(2))
  expect(sent).toEqual([])
  receive() // Older message timestamp: arrival/insertion, not timestamp, controls progress.
  await vi.waitFor(() => expect(sent).toHaveLength(2))
  expect(sent.map((one) => one.workspace)).toEqual(['fictional-workspace', 'other-workspace'])
  expect(
    sent.every((one) => one.text.includes('NEW00001') && !one.text.includes('Training moves')),
  ).toBe(true)
  const reads = bridge.requests.length
  await new Promise<void>((resolve) => setImmediate(resolve))
  expect(bridge.requests).toHaveLength(reads)
  expect(settings.subscriptions().every((one) => one.cursor === 4)).toBe(true)
})

it('resumes after closure for messages stored while closed and does not resend accepted events', async () => {
  const { home, settings, sent, start, receive } = fixture()
  settings.subscribeGroup(ROWING.jid, caller, 2)
  await start().close()
  receive('CLOSED001')
  const restored = createSettingsStore(home)
  const manager = start(restored)
  await vi.waitFor(() => expect(sent).toHaveLength(1))
  await manager.close()
  start(createSettingsStore(home))
  await new Promise<void>((resolve) => setImmediate(resolve))
  expect(sent).toHaveLength(1)
})

it('leaves the cursor before an unacknowledged note and retries the same event after reconnect', async () => {
  const { settings, messages, listeners, sent, start, receive } = fixture()
  const subscription = settings.subscribeGroup(ROWING.jid, caller, 2)
  const warning = vi.spyOn(silentLogger, 'warn')
  messages.send.mockRejectedValueOnce(new Error('reply lost'))
  start()
  receive()
  await vi.waitFor(() => expect(messages.send).toHaveBeenCalledTimes(1))
  expect(settings.subscriptions()[0].cursor).toBe(2)
  expect(warning).toHaveBeenCalledWith('group notification pending', { error: 'reply lost' })
  for (const listener of listeners) listener(caller.workspace)
  await vi.waitFor(() => expect(sent).toHaveLength(1))
  expect(messages.send.mock.calls[0][0].id).toBe(sent[0].id)
  expect(sent[0].id).toBe(`${subscription.id}:4`)
  expect(settings.subscriptions()[0].cursor).toBe(4)
})

it('does not send or resurrect a subscription removed while reading events', async () => {
  const { settings, bridge, sent, start, receive } = fixture()
  settings.subscribeGroup(ROWING.jid, caller, 2)
  receive()
  const call = bridge.call.bind(bridge)
  let release!: () => void
  const held = new Promise<void>((resolve) => {
    release = resolve
  })
  vi.spyOn(bridge, 'call').mockImplementation(async (route, body) => {
    await held
    return call(route, body)
  })
  start()
  settings.unsubscribeGroup(ROWING.jid, caller)
  release()
  await vi.waitFor(() => expect(bridge.requests).toHaveLength(1))
  expect(sent).toEqual([])
  expect(settings.subscriptions()).toEqual([])
})

it('replays the same event after acceptance if saving progress failed, without resetting its baseline', async () => {
  const { home, settings, sent, start, receive } = fixture()
  const original = settings.subscribeGroup(ROWING.jid, caller, 2)
  expect(settings.subscribeGroup(ROWING.jid, caller, 99)).toEqual(original)
  vi.spyOn(settings, 'advanceSubscription').mockImplementationOnce(() => {
    throw new Error('fictional disk full')
  })
  const manager = start()
  receive()
  await vi.waitFor(() => expect(sent).toHaveLength(1))
  expect(createSettingsStore(home).subscriptions()[0].cursor).toBe(2)
  await manager.close()
  start(createSettingsStore(home))
  await vi.waitFor(() => expect(sent).toHaveLength(2))
  expect(sent[0].id).toBe(sent[1].id) // The generic host's durable-ID replay fixture proves one mailbox admission.
})
