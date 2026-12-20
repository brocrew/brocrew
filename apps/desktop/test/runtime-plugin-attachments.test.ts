import { neutralHostDeps } from './lib/host-fixture'
import type { RuntimeEventMessage } from '../src/shared/runtime-ipc'
import { mkdirSync, mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, expect, it, vi } from 'vitest'
import { TurnInProgress, type SessionHandle } from '@brobot2/runtime'
import { FakeRuntime } from '@brobot2/runtime/testing'
import { createSessionStore } from '../src/main/db/session-store'
import { NULL_SESSION_STORE } from './lib/null-session-store'
import { openDatabase } from '../src/main/db/connection'
import { applyMigrations } from '../src/main/db/migrate'
import { RuntimeHost, type RuntimeEventSink } from './helpers/test-host'
import { sinkOwnerId } from '../src/main/runtime/window-caller'

const cleanups: (() => Promise<void>)[] = []
afterEach(async () => {
  for (const close of cleanups.splice(0)) await close()
})

const refreshOutcomes = [
  'settled',
  'Stop',
  'cancel',
  'interrupt-and-send',
  'close',
  'command',
  'receipt lost',
  'busy',
  'busy then receipt lost',
  'busy then turn write refused',
  'busy then mixed turn write refused',
  'turn write refused',
] as const

