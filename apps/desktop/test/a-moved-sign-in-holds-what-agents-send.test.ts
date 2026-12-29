import { RecordingSink, neutralHostDeps } from './lib/host-fixture'
import { deferred } from './helpers/test-timing'
import type { TranscriptEvent } from '../src/shared/conversation-events'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import { type SessionHandle } from '@brobot2/runtime'
import { FakeProviderSessions, FakeRuntime, type FakeSessionHandle } from '@brobot2/runtime/testing'
import { openDatabase, type AppDatabase } from '../src/main/db/connection'
import { applyMigrations } from '../src/main/db/migrate'
import { createSessionStore } from '../src/main/db/session-store'
import { RuntimeHost } from './helpers/test-host'
import { agentToolsFor } from '../src/main/runtime/agent-tools'
import { ACommandTakesNoAttachments } from '../src/main/runtime/a-command-goes-as-typed'
import { PROVIDER_NAME } from '../src/shared/runtime-ipc'

/**
 * # ⚑ A moved Claude sign-in holds what agents send, and says why it waits
 *
 * Landing coverage for "hold, then reopen by itself". Words from an agent are HELD, never refused,
 * for a Claude conversation whose sign-in the Mac has moved on from; this app reopens it on the
 * current sign-in as soon as that would lose nothing. **What it waits for is the thing to pin**: a
 * running turn, a card a person answers, work in the background, planning — each a state in which a
 * reopen would cost something — and the sender's receipt says which, in words that promise only what
 * the app will do. ⛔ An idle conversation is reopened at once, and nothing held is ever ended.
 */

const migrationsFolder = join(dirname(fileURLToPath(import.meta.url)), '../src/main/db/migrations')

async function observeTranscript<T>(
  sink: RecordingSink,
  id: string,
  eventOrMatch: TranscriptEvent['type'] | ((event: TranscriptEvent) => boolean),
  act: () => T | Promise<T>,
): Promise<T> {
  const published = deferred()
  const matches =
    typeof eventOrMatch === 'function'
      ? eventOrMatch
      : (event: TranscriptEvent) => event.type === eventOrMatch
  const send = sink.send.bind(sink)
  const observation = vi.spyOn(sink, 'send').mockImplementation((message) => {
    send(message)
    if (message.sessionId === id && matches(message.event)) published.resolve()
  })
  onTestFinished(() => {
    observation.mockRestore()
  })
  try {
    const result = await act()
    await published.promise
    return result
  } finally {
    observation.mockRestore()
  }
}

/**
 * A stand-in for the adapter's own credential watch, with the same two properties that matter: it
 * LATCHES, and looking costs something (so the count tells us where the host looks).
 *
 * ⚠️ **`check` is asynchronous, like the thing it stands in for** (149). The real one shells out to
 * `security`, and 148 H4 is that it used to do so on the calling thread; a synchronous double could
 * not catch a host that awaited it in the wrong place — or failed to await it at all.
 */
class Watch {
  moved = false
  latched = false
  looks = 0
  /** Set to have the credential move DURING an interrupt — the 148 M1 window, on demand. */
  movesOnInterrupt = false
  /** Set to have every life after the move hold a moved sign-in too, as one renewed again would. */
  movesAgainAtEachStart = false
  /** Set to have the sign-in that came be of the account every life started on. */
  sameAccount = false

  async check(): Promise<boolean> {
    this.looks++
    if (this.moved) this.latched = true
    return this.latched
  }
}

/** One life's view of the watch: a life started after the move holds the current sign-in. */
class LifeWatch {
  private readonly startedAfterTheMove: boolean
  constructor(private readonly watch: Watch) {
    this.startedAfterTheMove = watch.moved && !watch.movesAgainAtEachStart
  }
  get latched(): boolean {
    return !this.startedAfterTheMove && this.watch.latched
  }
  async check(): Promise<boolean> {
    if (this.startedAfterTheMove) return false
    return this.watch.check()
  }
}

/** `FakeRuntime`, with every handle it hands out wired to `watch`, whichever provider it plays. */
class WatchedRuntime extends FakeRuntime {
  constructor(
    provider: Parameters<typeof FakeRuntime.prototype.start> extends never
      ? never
      : ConstructorParameters<typeof FakeRuntime>[0],
    private readonly watch: Watch,
    /** ⚑ What the provider issued, shared by every runtime of a test, so a reopen can resume. */
    sessions: FakeProviderSessions,
    private readonly handles: FakeSessionHandle[],
  ) {
    super(provider, { sessions })
  }

