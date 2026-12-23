import type { TranscriptEvent } from '../src/shared/conversation-events'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { FakeRuntime } from '@brobot2/runtime/testing'
import type { Provider } from '@brobot2/shared'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AttentionSignals, ATTENTION_SIGNAL_INTERVAL_MS } from '../src/main/attention-signals'
import { openDatabase, type AppDatabase } from '../src/main/db/connection'
import { applyMigrations } from '../src/main/db/migrate'
import { createSessionStore, type SessionStore } from '../src/main/db/session-store'
import { RuntimeHost } from './helpers/giver-notice-host'
import { personsQueueView } from '../src/renderer/src/lib/persons-queue'
import { resolveSessionCwd } from '../src/main/runtime/scratch-cwd'
import { syntheticProviderHome, neutralHostDeps } from './lib/host-fixture'

const here = dirname(fileURLToPath(import.meta.url))
const migrationsDir = join(here, '../src/main/db/migrations')

const NOW = 1_800_000_000_000

/**
 * 731 · how much waits on a person is counted in the main process, from what it holds, so the Dock
 * and every window read one number with or without a window open.
 */
describe('how much waits on a person, counted in main', () => {
  let userData: string
  let workspace: string
  let db: AppDatabase
  let store: SessionStore
  let host: RuntimeHost
  let clock: number
  let told: number[]
  /** The Dock's signs, fed as the composition root feeds them. */
  let bounce: ReturnType<typeof vi.fn>
  let signals: AttentionSignals
  let signalClock: number

  const tick = (): number => clock++

  beforeEach(() => {
    userData = mkdtempSync(join(tmpdir(), 'brobot2-waiting-'))
    workspace = mkdtempSync(join(tmpdir(), 'brobot2-waiting-cwd-'))
    db = openDatabase(join(userData, 'brobot2.sqlite'))
    applyMigrations(db, migrationsDir)
    clock = NOW
    told = []
    bounce = vi.fn(() => 7)
    signalClock = 0
    signals = new AttentionSignals(
      {
        platform: 'darwin',
        isFocused: () => false,
        badge: () => undefined,
        bounce: bounce as unknown as () => number,
        cancelBounce: () => undefined,
        flash: () => undefined,
        overlay: () => undefined,
      },
      () => signalClock,
    )
    store = createSessionStore(db, tick)
    host = new RuntimeHost({
      store,
      ...neutralHostDeps(() => userData),
      createRuntime: (provider: Provider) => new FakeRuntime(provider),
      prepareProviderHome: syntheticProviderHome(() => userData),
      providerHomePath: (provider: Provider) => join(userData, 'provider-homes', provider),
      resolveCwd: (sessionId, requested) => resolveSessionCwd(userData, sessionId, requested),
      newSessionId: () => `sess_731_${String(tick())}`,
      now: tick,
      readProviderConfig: (provider, home) => ({
        home,
        homeEnv: 'CLAUDE_CONFIG_DIR',
        model: 'm',
        authNote: null,
        files: [],
      }),
      waitingCountMoved: (count, unread) => {
        told.push(count)
        signals.counted(count, true, unread)
      },
    })
  })

  afterEach(async () => {
    vi.restoreAllMocks()
    await host.closeAll()
    db.close()
    for (const folder of [userData, workspace]) rmSync(folder, { recursive: true, force: true })
  })

  const conversation = (id: string, profileId: string): string => {
    store.create({ id, provider: 'codex', cwd: workspace, approvalMode: 'ask', profileId })
    return id
  }
  const ordinals = new Map<string, number>()
  const append = (id: string, event: TranscriptEvent): void => {
    const next = ordinals.get(id) ?? 0
    ordinals.set(id, next + 1)
    store.append(id, next, event, tick())
  }
  const aQuestionAPersonNowOwes = (id: string, requestId: string): void => {
    append(id, { type: 'request_routed', requestId, to: 'the-parent', parent: 'sess_parent' })
    append(id, { type: 'request_escalated', requestId } as TranscriptEvent)
  }
  const aDecisionOnlyAPersonCanMake = (id: string, requestId: string): void => {
    append(id, {
      type: 'request_routed',
      requestId,
      to: 'a-person',
      because: 'a-permission-decision',
      parent: 'sess_parent',
    })
  }
  const answered = (id: string, requestId: string): void => {
    append(id, { type: 'user_decision', requestId, outcome: 'answered' } as TranscriptEvent)
  }
  /** The loop's next turn: the host has told what it will tell. */
  const aTurnOfTheLoop = (): Promise<void> => new Promise((resolve) => setImmediate(resolve))
  /** The host's private readers, named so each source can be given one row. */
  const privately = (name: string) =>
    vi.spyOn(host as unknown as Record<string, (...args: unknown[]) => unknown>, name)
  /** A reader the host keeps in one of its parts (Card 70 moved them there), spied where it lives. */
  const inPart = (
    part: 'agentKnowledge' | 'workspaceReads' | 'listingsAndWindowReads',
    name: string,
  ) =>
    vi.spyOn(
      (host as unknown as Record<string, Record<string, (...args: unknown[]) => unknown>>)[part]!,
      name,
    )

  it('counts nothing for a quiet workspace', () => {
    expect(host.waitingOnAPerson()).toBe(0)
  })

  it('counts a question a person owes and a decision only a person can make, with no window open', () => {
    const pm = conversation('sess_pm', 'project-manager')
    const worker = conversation('sess_worker', 'worker')
    aQuestionAPersonNowOwes(pm, 'req_question')
    expect(host.waitingOnAPerson()).toBe(1)
    aDecisionOnlyAPersonCanMake(worker, 'req_decision')
    expect(host.waitingOnAPerson()).toBe(2)
  })

  it('is told when a request arrives and when it is answered, and not when nothing moved', async () => {
    const pm = conversation('sess_pm', 'project-manager')
    host.tellTheWaitingCount()
    expect(told).toEqual([0])
    aQuestionAPersonNowOwes(pm, 'req_arrives')
    await vi.waitFor(() => expect(told.at(-1)).toBe(1))
    answered(pm, 'req_arrives')
    await vi.waitFor(() => expect(told.at(-1)).toBe(0))
    const heard = told.length
    host.tellTheWaitingCount()
    await aTurnOfTheLoop()
    expect(told).toHaveLength(heard)
  })

  it.each([
    ['an instruction ask', 'instructionAsksNow'],
    ['an MCP server request', 'mcpServerRequestsNow'],
  ])('counts %s once', (_name, method) => {
    privately(method).mockReturnValue([{}] as never)
    expect(host.waitingOnAPerson()).toBe(1)
  })

  it('counts work that needs a person’s look once each', () => {
    inPart('listingsAndWindowReads', 'readWorkIncidentsForAPerson').mockReturnValue({
      rows: [{}, {}],
      ledgers: 1,
      rowsUnread: 0,
      walk: 'every-conversation-that-routed',
    } as never)
    expect(host.waitingOnAPerson()).toBe(2)
  })

  it('counts an agent whose provider the person must choose', () => {
    inPart('agentKnowledge', 'identityUseNow').mockReturnValue([
      { slug: 'ada', runsOn: { from: 'its-conversations-differ', startedOn: [] } },
      { slug: 'bo', runsOn: { from: 'saved' } },
    ] as never)
    expect(host.waitingOnAPerson()).toBe(1)
  })

  /**
   * ⚠️ **The one known difference from the window's count.** The window counted each card a
   * conversation it held was parked on that no route lists; main counts such a conversation once,
   * however many cards it holds, so main keeps no second copy of the rule that settles a card.
   */
  /** The count while `id` runs with its provider waiting on a person. */
  const whileParked = (id: string): number => {
    const slots = (host as unknown as { slots: Map<string, unknown> }).slots
    const session = {
      closing: null,
      finalizing: null,
      handle: { status: () => 'waiting_permission' },
    }
    slots.set(id, { phase: 'live', session })
    try {
      return host.waitingOnAPerson()
    } finally {
      slots.delete(id)
    }
  }

  it('counts a conversation parked on a card nothing routed once, however many cards it holds', () => {
    const parked = conversation('sess_parked', 'worker')
    // The running-state read of the roster is not what this is about: one slot, one parked conversation.
    inPart('agentKnowledge', 'identityUseNow').mockReturnValue([] as never)
    expect(whileParked(parked)).toBe(1)
  })

  it('counts a card behind an open routed request once, as the queue’s row', () => {
    const pm = conversation('sess_pm', 'project-manager')
    aQuestionAPersonNowOwes(pm, 'req_listed')
    inPart('agentKnowledge', 'identityUseNow').mockReturnValue([] as never)
    expect(whileParked(pm)).toBe(1)
  })

  it('counts the rows a short read could take, as the queue draws them, and says no more', () => {
    const worker = conversation('sess_worker', 'worker')
    const pm = conversation('sess_pm', 'project-manager')
    aQuestionAPersonNowOwes(pm, 'req_read')
    aDecisionOnlyAPersonCanMake(worker, 'req_decision')
    db.prepare(
      `INSERT INTO events (id, session_id, generation, ordinal, type, payload, created_at)
       VALUES (?, ?, 0, ?, 'request_routed', '{not json', ?)`,
    ).run('evt_unreadable', worker, 900, tick())
    const queue = personsQueueView(host.questionsForAPerson(), host.decisionsForAPerson(), {
      now: NOW,
      held: new Set(),
      answerable: new Map(),
      answeredFromHere: new Set(),
      lastLookAnswered: { questions: true, decisions: true },
    })
    expect(queue?.count).toBe(2)
    expect(host.waitingOnAPerson()).toBe(queue?.count)
  })

  it('drops a request the moment its answer is written, not at the next read', () => {
    const pm = conversation('sess_pm', 'project-manager')
    aQuestionAPersonNowOwes(pm, 'req_answered')
    expect(host.waitingOnAPerson()).toBe(1)
    answered(pm, 'req_answered')
    expect(host.waitingOnAPerson()).toBe(0)
  })

  it('shares one reading of the queue with the window at one version, and reads again after a move', () => {
    const pm = conversation('sess_pm', 'project-manager')
    aQuestionAPersonNowOwes(pm, 'req_shared')
    const composed = inPart('workspaceReads', 'readWorkspaceComposed')
    host.readWorkspace()
    expect(host.waitingOnAPerson()).toBe(1)
    expect(composed).toHaveBeenCalledTimes(1)
    answered(pm, 'req_shared')
    expect(host.waitingOnAPerson()).toBe(0)
    expect(composed).toHaveBeenCalledTimes(2)
  })

  /** A walk of `count` rows; `unread` says one more could not be read. */
  const walkOf = (count: number, unread = 0) =>
    ({
      rows: Array.from({ length: count }, () => ({ askedBy: 'sess_a', holder: 'sess_a' })),
      ledgers: 1,
      rowsUnread: unread,
      walk: 'every-conversation-that-routed',
    }) as never
  /** The queue moved: main reads it again, past the quiet time between two bounces. */
  const readAgain = (): void => {
    signalClock += ATTENTION_SIGNAL_INTERVAL_MS
    ;(host as unknown as { moveThePersons(): void }).moveThePersons()
    host.tellTheWaitingCount()
  }
  const waitingSources = [
    [
      'to-dos',
      (read: () => never) => vi.spyOn(store, 'questionsAPersonMustAnswer').mockImplementation(read),
    ],
    [
      'incidents',
      (read: () => never) =>
        inPart('listingsAndWindowReads', 'readWorkIncidentsForAPerson').mockImplementation(read),
    ],
  ] as const

  // 892: what a short read left out is still known, so reading it again is not a new item.
  it.each(waitingSources)(
    'does not bounce again for one of the %s a short read left out',
    (_kind, answers) => {
      let walk = walkOf(1)
      answers(() => walk)
      host.tellTheWaitingCount()
      walk = walkOf(0, 1)
      readAgain()
      walk = walkOf(1)
      readAgain()
      expect(told).toEqual([1, 0, 1])
      expect(bounce).not.toHaveBeenCalled()
    },
  )

  it.each(waitingSources)(
    'still bounces for a new one of the %s read after a short read',
    (_kind, answers) => {
      let walk = walkOf(1)
      answers(() => walk)
      host.tellTheWaitingCount()
      walk = walkOf(0, 1)
      readAgain()
      walk = walkOf(2)
      readAgain()
      expect(bounce).toHaveBeenCalledTimes(1)
    },
  )

  it.each(waitingSources)(
    'forgets one of the %s a complete read no longer has, so the next one bounces',
    (_kind, answers) => {
      let walk = walkOf(2)
      answers(() => walk)
      host.tellTheWaitingCount()
      walk = walkOf(1, 1)
      readAgain()
      walk = walkOf(1)
      readAgain()
      expect(bounce).not.toHaveBeenCalled()
      walk = walkOf(2)
      readAgain()
      expect(bounce).toHaveBeenCalledTimes(1)
    },
  )

  // A row that can never be read keeps every read short.
  it.each(waitingSources)(
    'bounces for a new one of the %s while a row stays unreadable',
    (_kind, answers) => {
      let walk = walkOf(2, 1)
      answers(() => walk)
      host.tellTheWaitingCount()
      walk = walkOf(0, 1)
      readAgain()
      walk = walkOf(1, 1)
      readAgain()
      expect(bounce).toHaveBeenCalledTimes(1)
    },
  )

  it.each(waitingSources)(
    'bounces once for one of the %s that arrives during a short read',
    (_kind, answers) => {
      let walk = walkOf(1)
      answers(() => walk)
      host.tellTheWaitingCount()
      walk = walkOf(0, 1)
      readAgain()
      walk = walkOf(1, 1)
      readAgain()
      expect(bounce).toHaveBeenCalledTimes(1)
      walk = walkOf(2)
      readAgain()
      expect(bounce).toHaveBeenCalledTimes(1)
    },
  )

  // Card 1676: what can put something on the count, a turn's end included, is counted at once, even
  // right after another read. A turn's start and queued words can only take something off, so they
  // wait in a conversation that has nothing on it.
  const rowsAfterARead: readonly [string, 'at once' | 'later', TranscriptEvent][] = [
    ['a new question', 'at once', { type: 'request_routed', requestId: 'req_n', to: 'a-person' }],
    [
      'a person’s answer',
      'at once',
      { type: 'user_decision', requestId: 'req_n', outcome: 'allow' },
    ],
    ['a withdrawn question', 'at once', { type: 'question_withdrawn', requestId: 'req_n' }],
    ['a turn’s end', 'at once', { type: 'turn', state: 'completed' }],
    ['a failure', 'at once', { type: 'status', state: 'errored' }],
    ['a background level', 'at once', { type: 'background_work', running: [] }],
    ['a turn’s start', 'later', { type: 'user_turn', text: 'Fictional words.' }],
    ['a working status', 'later', { type: 'status', state: 'working' }],
    [
      'queued words',
      'later',
      { type: 'message_queued', messageId: 'held-1', text: 'Fictional words.' },
    ],
  ] as unknown as readonly [string, 'at once' | 'later', TranscriptEvent][]
  it.each(rowsAfterARead)('counts %s %s', async (_name, when, row) => {
    const pm = conversation('sess_pm', 'project-manager')
    append(pm, { type: 'user_turn', text: 'Fictional first words.' } as TranscriptEvent)
    host.tellTheWaitingCount()
    await aTurnOfTheLoop()
    const read = vi.spyOn(host, 'waitingOnAPerson')
    append(pm, row)
    await aTurnOfTheLoop()
    await aTurnOfTheLoop()
    expect(read).toHaveBeenCalledTimes(when === 'at once' ? 1 : 0)
  })

  const startsATurn = { type: 'user_turn', text: 'Fictional words.' } as TranscriptEvent
  const twoTurnsOfTheLoop = async (): Promise<void> => {
    await aTurnOfTheLoop()
    await aTurnOfTheLoop()
  }

  it.each(['holder', 'giver'] as const)(
    'counts a turn’s start at once in the %s of work on the count, so the next question still bounces',
    async (who) => {
      const pm = conversation('sess_pm', 'project-manager')
      const worker = conversation('sess_worker', 'worker')
      append(pm, startsATurn)
      let rows: unknown[] = [{ piece: 'work_f', holder: 'sess_else', giver: null, [who]: pm }]
      inPart('listingsAndWindowReads', 'readWorkIncidentsForAPerson').mockImplementation(
        () =>
          ({ rows, ledgers: 1, rowsUnread: 0, walk: 'every-conversation-that-routed' }) as never,
      )
      host.tellTheWaitingCount()
      expect(told).toEqual([1])

      signalClock += ATTENTION_SIGNAL_INTERVAL_MS
      rows = []
      append(pm, startsATurn)
      await twoTurnsOfTheLoop()
      expect(told).toEqual([1, 0])
      expect(bounce).not.toHaveBeenCalled()

      signalClock += ATTENTION_SIGNAL_INTERVAL_MS
      aDecisionOnlyAPersonCanMake(worker, 'req_next')
      await twoTurnsOfTheLoop()
      expect(told).toEqual([1, 0, 1])
      expect(bounce).toHaveBeenCalledTimes(1)
    },
  )

  it('counts a turn’s start at once while the last read was short', async () => {
    const pm = conversation('sess_pm', 'project-manager')
    append(pm, startsATurn)
    inPart('listingsAndWindowReads', 'readWorkIncidentsForAPerson').mockReturnValue({
      rows: [],
      ledgers: 1,
      rowsUnread: 1,
      walk: 'every-conversation-that-routed',
    } as never)
    host.tellTheWaitingCount()
    const read = vi.spyOn(host, 'waitingOnAPerson')
    append(pm, startsATurn)
    await twoTurnsOfTheLoop()
    expect(read).toHaveBeenCalledTimes(1)
  })

  it('reads nothing before its first tell, and the first tell reads what moved before it', async () => {
    const pm = conversation('sess_pm', 'project-manager')
    const read = vi.spyOn(host, 'waitingOnAPerson')
    aQuestionAPersonNowOwes(pm, 'req_early')
    await aTurnOfTheLoop()
    expect(read).not.toHaveBeenCalled()
    expect(told).toEqual([])
    host.tellTheWaitingCount()
    expect(read).toHaveBeenCalledTimes(1)
    expect(told).toEqual([1])
  })
})