it.each(refreshOutcomes)(
  'a pending refresh shows the held message before it is %s',
  async (cause) => {
    const root = realpathSync(mkdtempSync(join(tmpdir(), 'fictional-refused-refresh-')))
    const db = openDatabase(join(root, 'fictional.sqlite'))
    applyMigrations(db, join(dirname(fileURLToPath(import.meta.url)), '../src/main/db/migrations'))
    const store = createSessionStore(db)
    const raw = new FakeRuntime('claude')
    const original = raw.start.bind(raw)
    const sent = vi.fn<SessionHandle['send']>(async () => {})
    const beforeReceipt = join(root, 'before-send-receipt.sqlite')
    const loseReceipt: SessionHandle['send'] = async () => {
      await db.backup(beforeReceipt)
    }
    if (cause === 'receipt lost') sent.mockImplementationOnce(loseReceipt)
    let oldHandle!: Awaited<ReturnType<FakeRuntime['start']>>
    let startCompetingTurn!: () => Promise<void>
    let finish!: () => void
    let releaseExit!: () => void
    const exit = new Promise<void>((resolve) => {
      releaseExit = resolve
    })
    let began!: () => void
    const refreshing = new Promise<void>((resolve) => {
      began = resolve
    })
    vi.spyOn(raw, 'start').mockImplementation(async (options) => {
      const handle = await original(options)
      const send = handle.send.bind(handle)
      startCompetingTurn = async () => {
        handle.holdNextTurn()
        await send('fictional competing turn')
      }
      vi.spyOn(handle, 'send').mockImplementation(sent)
      oldHandle = handle
      vi.spyOn(handle, 'close')
      Object.defineProperty(handle, 'awaitProcessExit', { value: () => exit })
      Object.defineProperty(handle, 'providerCommands', {
        value: async () => ({ prefix: '/', commands: [{ name: 'fictional' }] }),
      })
      Object.defineProperty(handle, 'refreshManagedPlugins', {
        value: () => {
          began()
          return new Promise<void>((resolve) => {
            finish = resolve
          })
        },
      })
      return handle
    })
    const originalResume = raw.resume.bind(raw)
    const resent = vi.fn<SessionHandle['send']>(async () => {})
    const resumed = vi.spyOn(raw, 'resume').mockImplementation(async (ref, options) => {
      const handle = await originalResume(ref, options)
      vi.spyOn(handle, 'send').mockImplementation(resent)
      Object.defineProperty(handle, 'awaitProcessExit', { value: () => Promise.resolve() })
      return handle
    })
    let servers: { name: string; url: string; capability: string }[] = []
    const host = new RuntimeHost({
      store,
      ...neutralHostDeps(() => root),
      createRuntime: () => raw,
      pluginAttachments: {
        agent: () => ({
          read: async () => ({ revision: String(servers.length), servers }),
          close: async () => {},
        }),
      },
      prepareProviderHome: () => {
        const home = join(root, 'home')
        mkdirSync(home, { recursive: true })
        return home
      },
      providerHomePath: () => join(root, 'home'),
      resolveCwd: () => root,
      newSessionId: () => 'sess_fictional_refresh',
      closeDrainTimeoutMs: 3000,
      readProviderConfig: () => ({
        home: join(root, 'home'),
        homeEnv: 'CLAUDE_CONFIG_DIR',
        model: 'fictional-model',
        authNote: null,
        files: [],
      }),
    })
    cleanups.push(async () => {
      finish?.()
      releaseExit()
      await host.closeAll()
      db.close()
      rmSync(root, { recursive: true, force: true })
    })
    const events: RuntimeEventMessage[] = []
    const sink: RuntimeEventSink = {
      ownerId: sinkOwnerId({ id: 1 }),
      aPersonIsBehindIt: true,
      alive: true,
      send: (event) => {
        events.push(event)
      },
      sendLiveness: () => {},
    }
    const { sessionId } = await host.createSession({ provider: 'claude' }, sink)
    servers = [
      { name: 'plugin-fern', url: 'http://127.0.0.1:8123/mcp', capability: 'a'.repeat(64) },
    ]
    const text =
      cause === 'command' ? '/fictional keep as typed' : 'the person’s fictional original words'
    const sending = host.send(sessionId, text, sink)
    const result = sending.then(
      () => 'sent',
      (error: Error) => error.message,
    )
    let stopping: Promise<unknown> = Promise.resolve()
    const delivered = cause === 'settled' || cause === 'receipt lost' || cause === 'command'
    try {
      await refreshing
      const held = events.find(
        ({ event }) => event.type === 'message_queued' && event.text === text,
      )?.event
      expect(held).toMatchObject({ humanInitiated: true })
      const messageId = held?.type === 'message_queued' ? held.messageId : undefined
      expect(messageId).toEqual(expect.any(String))
      expect(sent).not.toHaveBeenCalled()
      await expect(result).resolves.toBe('sent')
      const mixed = cause === 'busy then mixed turn write refused'
      const retried =
        cause === 'busy then receipt lost' || cause === 'busy then turn write refused' || mixed
      const other = 'fictional ordinarily queued words'
      if (cause === 'busy' || retried) {
        sent.mockImplementationOnce(async () => {
          await startCompetingTurn()
          throw new TurnInProgress()
        })
        finish()
        await vi.waitFor(() =>
          expect(store.messagesWaitingIn(sessionId)).toMatchObject([{ messageId, text }]),
        )
        expect(sent).toHaveBeenCalledOnce()
        expect(events.some(({ event }) => event.type === 'message_unqueued')).toBe(false)
        if (cause === 'busy') {
          await db.backup(beforeReceipt)
          checkRestart('abandoned')
          return
        }
        if (cause === 'busy then receipt lost') {
          sent.mockImplementationOnce(loseReceipt)
          await oldHandle.interrupt()
          await vi.waitFor(() =>
            expect(store.newestOfType?.(sessionId, 'message_unqueued')?.event).toMatchObject({
              messageId,
              reason: 'sent',
            }),
          )
          expect(sent).toHaveBeenCalledTimes(2)
          expect(sent.mock.calls[1]?.[0]).toContain(text)
          checkRestart('handover')
          return
        }
        if (mixed) await host.queueMessage(sessionId, other, sink)
      }
      if (cause === 'turn write refused' || cause === 'busy then turn write refused' || mixed) {
        const refused = vi.fn()
        db.function('fictional_turn_write_refused', () => {
          refused()
          return null
        })
        db.exec(`CREATE TRIGGER refuse_fictional_turn BEFORE INSERT ON events
          WHEN NEW.type = 'user_turn' BEGIN
            SELECT fictional_turn_write_refused();
            SELECT RAISE(ABORT, 'fictional turn write refused');
          END`)
        if (retried) await oldHandle.interrupt()
        else finish()
        await vi.waitFor(() => expect(refused).toHaveBeenCalledOnce())
        expect(sent).toHaveBeenCalledTimes(retried ? 2 : 1)
        expect(sent.mock.calls[retried ? 1 : 0]?.[0]).toContain(text)
        if (mixed) expect(sent.mock.calls[1]?.[0]).toContain(other)
        expect(store.messagesWaitingIn(sessionId)).toEqual([])
        expect(store.settleStrandedMessages(Date.now(), new Set())).toBe(mixed ? 2 : 1)
        const endings = db
          .prepare("SELECT payload FROM events WHERE session_id = ? AND type = 'message_unqueued'")
          .all(sessionId) as { payload: string }[]
        expect(endings.map(({ payload }) => JSON.parse(payload))).toEqual(
          expect.arrayContaining([
            expect.objectContaining({ messageId, reason: 'handover', text }),
            ...(mixed ? [expect.objectContaining({ reason: 'handover', text: other })] : []),
          ]),
        )
        return
      }
      if (cause === 'Stop') stopping = host.interrupt(sessionId, sink)
      else if (cause === 'cancel' && messageId !== undefined)
        stopping = host.cancelQueuedMessage(sessionId, messageId, sink)
      else if (cause === 'close') {
        releaseExit()
        stopping = host.close(sessionId, sink)
      } else if (cause === 'interrupt-and-send')
        stopping = host.sendInterrupting(
          sessionId,
          'the person’s fictional replacement words',
          sink,
        )
      void stopping.catch(() => {})
      if (delivered) finish()
      const endings = () =>
        events.filter(
          ({ event }) => event.type === 'message_unqueued' && event.messageId === messageId,
        )
      await vi.waitFor(() => expect(endings()).toHaveLength(1))
      if (!delivered) finish()
      await stopping
      // The plugin refresh never retires the usable handle or starts a second one.
      expect(oldHandle.close).toHaveBeenCalledTimes(cause === 'close' ? 1 : 0)
      expect(resumed).not.toHaveBeenCalled()
      expect(resent).not.toHaveBeenCalled()
      if (delivered) {
        expect(sent).toHaveBeenCalledOnce()
        if (cause === 'command') expect(sent.mock.calls[0]?.[0]).toBe(text)
        else expect(sent.mock.calls[0]?.[0]).toContain(text)
      } else if (cause === 'interrupt-and-send') {
        await vi.waitFor(() => expect(sent).toHaveBeenCalledOnce())
        expect(sent.mock.calls[0]?.[0]).toContain('the person’s fictional replacement words')
      } else {
        expect(sent).not.toHaveBeenCalled()
      }
      await new Promise((resolve) => setTimeout(resolve, 0))
      expect(endings()).toHaveLength(1)
      expect(endings()[0]?.event).toMatchObject({
        type: 'message_unqueued',
        reason: delivered ? 'sent' : 'cancelled',
      })
      expect(
        events.filter(({ event }) => event.type === 'user_turn' && event.text === text),
      ).toHaveLength(delivered ? 1 : 0)
      if (cause === 'receipt lost') checkRestart('handover')

      function checkRestart(reason: 'abandoned' | 'handover') {
        const reopened = openDatabase(beforeReceipt, { fileMustExist: true })
        try {
          const recovered = createSessionStore(reopened)
          expect(recovered.messagesWaitingIn(sessionId)).toEqual(
            reason === 'abandoned' ? [expect.objectContaining({ messageId, text })] : [],
          )
          expect(recovered.settleStrandedMessages(Date.now(), new Set())).toBe(1)
          expect(recovered.newestOfType?.(sessionId, 'message_unqueued')?.event).toMatchObject({
            messageId,
            reason,
            text,
          })
        } finally {
          reopened.close()
        }
      }
    } finally {
      finish?.()
      releaseExit()
      await stopping.catch(() => {})
      await result
    }
  },
)
for (const provider of ['claude', 'codex'] as const)
  it(`${provider} RuntimeHost offers attachments to every fresh agent and reads again before its turn`, async () => {
    const root = realpathSync(mkdtempSync(join(tmpdir(), 'fictional-attachment-host-')))
    const raw = new FakeRuntime(provider)
    let releaseRetired!: () => void
    const retiredExit = new Promise<void>((resolve) => {
      releaseRetired = resolve
    })
    let allocated = 0
    const withExit = <T extends SessionHandle>(handle: T): T => {
      const fact = allocated++ === 0 ? retiredExit : Promise.resolve()
      if (provider === 'codex')
        Object.defineProperty(handle, 'awaitProcessExit', { value: () => fact })
      return handle
    }
    const originalStart = raw.start.bind(raw),
      originalResume = raw.resume.bind(raw)
    const start = vi
      .spyOn(raw, 'start')
      .mockImplementation(async (opts) => withExit(await originalStart(opts)))
    vi.spyOn(raw, 'resume').mockImplementation(async (ref, opts) =>
      withExit(await originalResume(ref, opts)),
    )
    const read = vi.fn(async () => ({
      revision: 'one',
      servers: [
        { name: 'plugin-fern', url: 'http://127.0.0.1:8123/mcp', capability: 'a'.repeat(64) },
      ],
    }))
    const close = vi.fn(async () => {})
    const agent = vi.fn(() => ({ read, close }))
    let counter = 0
    const host = new RuntimeHost({
      closeDrainTimeoutMs: 50,
      store: NULL_SESSION_STORE,
      ...neutralHostDeps(() => root),
      createRuntime: () => raw,
      pluginAttachments: { agent },
      prepareProviderHome: () => join(root, 'home'),
      providerHomePath: () => join(root, 'home'),
      resolveCwd: () => root,
      newSessionId: () => `fictional-${++counter}`,
      readProviderConfig: () => ({
        home: join(root, 'home'),
        homeEnv: provider === 'claude' ? 'CLAUDE_CONFIG_DIR' : 'CODEX_HOME',
        model: 'fictional-model',
        authNote: null,
        files: [],
      }),
    })
    cleanups.push(async () => {
      releaseRetired()
      await host.closeAll()
      rmSync(root, { recursive: true, force: true })
    })
    const events: RuntimeEventMessage[] = []
    const sink: RuntimeEventSink = {
      ownerId: 'fictional-owner',
      aPersonIsBehindIt: true,
      alive: true,
      send: (value) => {
        events.push(value)
      },
      sendLiveness: () => {},
    }
    const created = await host.createSession({ provider }, sink)
    expect(agent).toHaveBeenCalledWith(expect.arrayContaining(['brobot']), {
      conversation: created.sessionId,
      label: `conversation ${created.sessionId} · untitled`,
      agent: { slug: 'brobot', name: 'brobot' },
    })
    expect(start).toHaveBeenCalledWith(
      expect.objectContaining({
        managedPluginMcp: [expect.objectContaining({ name: 'plugin-fern' })],
      }),
    )
    expect(events.length).toBeGreaterThan(0)
    await host.send(created.sessionId, 'fictional words', sink)
    expect(read.mock.calls.length).toBeGreaterThanOrEqual(2)
    async function until(test: () => boolean) {
      const end = Date.now() + 2000
      while (!test()) {
        if (Date.now() > end) throw new Error('fictional turn did not settle')
        await new Promise((resolve) => setTimeout(resolve, 5))
      }
    }
    await until(() => events.some((one) => one.event.type === 'permission_request'))
    await host.respondPermission(created.sessionId, 'turn_1_perm', { outcome: 'allow' }, sink)
    await until(
      () =>
        events.filter((one) => one.event.type === 'turn' && one.event.state === 'completed')
          .length === 1,
    )
    read.mockResolvedValue({ revision: 'two', servers: [] })
    await host.send(created.sessionId, 'fictional next turn', sink)
    expect(
      events.filter((one) => one.event.type === 'session' && one.event.state === 'ended'),
    ).toHaveLength(0)
    await until(() => events.filter((one) => one.event.type === 'permission_request').length === 2)
    await host.respondPermission(created.sessionId, 'turn_1_perm', { outcome: 'allow' }, sink)
    await until(
      () =>
        events.filter((one) => one.event.type === 'turn' && one.event.state === 'completed')
          .length === 2,
    )
    if (provider === 'codex') {
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
      try {
        await host.closeAll()
        expect(warn.mock.calls.flat().join(' ')).toContain('had not confirmed termination')
        releaseRetired()
        await new Promise<void>((resolve) => setImmediate(resolve))
        warn.mockClear()
        await host.closeAll()
        expect(warn).not.toHaveBeenCalled()
      } finally {
        releaseRetired()
        warn.mockRestore()
      }
    }
  })