  private wire<T extends SessionHandle>(handle: T): T {
    const life = new LifeWatch(this.watch)
    Object.defineProperty(handle, 'signInSuperseded', {
      get: () => life.latched,
      configurable: true,
    })
    Object.defineProperty(handle, 'checkSignIn', {
      value: async () => life.check(),
      configurable: true,
    })
    Object.defineProperty(handle, 'signInIsTheSameAccount', {
      value: async () => this.watch.sameAccount,
      configurable: true,
    })
    // The 148 M1 fixture: `sendInterrupting` checks, then awaits an interrupt — for at most the
    // host's interrupt wait since 709 — and up to five seconds of `waitForIdle` before it sends. This is what puts a credential move inside that window.
    const interrupt = handle.interrupt.bind(handle)
    Object.defineProperty(handle, 'interrupt', {
      value: async () => {
        if (this.watch.movesOnInterrupt) this.watch.moved = true
        return interrupt()
      },
      configurable: true,
    })
    return handle
  }

  override async start(
    ...args: Parameters<FakeRuntime['start']>
  ): ReturnType<FakeRuntime['start']> {
    const handle = this.wire(await super.start(...args))
    this.handles.push(handle)
    return handle
  }

  override async resume(
    ...args: Parameters<FakeRuntime['resume']>
  ): ReturnType<FakeRuntime['resume']> {
    const handle = this.wire(await super.resume(...args))
    this.handles.push(handle)
    return handle
  }
}

/**
 * ⚑ The same rules on both providers: Claude's sign-in moves when the machine's login changes, and
 * Codex's when its profile is signed in to another account. One path, provider-named words.
 */
