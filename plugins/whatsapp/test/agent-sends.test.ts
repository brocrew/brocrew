import fs from 'node:fs'
import path from 'node:path'
import { afterEach, expect, it, vi } from 'vitest'
import { packageTestHelpers } from '../../shared/test/package-helpers.mjs'
import type { ConversationMessage } from '../../shared/conversation-messages.js'
import { loadConfig } from '../src/config.js'
import { silentLogger } from '../src/logger.js'
import { createSettingsStore } from '../src/settings.js'
import { watchGroupMessages } from '../src/subscriptions.js'
import { createWhatsAppTools } from '../src/tools/index.js'
import { FakeBridge, ROWING } from './fakes.js'

const { cleanup, temporary } = packageTestHelpers('fictional-agent-sends-')
afterEach(async () => {
  for (const close of cleanup.splice(0).reverse()) await close()
})
const caller = { workspace: 'fictional-workspace', conversation: 'one', label: 'Rowing assistant' }
const other = { ...caller, conversation: 'two', label: 'Other assistant' }

function app() {
  const home = temporary()
  const authPath = path.join(home, 'fixture-auth.json')
  fs.writeFileSync(
    authPath,
    JSON.stringify({ mcpToken: 'm'.repeat(64), adminToken: 'a'.repeat(64) }),
  )
  const config = loadConfig({ BROCREW_WHATSAPP_DATA: home, BROCREW_WHATSAPP_AUTH: authPath })
  const settings = createSettingsStore(home)
  settings.setWritable(ROWING.jid, true)
  settings.setPrefix(false)
  const bridge = new FakeBridge()
  const tools = createWhatsAppTools({ config, settings, bridge })
  const sent: ConversationMessage[] = []
  const start = (store = settings) => {
    const options = {
      home,
      settings: store,
      bridge,
      logger: silentLogger,
      messages: {
        async send(message: ConversationMessage): Promise<{ accepted: true }> {
          sent.push(message)
          return { accepted: true }
        },
        onWorkspaceConnected: () => () => {},
        close() {},
      },
    }
    const watcher = watchGroupMessages(options)
    cleanup.push(() => watcher.close())
    return watcher
  }
  const call = (name: string, args: Record<string, unknown>) =>
    tools
      .find((one) => one.definition.name === name)!
      .execute(args, new AbortController().signal, caller)
  return { home, config, settings, bridge, sent, start, call }
}

// Model the bridge's wire contract: the chosen caller tag travels in the message ID.
// A second device receives that ID, but not the first bridge's local sentByAgent flag.
async function send(sender: ReturnType<typeof app>, receivers = [sender]) {
  await sender.call('send_to_group', { group: ROWING.jid, text: 'Boats are booked' })
  const request = sender.bridge.sends().at(-1)! as { text: string; origin?: string }
  const id = request.origin ? `3EB0BC01${request.origin}${'1'.repeat(18)}` : 'ORDINARY0001'
  for (const receiver of receivers)
    receiver.bridge.receive({
      ...receiver.bridge.messages[0],
      id,
      fromMe: true,
      text: request.text,
      sentByAgent: undefined,
    })
  return id
}

it.each([false, true])(
  'skips only the sending conversation and labels the other subscriber, prefix %s',
  async (prefix) => {
    const one = app()
    one.settings.setPrefix(prefix)
    one.settings.subscribeGroup(ROWING.jid, caller, 3)
    one.settings.subscribeGroup(ROWING.jid, other, 3)
    one.start()
    const id = await send(one)
    await vi.waitFor(() =>
      expect(one.settings.subscriptions().every((s) => s.cursor === 4)).toBe(true),
    )
    expect(one.sent.map((note) => note.conversation)).toEqual(['two'])
    expect(one.sent[0].text).toContain('from an agent')
    expect(one.sent[0].text).toContain(id)
    expect(one.bridge.sends()[0].text).toBe(`${prefix ? '🤖 ' : ''}Boats are booked`)
  },
)

it('recognizes another app after restart, even when its workspace and conversation IDs match', async () => {
  const real = app()
  const preview = app()
  real.settings.subscribeGroup(ROWING.jid, caller, 3)
  preview.settings.subscribeGroup(ROWING.jid, caller, 3)
  real.start()
  const id = await send(real, [real, preview])
  // The second app was closed during the send. Only the message ID survives its history import.
  preview.start(createSettingsStore(preview.home))
  await vi.waitFor(() => expect(preview.sent).toHaveLength(1))
  await vi.waitFor(() => expect(real.settings.subscriptions()[0].cursor).toBe(4))
  expect(real.sent).toEqual([])
  expect(preview.sent[0].text).toContain('from an agent')
  expect(preview.sent[0].text).toContain(id)
  const read = await preview.call('read_messages', { chat: ROWING.jid })
  const rows = JSON.parse((read.content[0] as { text: string }).text).messages
  expect(rows.find((row: { id: string }) => row.id === id).from).toBe('Me (via an agent)')
})

it('keeps the caller identity across unsubscribe and resubscribe during a slow send', async () => {
  const one = app()
  one.settings.subscribeGroup(ROWING.jid, caller, 3)
  let release!: () => void
  one.bridge.sendHeld = new Promise<void>((resolve) => {
    release = resolve
  })
  const pending = send(one)
  await vi.waitFor(() => expect(one.bridge.sends()).toHaveLength(1))
  one.settings.unsubscribeGroup(ROWING.jid, caller)
  one.settings.subscribeGroup(ROWING.jid, caller, 3)
  release()
  await pending
  const watcher = one.start()
  await vi.waitFor(() => expect(one.settings.subscriptions()[0].cursor).toBe(4))
  expect(one.sent).toEqual([])
  await watcher.close()
  one.start(createSettingsStore(one.home))
  one.bridge.receive({ ...one.bridge.messages[0], id: 'PHONE0002', fromMe: true })
  await vi.waitFor(() => expect(one.sent).toHaveLength(1))
  expect(one.sent[0].text).toContain('PHONE0002')
})

it('labels an agent send without caller metadata without suppressing any subscriber', async () => {
  const one = app()
  one.settings.subscribeGroup(ROWING.jid, caller, 3)
  one.start()
  const tool = createWhatsAppTools(one).find((one) => one.definition.name === 'send_to_group')!
  await tool.execute({ group: ROWING.jid, text: 'Boats are booked' }, new AbortController().signal)
  one.bridge.receive({
    ...one.bridge.messages[0],
    id: `3EB0BC01${'0'.repeat(32)}${'1'.repeat(18)}`,
    fromMe: true,
  })
  await vi.waitFor(() => expect(one.sent).toHaveLength(1))
  expect(one.sent[0].text).toContain('from an agent')
})

it("still notifies both subscribers for the person's phone messages", async () => {
  const one = app()
  one.settings.subscribeGroup(ROWING.jid, caller, 3)
  one.settings.subscribeGroup(ROWING.jid, other, 3)
  one.start()
  one.bridge.receive({ ...one.bridge.messages[0], id: 'PHONE0001', fromMe: true })
  await vi.waitFor(() => expect(one.sent).toHaveLength(2))
  expect(one.sent.every((note) => !note.text.includes('from an agent'))).toBe(true)
})