describe.each(['claude', 'codex'] as const)(
  '%s · a moved sign-in: what agents send is held, and the sender is told what it waits for',
  (provider) => {
    const THE_SIGN_IN_CHANGED = `Its ${PROVIDER_NAME[provider]} sign-in changed after it started.`
    let userData: string
    let db: AppDatabase
    let host: RuntimeHost
    let window: RecordingSink
    let watch: Watch
    let handles: FakeSessionHandle[]

    beforeEach(() => {
      vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] })
      userData = mkdtempSync(join(tmpdir(), 'brobot2-signin-held-'))
      watch = new Watch()
      handles = []
      const sessions = new FakeProviderSessions()
      let counter = 0
      db = openDatabase(join(userData, 'brobot2.sqlite'))
      applyMigrations(db, migrationsFolder)
      host = new RuntimeHost({
        store: createSessionStore(db),
        ...neutralHostDeps(() => userData),
        createRuntime: (provider) => new WatchedRuntime(provider, watch, sessions, handles),
        prepareProviderHome: (provider) => join(userData, 'provider-homes', provider),
        providerHomePath: (provider) => join(userData, 'provider-homes', provider),
        resolveCwd: (sessionId, requested) => requested ?? join(userData, 'scratch', sessionId),
        newSessionId: () => `sess_${++counter}`,
        readProviderConfig: (provider, home) => ({
          home,
          homeEnv: 'CLAUDE_CONFIG_DIR',
          model: 'm',
          authNote: null,
          files: [],
        }),
      })
      window = new RecordingSink()
    })

    afterEach(async () => {
      // Teardown must be able to reach its deadlines if a failed case left a launch pending.
      vi.useRealTimers()
      try {
        await host.closeAll()
        expect([...host.workInFlight()]).toEqual([])
        expect(handles.every((handle) => handle.status() === 'ended')).toBe(true)
      } finally {
        db.close()
        rmSync(userData, { recursive: true, force: true })
      }
    })

    const open = async (
      over: { planMode?: boolean; approvalMode?: 'ask' | 'auto' } = {},
    ): Promise<{ id: string; handle: FakeSessionHandle }> => {
      const created = await host.createSession({ provider, ...over }, window)
      const handle = handles.at(-1)
      if (handle === undefined) throw new Error('no provider handle was issued')
      return { id: created.sessionId, handle }
    }

    const ledger = (id: string): TranscriptEvent[] =>
      window.messages.filter((m) => m.sessionId === id).map((m) => m.event)

    /** ⚑ What the receipt SAYS, from an agent that is not the receiver. */
    async function send(from: string, to: string, text: string) {
      const tool = agentToolsFor(host, from).tools.find((one) => one.name === 'message_agent')!
      return await tool.call({ agent: to, text, kind: 'note' })
    }

    const reopenedFor = (id: string): TranscriptEvent[] =>
      ledger(id).filter((event) => event.type === 'reopened')

    /** What the window is told each held message waits for, as last said. */
    const waitsFor = (id: string) =>
      window.livenessMessages
        .filter((message) => message.sessionId === id)
        .at(-1)
        ?.liveness.queued?.map((held) => held.waitsForItsSignIn)

    const reportBackgroundWork = (sink: RecordingSink, id: string, handle: FakeSessionHandle) =>
      observeTranscript(sink, id, 'background_work', () => handle.simulateBackgroundWork())

    it('🔴 an idle conversation is reopened at once, on the current sign-in, and the words are not ended', async () => {
      const sender = await open({ approvalMode: 'auto' })
      const receiver = await open({ approvalMode: 'auto' })
      watch.moved = true

      const said = await observeTranscript(window, receiver.id, 'reopened', () =>
        send(sender.id, receiver.id, 'a note that must not be lost'),
      )
      expect(said.structured).toMatchObject({ outcome: 'ok' })
      expect(reopenedFor(receiver.id)).toEqual([
        { type: 'reopened', because: 'the-sign-in-moved-on' },
      ])
      expect(
        ledger(receiver.id).filter((event) => event.type === 'message_unqueued'),
      ).not.toContainEqual(expect.objectContaining({ reason: 'abandoned' }))
      // The sender is told the app is reopening it, not that it is waiting for something.
      expect(said.text).toContain(THE_SIGN_IN_CHANGED)
      expect(said.text).toContain('reopening it on the current one')
    })

    it('⚑ …and the control: with the sign-in unchanged the same note goes the ordinary way, and nothing reopens', async () => {
      const sender = await open({ approvalMode: 'auto' })
      const receiver = await open({ approvalMode: 'auto' })
      const note = 'an ordinary note'
      const said = await observeTranscript(
        window,
        receiver.id,
        (event) => event.type === 'assistant_message' && event.text.includes(note),
        () => send(sender.id, receiver.id, note),
      )
      expect(said.structured).toMatchObject({ outcome: 'ok' })
      expect(said.text).not.toContain(THE_SIGN_IN_CHANGED)
      await vi.advanceTimersByTimeAsync(150)
      expect(reopenedFor(receiver.id)).toEqual([])
    })

    it('🔴 a turn in progress is not cut: the words are held, the receipt says the reopen comes when the turn ends', async () => {
      const sender = await open({ approvalMode: 'auto' })
      const receiver = await open({ approvalMode: 'auto' })
      receiver.handle.holdNextTurn()
      await host.send(receiver.id, 'work on something long', window)
      receiver.handle.simulateThinking({ text: 'long work', redacted: false })
      expect(receiver.handle.status()).toBe('working')
      watch.moved = true

      const said = await send(sender.id, receiver.id, 'a note for after the turn')
      expect(said.text).toContain(THE_SIGN_IN_CHANGED)
      expect(said.text).toContain('once its turn ends')
      // ⚑ Private since dev's 34a00442; read as the agent tools read it.
      expect(host['waitsStaleAndLevels'].whyItWaitsForItsSignIn(receiver.id)).toContain(
        'once its turn ends',
      )
      await vi.advanceTimersByTimeAsync(150)
      expect(waitsFor(receiver.id)).toEqual(['its-turn'])
      expect(reopenedFor(receiver.id), 'a running turn was cut for a reopen').toEqual([])
      expect(ledger(receiver.id).some((event) => event.type === 'message_queued')).toBe(true)
    })

    it('🔴 a card waiting on a person holds the reopen until it is answered', async () => {
      const sender = await open({ approvalMode: 'auto' })
      const receiver = await open()
      await observeTranscript(window, receiver.id, 'permission_request', () =>
        host.send(receiver.id, 'the first thing', window),
      )
      watch.moved = true
      const said = await send(sender.id, receiver.id, 'a note behind the card')
      expect(said.text).toContain(THE_SIGN_IN_CHANGED)
      expect(said.text).toContain('once the question or permission it is waiting on is answered')
      await vi.advanceTimersByTimeAsync(150)
      expect(waitsFor(receiver.id)).toEqual(['a-person'])
      expect(reopenedFor(receiver.id)).toEqual([])
    })

    it('⛔ work in the background holds the reopen, because a reopen would stop it — and its end releases it', async () => {
      const sender = await open({ approvalMode: 'auto' })
      const receiver = await open({ approvalMode: 'auto' })
      await reportBackgroundWork(window, receiver.id, receiver.handle)
      watch.moved = true

      const said = await send(sender.id, receiver.id, 'a note for when the background work is done')
      expect(said.text).toContain(THE_SIGN_IN_CHANGED)
      expect(said.text).toContain('once the work it runs in the background has finished')
      await vi.advanceTimersByTimeAsync(150)
      expect(waitsFor(receiver.id)).toEqual(['its-background-work'])
      expect(reopenedFor(receiver.id), 'a reopen stopped the background work').toEqual([])

      await observeTranscript(window, receiver.id, 'reopened', () =>
        receiver.handle.simulateBackgroundWork({ running: [] }),
      )
    })

    it('the window hears each time what a held message waits for changes', async () => {
      const sender = await open({ approvalMode: 'auto' })
      const receiver = await open()
      receiver.handle.holdNextTurn()
      await host.send(receiver.id, 'work on something long', window)
      await reportBackgroundWork(window, receiver.id, receiver.handle)
      watch.moved = true
      await send(sender.id, receiver.id, 'a note for later')
      await vi.advanceTimersByTimeAsync(150)
      expect(waitsFor(receiver.id)).toEqual(['its-turn'])

      const { machine } = receiver.handle as unknown as {
        machine: { beginWait(): void; endWait(): void }
      }
      machine.beginWait()
      await vi.advanceTimersByTimeAsync(150)
      expect(waitsFor(receiver.id)).toEqual(['a-person'])
      machine.endWait()
      await vi.advanceTimersByTimeAsync(150)
      expect(waitsFor(receiver.id)).toEqual(['its-turn'])

      await receiver.handle.interrupt()
      await vi.advanceTimersByTimeAsync(150)
      expect(waitsFor(receiver.id)).toEqual(['its-background-work'])
      expect(reopenedFor(receiver.id)).toEqual([])
    })

    it('🔴 …but an agent that interrupts it reopens it now, and it is told who and why', async () => {
      const sender = await open({ approvalMode: 'auto' })
      const pm = await open({ approvalMode: 'auto' })
      const receiver = await open({ approvalMode: 'auto' })
      await reportBackgroundWork(window, receiver.id, receiver.handle)
      watch.moved = true
      const note = 'a note the landing needs now'
      const held = await send(sender.id, receiver.id, note)
      expect(held.text).toContain('once the work it runs in the background has finished')
      expect(reopenedFor(receiver.id)).toEqual([])

      const interrupt = agentToolsFor(host, pm.id).tools.find(
        (one) => one.name === 'interrupt_agent',
      )!
      const reason = 'the landing train needs this now'
      const isEcho = (event: TranscriptEvent) =>
        event.type === 'assistant_message' && event.text.includes(note)
      await observeTranscript(window, receiver.id, isEcho, async () => {
        const stopped = await interrupt.call({ agent: receiver.id, reason })
        expect(stopped.structured).toMatchObject({ outcome: 'ok', reopening: true })
      })

      expect(reopenedFor(receiver.id)).toEqual([
        { type: 'reopened', because: 'the-sign-in-moved-on' },
      ])
      const events = ledger(receiver.id)
      expect(events.filter(isEcho)).toEqual([
        expect.objectContaining({ text: expect.stringContaining(reason) }),
      ])
      expect(events.findIndex((event) => event.type === 'reopened')).toBeLessThan(
        events.findIndex(isEcho),
      )
      // The sender was told an agent may do this.
      expect(held.text).toContain(
        'A person can reopen it sooner, or an agent can with interrupt_agent.',
      )
    })

    it('🔴 …and so does an agent that sends with interrupt: its words go in on the reopened life', async () => {
      const sender = await open({ approvalMode: 'auto' })
      const receiver = await open({ approvalMode: 'auto' })
      await reportBackgroundWork(window, receiver.id, receiver.handle)
      watch.moved = true

      const tool = agentToolsFor(host, sender.id).tools.find((one) => one.name === 'message_agent')!
      const note = 'read this before the landing'
      const isEcho = (event: TranscriptEvent) =>
        event.type === 'assistant_message' && event.text.includes(note)
      const said = await observeTranscript(window, receiver.id, isEcho, () =>
        tool.call({ agent: receiver.id, text: note, kind: 'note', interrupt: true }),
      )
      expect(said.structured).toMatchObject({ outcome: 'ok' })

      expect(reopenedFor(receiver.id)).toEqual([
        { type: 'reopened', because: 'the-sign-in-moved-on' },
      ])
      const events = ledger(receiver.id)
      expect(events.filter(isEcho)).toHaveLength(1)
      expect(events.findIndex((event) => event.type === 'reopened')).toBeLessThan(
        events.findIndex(isEcho),
      )
      expect(said.text).toContain('reopening it on the current one')
    })

    it('⛔ planning holds the reopen, because a reopen would end the plan', async () => {
      const sender = await open({ approvalMode: 'auto' })
      const receiver = await open({ planMode: true, approvalMode: 'auto' })
      watch.moved = true
      const said = await send(sender.id, receiver.id, 'a note for a planner')
      expect(said.text).toContain(THE_SIGN_IN_CHANGED)
      expect(said.text).toContain('once a person ends its planning')
      await vi.advanceTimersByTimeAsync(150)
      expect(reopenedFor(receiver.id)).toEqual([])
    })

    it('⛔ planning with background work running still holds it: an agent’s interrupt does not end the plan', async () => {
      const sender = await open({ approvalMode: 'auto' })
      const receiver = await open({ planMode: true, approvalMode: 'auto' })
      await reportBackgroundWork(window, receiver.id, receiver.handle)
      watch.moved = true
      const said = await send(sender.id, receiver.id, 'a note for a planner with work running')
      expect(said.text).toContain('once a person ends its planning')
      expect(said.text).not.toContain('interrupt_agent')

      const interrupt = agentToolsFor(host, sender.id).tools.find(
        (one) => one.name === 'interrupt_agent',
      )!
      await interrupt.call({ agent: receiver.id, reason: 'not a reason to end a plan' })
      await vi.advanceTimersByTimeAsync(150)
      expect(reopenedFor(receiver.id)).toEqual([])
    })

    /**
     * ⚑ A person's own message after a change of sign-in is the one press its reopen asks for: it
     * goes in on the current sign-in, at once where nothing would be lost, and with the reopen where
     * something would. ⚑ From a window, so the words are a person's own.
     */
    describe('a person’s own message is the one press', () => {
      let person: RecordingSink
      beforeEach(() => {
        person = new RecordingSink('webContents:9')
      })
      const opened = async (
        over: { planMode?: boolean; approvalMode?: 'ask' | 'auto' } = {},
      ): Promise<{ id: string; handle: FakeSessionHandle }> => {
        const created = await host.createSession({ provider, ...over }, person)
        return { id: created.sessionId, handle: handles.at(-1)! }
      }
      const rows = (id: string): TranscriptEvent[] =>
        person.messages.filter((m) => m.sessionId === id).map((m) => m.event)
      const reopens = (id: string): TranscriptEvent[] =>
        rows(id).filter((event) => event.type === 'reopened')
      const turnsOf = (id: string): string[] =>
        rows(id).flatMap((event) => (event.type === 'user_turn' ? [event.text] : []))
      const sentOnce = (id: string, text: string): boolean =>
        turnsOf(id).filter((said) => said.includes(text)).length === 1
      const observeTurn = (id: string, text: string, act: () => void | Promise<unknown>) =>
        observeTranscript(
          person,
          id,
          (event) => event.type === 'user_turn' && event.text.includes(text),
          act,
        )
      /** It went in after the reopen, never on the life before it. */
      const afterTheReopen = (id: string, text: string): boolean => {
        const all = rows(id)
        const reopened = all.findIndex((event) => event.type === 'reopened')
        const turn = all.findIndex(
          (event) => event.type === 'user_turn' && event.text.includes(text),
        )
        return reopened >= 0 && turn > reopened
      }

      it('🔴 idle: it reopens at once on the current sign-in, and the message goes in there, once', async () => {
        const { id } = await opened({ approvalMode: 'auto' })
        watch.moved = true

        await observeTurn(id, 'carry on', () => host.send(id, 'carry on', person))
        expect(sentOnce(id, 'carry on')).toBe(true)
        expect(reopens(id)).toEqual([{ type: 'reopened', because: 'the-sign-in-moved-on' }])
        expect(afterTheReopen(id, 'carry on')).toBe(true)
        expect(rows(id).filter((event) => event.type === 'message_unqueued')).toMatchObject([
          { reason: 'sent', text: 'carry on' },
        ])
      })

      it('⚑ …and the control: with the sign-in unchanged it goes the ordinary way, and nothing reopens', async () => {
        const { id } = await opened({ approvalMode: 'auto' })
        await observeTurn(id, 'carry on', () => host.send(id, 'carry on', person))
        await vi.advanceTimersByTimeAsync(150)
        expect(sentOnce(id, 'carry on')).toBe(true)
        expect(reopens(id)).toEqual([])
      })

      it('⛔ a card waiting on a person holds it; answered, it reopens and the message goes in', async () => {
        const { id } = await opened()
        await observeTranscript(person, id, 'permission_request', () =>
          host.send(id, 'the first thing', person),
        )
        watch.moved = true
        expect((await host.queueMessage(id, 'and then this', person)).outcome).toBe('queued')
        await vi.advanceTimersByTimeAsync(150)
        expect(reopens(id), 'a card was settled by a reopen').toEqual([])

        const card = rows(id).find((event) => event.type === 'permission_request')
        await observeTurn(id, 'and then this', () =>
          host.respondPermission(id, (card as { id: string }).id, { outcome: 'deny' }, person),
        )
        expect(sentOnce(id, 'and then this')).toBe(true)
        expect(afterTheReopen(id, 'and then this')).toBe(true)
      })

      it('⛔ work in the background holds it, because a reopen would stop it; its end releases it', async () => {
        const { id, handle } = await opened({ approvalMode: 'auto' })
        await reportBackgroundWork(person, id, handle)
        watch.moved = true

        await host.send(id, 'when that is done', person)
        await vi.advanceTimersByTimeAsync(150)
        expect(reopens(id), 'a reopen stopped the background work').toEqual([])
        expect(turnsOf(id)).toEqual([])

        await observeTurn(id, 'when that is done', () =>
          handle.simulateBackgroundWork({ running: [] }),
        )
        expect(sentOnce(id, 'when that is done')).toBe(true)
        expect(afterTheReopen(id, 'when that is done')).toBe(true)
      })

      // A Codex on the sign-in before may still work once its account signs in again; a Claude whose
      // login was renewed is on one about to end.
      it('the same account signed in again: where a reopen would stop background work, Codex’s goes in as ever', async () => {
        const { id, handle } = await opened({ approvalMode: 'auto' })
        await reportBackgroundWork(person, id, handle)
        watch.moved = watch.sameAccount = true

        await host.send(id, 'carry on', person)
        await vi.advanceTimersByTimeAsync(150)
        expect(reopens(id)).toEqual([])
        expect(turnsOf(id)).toHaveLength(provider === 'codex' ? 1 : 0)
      })

      it('…and so it does while it plans', async () => {
        const { id } = await opened({ planMode: true, approvalMode: 'auto' })
        watch.moved = watch.sameAccount = true
        await host.send(id, 'a thought for the plan', person)
        await vi.advanceTimersByTimeAsync(150)
        expect(reopens(id)).toEqual([])
        expect(turnsOf(id)).toHaveLength(provider === 'codex' ? 1 : 0)
      })

      it('…with nothing to end it reopens first, whichever account it is', async () => {
        const { id } = await opened({ approvalMode: 'auto' })
        watch.moved = watch.sameAccount = true
        await observeTurn(id, 'carry on', () => host.send(id, 'carry on', person))
        expect(sentOnce(id, 'carry on')).toBe(true)
        expect(afterTheReopen(id, 'carry on')).toBe(true)
      })

      it('…and a compaction, which cannot wait for a reopen, is not refused for it', async () => {
        const { id } = await opened({ approvalMode: 'auto' })
        await observeTurn(id, 'carry on', () => host.send(id, 'carry on', person))
        await vi.advanceTimersByTimeAsync(150)
        watch.moved = watch.sameAccount = true
        const said = await host.compactConversation({ conversation: id, agent: 'sess_fictional' })
        const refused = !said.ok && said.refusal === 'compaction-request-failed'
        expect(refused).toBe(provider === 'claude')
      })

      it('⛔ planning holds it, because a reopen would end the plan; leaving planning releases it', async () => {
        const { id } = await opened({ planMode: true, approvalMode: 'auto' })
        watch.moved = true

        const thought = 'a thought for the plan'
        await host.send(id, thought, person)
        expect(rows(id)).toContainEqual(
          expect.objectContaining({ type: 'message_queued', text: thought }),
        )
        expect(host.whyWhatIsHeldWaits(id)).toContain('once a person ends its planning')
        expect(reopens(id), 'a reopen ended the plan').toEqual([])

        await observeTurn(id, thought, () => host.endPlanMode(id, person))
        expect(sentOnce(id, thought)).toBe(true)
        expect(afterTheReopen(id, thought)).toBe(true)
      })

      it('⛔ a held message the person cancels leaves nothing to reopen for', async () => {
        const { id, handle } = await opened({ approvalMode: 'auto' })
        await reportBackgroundWork(person, id, handle)
        watch.moved = true
        const queued = await host.queueMessage(id, 'never mind', person)
        expect(queued.outcome).toBe('queued')
        if (queued.outcome !== 'queued') throw new Error('it was not held')
        await host.cancelQueuedMessage(id, queued.messageId, person)
        const lives = handles.length

        await observeTranscript(person, id, 'background_work', () =>
          handle.simulateBackgroundWork({ running: [] }),
        )
        await vi.advanceTimersByTimeAsync(150)
        expect(reopens(id)).toEqual([])
        expect(turnsOf(id)).toEqual([])
        // ⚑ …and it still runs, in the person's window: nothing stopped it to reopen for nothing.
        expect(handles.length, 'no life started').toBe(lives)
        expect(host.resumableSessions().find((row) => row.sessionId === id)?.running).toBe(
          'in-a-window',
        )
      })

      it('either of two quick Queue presses can be cancelled: nothing is being sent', async () => {
        const { id, handle } = await opened({ approvalMode: 'auto' })
        await reportBackgroundWork(person, id, handle)
        watch.moved = true

        const [first, second] = await Promise.all([
          host.queueMessage(id, 'the first', person),
          host.queueMessage(id, 'the second', person),
        ])

        if (first.outcome !== 'queued' || second.outcome !== 'queued') {
          throw new Error('they were not held')
        }
        await host.cancelQueuedMessage(id, second.messageId, person)
        await host.cancelQueuedMessage(id, first.messageId, person)
        expect(turnsOf(id)).toEqual([])
      })

      it('⛔ a reopened life that holds a moved sign-in too is not reopened again, and the message is kept', async () => {
        const { id } = await opened({ approvalMode: 'auto' })
        watch.moved = true
        watch.movesAgainAtEachStart = true

        await observeTranscript(person, id, 'reopened', () => host.send(id, 'carry on', person))
        await vi.advanceTimersByTimeAsync(300)

        expect(reopens(id), 'reopened once').toHaveLength(1)
        expect(turnsOf(id), 'never sent on a moved sign-in').toEqual([])
        expect(
          rows(id).filter((event) => event.type === 'message_unqueued'),
          'and never ended',
        ).toEqual([])
      })

      it('⚑ what was held before the person wrote goes first, and each once', async () => {
        const sender = await open({ approvalMode: 'auto' })
        const { id, handle } = await opened({ approvalMode: 'auto' })
        await reportBackgroundWork(person, id, handle)
        watch.moved = true
        expect((await send(sender.id, id, 'an earlier note')).structured).toMatchObject({
          outcome: 'ok',
        })
        await host.send(id, 'my own words', person)

        await observeTranscript(
          person,
          id,
          (event) =>
            event.type === 'message_unqueued' &&
            rows(id).filter((row) => row.type === 'message_unqueued').length >= 2,
          () => handle.simulateBackgroundWork({ running: [] }),
        )
        expect(
          rows(id)
            .filter((event) => event.type === 'message_unqueued')
            .map((event) => (event as { text: string; reason: string }).reason),
        ).toEqual(['sent', 'sent'])
        const went = rows(id)
          .filter((event) => event.type === 'message_unqueued')
          .map((event) => (event as { text: string }).text)
        expect(went).toEqual(['an earlier note', 'my own words'])
      })

      it('⛔ Stop and send of a command that cannot carry its files is refused before the stop, though the sign-in moved', async () => {
        const { id, handle } = await opened()
        handle.compactsOnRequest()
        await observeTranscript(person, id, 'permission_request', () =>
          host.send(id, 'the first thing', person),
        )
        watch.moved = true
        const notes = join(userData, 'notes.md')
        writeFileSync(notes, 'the notes\n')
        const endings = rows(id).filter((event) => event.type === 'turn').length

        await expect(
          host.sendInterrupting(id, '/compact', person, [
            { path: notes, kind: 'file', outsideCwd: true },
          ]),
        ).rejects.toBeInstanceOf(ACommandTakesNoAttachments)

        // Nothing was stopped and nothing was held.
        expect(rows(id).filter((event) => event.type === 'user_command')).toEqual([])
        expect(rows(id).filter((event) => event.type === 'turn')).toHaveLength(endings)
        expect(rows(id).some((event) => event.type === 'message_queued')).toBe(false)
      })

      it('⛔ a quit while it is held starts nothing', async () => {
        vi.useRealTimers()
        const { id, handle } = await opened({ approvalMode: 'auto' })
        await reportBackgroundWork(person, id, handle)
        watch.moved = true
        await host.send(id, 'when that is done', person)
        const lives = handles.length

        await host.closeAll()
        expect(handles.length, 'no reopen after the quit').toBe(lives)
        expect(reopens(id)).toEqual([])
      })

      it('⛔ a conversation the person closed while its message was held starts once, for what it held, and is not reopened again', async () => {
        const { id, handle } = await opened({ approvalMode: 'auto' })
        await reportBackgroundWork(person, id, handle)
        watch.moved = true
        await host.send(id, 'when that is done', person)
        const lives = handles.length

        // ⚑ A stop delivers what was held: it starts again, on the current sign-in, and the message
        // goes there.
        await observeTurn(id, 'when that is done', () => host.close(id, person))
        await vi.advanceTimersByTimeAsync(150)
        expect(sentOnce(id, 'when that is done')).toBe(true)
        expect(handles.length - lives, 'one start, and no reopen of this app’s on top').toBe(1)
        expect(
          reopens(id).filter(
            (event) => (event as { because?: string }).because === 'the-sign-in-moved-on',
          ),
        ).toEqual([])
      })
    })

    // ⚑ Codex's refusal arrives on the turn's own ending; Claude's as a fatal error first, a path
    // `a-conversation-reopens-on-a-renewed-sign-in.test.ts` pins.
    it.skipIf(provider === 'claude')(
      '🔴 a turn its provider refused on a login that has moved: it ends, and reopens on the current one by itself',
      async () => {
        const conversation = await open({ approvalMode: 'auto' })
        watch.moved = true
        await observeTranscript(window, conversation.id, 'reopened', () =>
          conversation.handle.runTurnRefusedOnItsLogin(),
        )
        await vi.advanceTimersByTimeAsync(300)
        expect(reopenedFor(conversation.id)).toEqual([
          { type: 'reopened', because: 'the-sign-in-was-renewed' },
        ])
        expect(handles.length, 'a second life on the current sign-in').toBe(2)
      },
    )

    it.skipIf(provider === 'claude')(
      '⚑ …and the control: a refusal on a login that has not moved stands, and nothing reopens',
      async () => {
        const conversation = await open({ approvalMode: 'auto' })
        await observeTranscript(window, conversation.id, 'turn', () =>
          conversation.handle.runTurnRefusedOnItsLogin(),
        )
        await vi.advanceTimersByTimeAsync(150)
        expect(reopenedFor(conversation.id)).toEqual([])
      },
    )
  },
)
