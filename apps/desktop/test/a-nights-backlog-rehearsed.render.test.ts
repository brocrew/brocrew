import { theParentAnswersWhichDatabase } from './helpers/the-parent-answers-which-database'
import { shown } from './helpers/rendered-markup.render.fixture'
import { callNewConversationGive } from './lib/give-fixture'
import { waitFor } from './lib/f093-host'
import { ProviderDouble } from './lib/provider-double'
import type { TranscriptEvent } from '../src/shared/conversation-events'
import { TASK_OUTCOMES } from '../src/shared/task-contracts'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { CHANNEL_REFUSALS } from '@brobot2/runtime'
import { FakeProviderSessions, type FakeSessionHandle } from '@brobot2/runtime/testing'
import type { Provider } from '@brobot2/shared'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createSSRApp, h } from 'vue'
import { renderToString } from 'vue/server-renderer'
import { openDatabase, type AppDatabase } from '../src/main/db/connection'
import { applyMigrations } from '../src/main/db/migrate'
import { createSessionStore, type SessionStore } from '../src/main/db/session-store'
import { agentToolsFor } from '../src/main/runtime/agent-tools'
import { RuntimeHost } from './helpers/giver-notice-host'
import PersonsQueue from '../src/renderer/src/components/PersonsQueue.vue'
import TranscriptView from '../src/renderer/src/components/TranscriptView.vue'
import { attentionQueue, type AttentionRequest } from '../src/renderer/src/lib/attention'
import { homeAttention } from '../src/renderer/src/lib/home-attention'
import {
  LOOK_EVERY_MS,
  personsQueueView,
  usePersonsQueue,
  type PersonsQueueKind,
  type PersonsQueueRow,
} from '../src/renderer/src/lib/persons-queue'
import { createSessionRecord, type SessionRecord } from '../src/renderer/src/lib/session-record'
import {
  applyEvent,
  createTranscript,
  type TranscriptItem,
} from '../src/renderer/src/lib/transcript'
import {
  whatThisAnswerDoes,
  type AttentionDecision,
} from '../src/renderer/src/lib/user-input-offer'
import { RAIL_PERMANENCES } from '../src/shared/refusals'
import { theOwnerOf } from '../src/shared/piece-called'
import { agentName, type CreatedSession } from '../src/shared/runtime-ipc'
import {
  RecordingSink,
  syntheticProviderHome,
  neutralHostDeps,
  fixtureLaunches,
} from './lib/host-fixture'
import { aRestartRow, CAUSES_A_LEDGER_WRITES } from './lib/causes-a-ledger-writes'

/**
 * 🔴 **463 · a night's backlog, rehearsed from the readers** (HO-024's second exit half).
 *
 * Plant a night of work and read it through the shipped SQLite readers, host projections and
 * renderer folds for the queue and transcripts.
 *
 * ⚠️ The provider is a double and every directory is temporary. No live app or provider is run.
 */

const here = dirname(fileURLToPath(import.meta.url))
const migrationsDir = join(here, '../src/main/db/migrations')
const FROM = 1_800_000_000_000
const TO = FROM + 12 * 60 * 60 * 1_000

const CRITERION_20 = {
  'a-question': {
    sessionId: 'sess_waiting_provider_question',
    chain: ['sess_waiting_provider_question', 'sess_waiting_parent', 'you'],
    work: [{ label: 'W40.13' }],
    effects: [
      'the agent is given “Current” as the answer',
      'the agent is given “Previous” as the answer',
      'declines; the agent is told nothing was answered',
    ],
  },
  'a-decision': {
    sessionId: 'sess_waiting_decisions',
    chain: ['sess_waiting_decisions', 'you'],
    work: [{ label: 'W40.10' }],
    // 🔴 **480 · all four narrow outcomes, in the source-derived offer order.** This rehearsal
    // pins the words its synthetic row renders.
    effects: [
      'This once.',
      'In this conversation: what the provider’s rule covers.',
      'Not this time.',
      // Its label says it all: Stop the agent.
      '',
    ],
  },
} as const satisfies Readonly<
  Record<
    PersonsQueueKind,
    {
      readonly sessionId: string
      readonly chain: readonly string[]
      readonly work: readonly { readonly label: string }[]
      readonly effects: readonly string[]
    }
  >
>

const REFUSAL_CASE = {
  permanent: { tool: 'give_work', rail: 'no-such-profile' },
  'until-a-person-changes-it': { tool: 'give_work', rail: 'spawning-disabled' },
  'while-this-holds': { tool: 'reply_to_parent', rail: 'summary-too-long' },
} as const satisfies Readonly<
  Record<(typeof RAIL_PERMANENCES)[number], { readonly tool: string; readonly rail: string }>
>

/** ⚑ **D-016 · the one giver of this night's planted work**, and the root it gives it from. */
const GIVER = { conversation: 'sess_brobot', root: 'work_brobot', label: 'W40' } as const

describe("463 · a night's backlog, rehearsed", () => {
  let userData: string
  let root: string
  let db: AppDatabase
  let store: SessionStore
  let host: RuntimeHost
  let clock: number
  let sessionCounter: number
  let handles: FakeSessionHandle[]
  let providerSessions: FakeProviderSessions
  let window: RecordingSink
  let ordinals: Map<string, number>

  const tick = (): number => clock++

  beforeEach(() => {
    userData = mkdtempSync(join(tmpdir(), 'brobot2-463-'))
    root = mkdtempSync(join(tmpdir(), 'brobot2-463-root-'))
    db = openDatabase(join(userData, 'brobot2.sqlite'))
    applyMigrations(db, migrationsDir)
    clock = FROM + 6 * 60 * 60 * 1_000
    sessionCounter = 0
    handles = []
    providerSessions = new FakeProviderSessions()
    ordinals = new Map()
    store = createSessionStore(db, tick)
    // ⛔ Construct before planting open work: the host's launch repair is itself an ending writer.
    host = new RuntimeHost({
      store,
      ...neutralHostDeps(() => userData),
      createRuntime: (provider: Provider) =>
        new ProviderDouble(provider, handles, providerSessions),
      prepareProviderHome: syntheticProviderHome(() => userData),
      ...fixtureLaunches(() => userData),
      newSessionId: () => `sess_live_${String(++sessionCounter)}`,
      now: tick,
    })
    window = new RecordingSink('webContents:463')
  })

  afterEach(async () => {
    usePersonsQueue().forget()
    await host.closeAll()
    db.close()
    rmSync(userData, { recursive: true, force: true })
    rmSync(root, { recursive: true, force: true })
    vi.restoreAllMocks()
  })

  const conversation = (id: string, provider: 'codex' | 'claude' = 'codex'): void => {
    store.create({
      id,
      provider,
      // A person's chain names the conversation's AGENT since `734` (R41), and the cwd basename
      // only where there is none. Give each synthetic conversation a distinct folder anyway, so a
      // non-empty-but-ambiguous "who" cannot satisfy criterion 20 on either arm.
      cwd: join(root, id),
      approvalMode: 'ask',
      profileId: `profile-${id}`,
    })
  }

  const at = (id: string, when: number, event: TranscriptEvent): void => {
    const ordinal = ordinals.get(id) ?? 0
    ordinals.set(id, ordinal + 1)
    store.append(id, ordinal, event, when)
  }

  /**
   * ⚑ **D-016 · every piece of this night is given by ONE giver, under its root** — `W40`, a root
   * number no conversation of this night is handed, so no label here names two pieces. ⚠️ The giver
   * holds no ledger of its own here: the owner's `work_given` is the row every reader folds.
   */
  const assign = (
    id: string,
    piece: string,
    number: number,
    title: string,
    when: number,
    messageId?: string,
  ): void => {
    at(id, when, {
      type: 'work_given',
      piece,
      label: `${GIVER.label}.${String(number)}`,
      parent: GIVER.root,
      givenBy: GIVER.conversation,
      title,
      brief: `work ${piece}`,
      ...(messageId === undefined ? {} : { messageId }),
    })
  }

  const renderQueue = (): Promise<string> =>
    renderToString(createSSRApp({ render: () => h(PersonsQueue as never, { floating: true }) }))

  const recordFromHistory = (sessionId: string): SessionRecord => {
    const history = host.latestHistory(sessionId)
    const record = createSessionRecord(sessionId)
    record.meta = {
      sessionId,
      provider: 'codex',
      cwd: join(root, sessionId),
      profileId: `profile-${sessionId}`,
    } as CreatedSession
    record.phase = 'open'
    for (const entry of history.entries) {
      applyEvent(record.control, entry.event, entry.at, entry.ordinal)
    }
    return record
  }

  const readTranscript = async (
    sessionId: string,
  ): Promise<{
    readonly history: ReturnType<RuntimeHost['latestHistory']>
    readonly html: string
    /**
     * ⚑ **`587` · the folded items, because the HTML stopped being the whole of the transcript.**
     * A settled tool row is now a member of a collapsed run and its receipt is rendered only when
     * somebody opens it — so a claim about what this app KEEPS has to be read off the item, and a
     * claim about what a closed transcript SHOWS has to be read off the HTML. They were one
     * assertion and they are two facts.
     */
    readonly items: readonly TranscriptItem[]
  }> => {
    const history = host.latestHistory(sessionId)
    const transcript = createTranscript()
    for (const entry of history.entries) {
      applyEvent(transcript, entry.event, entry.at, entry.ordinal)
    }
    const html = await renderToString(
      createSSRApp({
        render: () =>
          h(TranscriptView as never, {
            items: transcript.items,

            who: 'Codex',
            hasOlder: history.hasOlder,
            turnAligned: history.turnAligned,
          }),
      }),
    )
    return { history, html, items: transcript.items }
  }

  /** The production path for a parent agent to answer a worker’s question. */
  const plantAgentAnswer = async (): Promise<{
    pm: string
    worker: string
    requestId: string
    label: string
  }> => {
    const seeded = await host.createSession(
      {
        provider: 'claude',
        profileId: 'rumour-worker',
        approvalMode: 'ask',
        cwd: root,
      },
      window,
    )
    await host.close(seeded.sessionId, window)

    // Auto turns finish without inventing person-owned permission cards. The question still
    // travels to the parent; the worker’s decision records which agent answered.
    const opened = await host.createSession(
      {
        provider: 'claude',
        profileId: 'rumour-pm',
        approvalMode: 'auto',
        cwd: root,
      },
      window,
    )
    const given = await callNewConversationGive(
      agentToolsFor(host, opened.sessionId),
      'rumour-worker',
      'raise the question',
      'raise the question whose answer provenance is under test',
    )
    expect(given.outcome, JSON.stringify(given)).toBe('ok')
    const worker = given.agent as string
    await waitFor(
      () => store.events(worker).some(({ event }) => event.type === 'turn'),
      'the worker brief to finish before holding its answer turn',
    )
    const row = host.resumableSessions().find(({ sessionId }) => sessionId === worker)
    if (row === undefined) throw new Error('the worker must be resumable')
    const handle = handles.find(({ ref }) => ref.sessionId === row.ref.sessionId)
    if (handle === undefined) throw new Error('the worker must have a provider double')
    handle.holdNextTurn()
    const asked = { id: await theParentAnswersWhichDatabase(host, worker, opened.sessionId) }
    await waitFor(
      () =>
        store
          .events(worker)
          .some(
            ({ event }) =>
              event.type === 'user_turn' && event.answeredQuestion?.requestId === asked.id,
          ),
      'the worker to accept the answer without completing its turn',
    )
    expect(handle.status()).toBe('working')
    await waitFor(() => {
      const events = store.events(opened.sessionId)
      const reminder = events.findIndex(
        ({ event }) => event.type === 'user_turn' && event.appNotice === 'an-answer-is-still-owed',
      )
      return reminder >= 0 && events.slice(reminder + 1).some(({ event }) => event.type === 'turn')
    }, 'the specific parent reminder to finish')
    return { pm: opened.sessionId, worker, requestId: asked.id, label: given.label as string }
  }

  /** Plant every reader-derived population and every task/refusal ending before the first read. */
  const plantNight = (): void => {
    // Give each recorded task outcome its own conversation.
    for (const [index, outcome] of TASK_OUTCOMES.entries()) {
      const id = `sess_report_${outcome}`
      conversation(id)
      assign(id, `work_${outcome}`, index + 1, `the ${outcome} report`, FROM + 100 + index * 10)
      at(id, FROM + 101 + index * 10, {
        type: 'work_replied',
        piece: `work_${outcome}`,
        outcome,
        summary: `${outcome} report from the night`,
        resources: [],
      })
    }

    // Every non-terminal way work becomes stalled, plus the second terminal piece state.
    for (const [index, cause] of CAUSES_A_LEDGER_WRITES.entries()) {
      const id = `sess_stall_${cause}`
      const piece = `work_stall_${cause}`
      // ⚑ A provider that wakes its conversation when background work ends, for the cause that
      // needs one: a Codex turn's end over background work stalls the work there and then.
      conversation(id, cause === 'background_stopped' ? 'claude' : 'codex')
      const messageId = cause === 'message_never_sent' ? `msg_${cause}` : undefined
      const title = `operations work ${String(index + 1)}`
      assign(id, piece, index + 4, title, FROM + 1_000 + index * 10, messageId)
      const endingAt = FROM + 1_001 + index * 10
      switch (cause) {
        case 'turn_ended':
          at(id, endingAt, { type: 'turn', state: 'failed' })
          break
        case 'turn_interrupted':
          at(id, endingAt, { type: 'turn', state: 'interrupted' })
          break
        case 'app_restarted':
        case 'cut_off_in_a_row':
          at(id, endingAt, aRestartRow(piece, cause))
          break
        case 'message_never_sent':
          at(id, endingAt, {
            type: 'message_unqueued',
            messageId,
            reason: 'abandoned',
            text: `work ${piece}`,
          })
          break
        case 'could_not_be_reopened':
          // ⚑ D-017 · R10 — its provider no longer had it, and a new conversation took its place.
          at(id, endingAt, { type: 'replaced_by', sessionId: `sess_replacing_${cause}` })
          break
        case 'background_stopped':
          // ⚑ Its turn ended over background work, and its conversation's end took that work with it.
          at(id, endingAt, {
            type: 'background_work',
            running: [{ id: 'bg_stopped', description: 'a long build' }],
            source: 'test',
          })
          at(id, endingAt, { type: 'turn', state: 'completed' })
          at(id, endingAt, { type: 'status', state: 'ended' })
          break
        case 'provider_limited':
          // ⚑ F074 — its provider refused the turn for its usage limit, and the ending says so.
          at(id, endingAt, {
            type: 'turn',
            state: 'failed',
            limit: { provider: 'claude', window: 'five_hour', resetsAt: endingAt + 3_600_000 },
          })
          break
        case 'login_refused':
          // ⚑ F076 — its provider refused the turn on a login this Mac had moved on from.
          at(id, endingAt, { type: 'turn', state: 'failed', loginRefused: true })
          break
        case 'billing_refused':
          // Its provider would not bill the account of the key the turn ran on.
          at(id, endingAt, { type: 'turn', state: 'failed', billingRefused: true, onAKey: true })
          break
        default:
          cause satisfies never
      }
    }
    conversation('sess_withdrawn')
    assign('sess_withdrawn', 'work_withdrawn', 20, 'the work taken back', FROM + 1_100)
    at('sess_withdrawn', FROM + 1_101, {
      type: 'work_taken_back',
      piece: 'work_withdrawn',
      by: GIVER.conversation,
    })

    // Plant a refusal for every permanence.
    conversation('sess_refusals')
    for (const [index, permanence] of RAIL_PERMANENCES.entries()) {
      const refusal = REFUSAL_CASE[permanence]
      at('sess_refusals', FROM + 1_200 + index, {
        type: 'tool_refused',
        tool: refusal.tool,
        rail: refusal.rail,
        permanence,
        retryable: permanence === 'while-this-holds',
        remedy: null,
      })
    }

    // All five request shapes which never enter the question channel.
    conversation('sess_waiting_decisions')
    assign('sess_waiting_decisions', 'work_decisions', 10, 'run the tests', FROM + 1_900)
    at('sess_waiting_decisions', FROM + 2_050, {
      type: 'permission_request',
      id: 'req_decision_0',
      kind: 'command',
      action: 'Bash',
      detail: 'pnpm run test',
      scope: {
        paths: [],
        networkHosts: [],
        persistence: 'once',
        amendments: [],
        availableDecisions: ['allow', 'allow_for_session', 'deny', 'cancel'],
        underDisclosed: false,
      },
    })
    for (const [index, because] of CHANNEL_REFUSALS.entries()) {
      at('sess_waiting_decisions', FROM + 2_100 + index * 30, {
        type: 'request_routed',
        requestId: `req_decision_${String(index)}`,
        to: 'a-person',
        because,
        parent: 'sess_waiting_parent',
      })
    }

    // One app-authored question names one piece while its conversation holds two open pieces.
    conversation('sess_waiting_question')
    assign('sess_waiting_question', 'work_exact', 11, 'pick the database', FROM + 1_910)
    assign('sess_waiting_question', 'work_other', 12, 'the other work', FROM + 1_911)
    at('sess_waiting_question', FROM + 2_155, {
      type: 'question_asked',
      requestId: 'req_exact',
      piece: 'work_exact',
      label: 'W40.11',
      prompt: 'Which database?',
      questions: [
        {
          id: 'answer',
          prompt: 'Which database?',
          options: [{ label: 'Postgres' }, { label: 'SQLite' }],
        },
      ],
    })
    at('sess_waiting_question', FROM + 2_156, {
      type: 'request_routed',
      requestId: 'req_exact',
      to: 'the-parent',
      parent: 'sess_waiting_parent',
    })
    at('sess_waiting_question', FROM + 2_300, {
      type: 'request_escalated',
      requestId: 'req_exact',
    })

    // The provider-raised sibling supplies the real question card used for criterion 20.
    conversation('sess_waiting_provider_question')
    assign(
      'sess_waiting_provider_question',
      'work_provider_question',
      13,
      'pick the release',
      FROM + 1_912,
    )
    at('sess_waiting_provider_question', FROM + 2_160, {
      type: 'user_input_request',
      id: 'req_provider',
      prompt: 'Which release?',
      questions: [
        {
          id: 'release',
          prompt: 'Which release?',
          options: [{ label: 'Current' }, { label: 'Previous' }],
        },
      ],
    })
    at('sess_waiting_provider_question', FROM + 2_161, {
      type: 'request_routed',
      requestId: 'req_provider',
      to: 'the-parent',
      parent: 'sess_waiting_parent',
    })
    at('sess_waiting_provider_question', FROM + 2_301, {
      type: 'request_escalated',
      requestId: 'req_provider',
    })

    // Plant the tool call and answer as stored by Codex.
    conversation('sess_tool_answer')
    at('sess_tool_answer', FROM + 3_010, {
      type: 'tool_call',
      id: 'call_list_agents',
      name: 'brobot__list_agents',
      summary: 'list the agents',
    })
    at('sess_tool_answer', FROM + 3_011, {
      type: 'tool_result',
      id: 'call_list_agents',
      summary: 'sess_child · worker · blocked: schema mismatch',
      ok: true,
    })

    // `rowsUnread > 0` on the actual candidate walk, with good rows still landing beside it.
    const tornQueueOrdinal = ordinals.get('sess_waiting_decisions') ?? 0
    ordinals.set('sess_waiting_decisions', tornQueueOrdinal + 1)
    db.prepare(
      `INSERT INTO events (id, session_id, ordinal, type, payload, created_at, turn_id, generation)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      'ev_torn_queue',
      'sess_waiting_decisions',
      tornQueueOrdinal,
      'request_routed',
      '{"type":"request_rou',
      FROM + 2_500,
      null,
      0,
    )

    // A damaged ledger row for the transcript reader.
    conversation('sess_unreadable')
    db.prepare(
      `INSERT INTO events (id, session_id, ordinal, type, payload, created_at, turn_id, generation)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run('ev_torn_digest', 'sess_unreadable', 0, 'turn', '{"type":"tur', FROM + 3_100, null, 0)
  }

  it('reads the queue and the transcripts after a night of agent work', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const agentAnswer = await plantAgentAnswer()
    // Corrupt rows only after the real host path has answered; otherwise SQLite's JSON
    // extraction rejects the routing query before there is an answer to rehearse.
    plantNight()
    for (const outcome of TASK_OUTCOMES) {
      expect(store.piecesOwnedBy(`sess_report_${outcome}`)).toEqual([
        expect.objectContaining({ state: 'answered', outcome }),
      ])
    }
    for (const cause of CAUSES_A_LEDGER_WRITES) {
      expect(store.piecesOwnedBy(`sess_stall_${cause}`)).toEqual([
        expect.objectContaining({ state: 'stalled', stalledBecause: cause }),
      ])
    }
    expect(store.piecesOwnedBy('sess_withdrawn')).toEqual([
      expect.objectContaining({ state: 'withdrawn', outcome: null }),
    ])

    const durableAnswer = store
      .events(agentAnswer.worker)
      .find(
        ({ event }) => event.type === 'user_decision' && event.requestId === agentAnswer.requestId,
      )?.event
    expect(durableAnswer).toEqual({
      type: 'user_decision',
      requestId: agentAnswer.requestId,
      outcome: 'answered',
      // 🔴 **477 · the row this whole part was named for.** ⛔ `463`'s finding was that the
      // worker's question was answered by its own parent agent and *"no row anywhere in this app
      // records that"*. ⚑ This row records it, and it names the PM's conversation — built here
      // from what `give_work`'s caller was, not re-derived from the code under test.
      by: { who: 'an-agent', agent: agentAnswer.pm },
    })
    // ⛔ **The named absence, kept and re-aimed** (standing rule 4): `actor` was the spelling `465`
    // asked about and this row still does not carry it — the field is `by`, and asserting the WHOLE
    // value above is what makes that a measurement rather than a guess at a name.
    expect(durableAnswer).not.toHaveProperty('actor')

    // ── Second read: the one queue, from both readers ────────────────────────────────────────
    const questions = host.questionsForAPerson()
    const decisions = host.decisionsForAPerson()
    const queue = personsQueueView(questions, decisions, {
      held: new Set(),
      answerable: new Map(),
      now: TO,
      lastLookAnswered: { questions: true, decisions: true },
      answeredFromHere: new Set<string>(),
    })
    if (queue === null) throw new Error('the queue did not answer')

    expect(questions.rows).toHaveLength(2)
    expect(decisions.rows.map((one) => one.request.went.because).sort()).toEqual(
      [...CHANNEL_REFUSALS].sort(),
    )
    expect(queue.rows).toHaveLength(2 + CHANNEL_REFUSALS.length)
    expect(new Set(queue.rows.map((row) => row.kind))).toEqual(
      new Set<PersonsQueueKind>(['a-question', 'a-decision']),
    )
    expect(queue.rowsDropped).toBe(true)
    expect(queue.mayBeShort).toBe(true)
    expect(questions.rowsUnread).toBe(1)
    expect(decisions.rowsUnread).toBe(1)

    const takenOver: PersonsQueueRow[] = []
    const settled: { readonly row: PersonsQueueRow; readonly answer: AttentionDecision }[] = []
    const sharedQueue = usePersonsQueue()
    const initialWorld = {
      held: new Set<string>(),
      answerable: new Map<string, AttentionRequest>(),
      now: TO,
      lastLookAnswered: { questions: true, decisions: true },
      answeredFromHere: new Set<string>(),
    }
    sharedQueue.supply(questions, decisions, initialWorld, {
      travel: () => {},
      takeOver: (row) => takenOver.push(row),
      // ⚑ **557 · a door this fixture does not exercise** — the stalled-work band has its own suite.
      open: () => {},
      settle: (row, answer) => {
        settled.push({ row, answer })
        at(row.sessionId, TO - 20, {
          type: 'user_decision',
          requestId: row.requestId,
          outcome:
            answer.kind === 'permission'
              ? answer.decision.outcome
              : answer.kind === 'reject'
                ? 'rejected'
                : 'answered',
        })
      },
    })
    const shortQueueHtml = await renderQueue()
    expect(shortQueueHtml).toContain('data-cy="persons-queue-rows-dropped"')
    expect(shortQueueHtml).toContain('Couldn’t read all records. Some may be missing.')

    const times = queue.rows
      .map((row) => row.blockedSince)
      .filter((at): at is number => at !== null)
    expect(times).toEqual([...times].sort((left, right) => left - right))
    // The ordinary spawned/unowned shape exposes weak point 2: take over, THEN answer.
    const rowsOfKind = (kind: PersonsQueueKind) => queue.rows.filter((row) => row.kind === kind)
    expect(rowsOfKind('a-decision')).toHaveLength(CHANNEL_REFUSALS.length)
    expect(rowsOfKind('a-decision').every((row) => row.noAnswerHere === 'not-yours-yet')).toBe(true)
    // ⚑ **D-017 · R6 — no row draws the queue's answers before the take-over**, and the question THIS
    // APP raised (`req_exact`) is answered whoever holds the asker — the host finds it in the asker's
    // ledger and admits a person by whom it was asked of — ⚑ **UI-009 · on its own card**, which
    // carries its offer now.
    expect(queue.rows.every((row) => row.answers.length === 0)).toBe(true)
    expect(
      queue.rows.find((row) => row.requestId === 'req_exact')?.question?.offered?.options,
    ).toEqual(['Postgres', 'SQLite'])

    // Weak point 2, first act: the largest population offers takeover, not an answer.
    const decisionBefore = rowsOfKind('a-decision').find(
      (row) => row.requestId === 'req_decision_0',
    )
    if (decisionBefore === undefined) throw new Error('the permission decision is absent')
    sharedQueue.takeOver(decisionBefore)
    expect(takenOver.map((row) => row.key)).toEqual([decisionBefore.key])
    expect(
      sharedQueue.view.value?.rows.find((row) => row.key === decisionBefore.key)?.answers,
    ).toEqual([])

    // Second act: after takeover, the live cards are the sole source of the answers on the rows.
    const live = attentionQueue(
      [
        recordFromHistory('sess_waiting_provider_question'),
        recordFromHistory('sess_waiting_decisions'),
      ],
      () => 'waiting on you',
    )
    expect(new Set(live.map((row) => row.kind))).toEqual(
      new Set<AttentionRequest['kind']>(['question', 'permission']),
    )
    const liveWorld = {
      ...initialWorld,
      held: new Set(live.map((row) => row.sessionId)),
      answerable: new Map(live.map((row) => [row.key, row])),
    }
    sharedQueue.supply(questions, decisions, liveWorld, {
      travel: () => {},
      takeOver: (row) => takenOver.push(row),
      // ⚑ **557 · a door this fixture does not exercise** — the stalled-work band has its own suite.
      open: () => {},
      settle: (row, answer) => {
        settled.push({ row, answer })
        at(row.sessionId, TO - 20, {
          type: 'user_decision',
          requestId: row.requestId,
          outcome:
            answer.kind === 'permission'
              ? answer.decision.outcome
              : answer.kind === 'reject'
                ? 'rejected'
                : 'answered',
        })
      },
    })

    // Criterion 20, on one actual row of every kind after the takeover/resupply join.
    const answerableView = sharedQueue.view.value
    if (answerableView === null) throw new Error('the answerable queue did not render')
    const representative = {
      'a-question': answerableView.rows.find((row) => row.requestId === 'req_provider'),
      'a-decision': answerableView.rows.find((row) => row.requestId === 'req_decision_0'),
    } as const satisfies Readonly<Record<PersonsQueueKind, PersonsQueueRow | undefined>>
    // ⚑ **734 · the control's premise**: the parent has no identity, and the askers each have one.
    expect(store.identityOf('sess_waiting_parent')).toBeNull()
    for (const kind of ['a-question', 'a-decision'] as const) {
      expect(store.identityOf(CRITERION_20[kind].sessionId), kind).not.toBeNull()
    }
    for (const kind of ['a-question', 'a-decision'] as const) {
      const row = representative[kind]
      const expected = CRITERION_20[kind]
      expect(row?.sessionId).toBe(expected.sessionId)
      // 🔴 **734 · a conversation with an agent is named by it** (R41, `732` F-1) — the name this
      // app gave the identity, read off the roster. ⚑ One with NO agent keeps what it read before:
      // the question's hand-planted parent, which has no folder either, so its id (the control).
      const drawnAs = (id: string): string => {
        if (id === 'you') return id
        const identity = store.identityOf(id)
        return identity === null ? id : agentName(identity.profileSlug, store.agentIdentities())
      }
      expect(row?.chain.map(({ name }) => name)).toEqual(expected.chain.map(drawnAs))
      expect(row?.chain.map(({ you }) => you)).toEqual(expected.chain.map((name) => name === 'you'))
      // This is exact open-work CONTEXT, not an asserted request→task edge; the negative below is
      // the distinction criterion 20 needs the rehearsal to preserve.
      // ⚑ D-016 · the asker's ROOT first — the work a person gave it — then its open pieces.
      const root = store.rootOf(expected.sessionId)
      expect(root, kind).not.toBeNull()
      expect(row?.work).toEqual([{ label: root?.label }, ...expected.work])
      expect(row?.noAnswerHere).toBeNull()
      expect(row?.answers.map(whatThisAnswerDoes)).toEqual(expected.effects)
    }

    // None of the representative request event families carries a task edge. Their one task
    // only makes the all-open-work context look exact; it cannot establish what the request is about.
    const representativeRequestTypes = new Set([
      'user_input_request',
      'permission_request',
      'request_routed',
    ])
    for (const { sessionId } of Object.values(CRITERION_20)) {
      const requestEvents = store
        .events(sessionId)
        .map(({ event }) => event)
        .filter((event) => representativeRequestTypes.has(event.type))
      expect(requestEvents.length).toBeGreaterThan(0)
      expect(requestEvents.some((event) => 'piece' in event)).toBe(false)
    }

    const exact = questions.rows.find((row) => row.request.requestId === 'req_exact')
    const exactAsk = store
      .events('sess_waiting_question')
      .map(({ event }) => event)
      .find((event) => event.type === 'question_asked' && event.requestId === 'req_exact')
    expect(exactAsk?.type === 'question_asked' ? exactAsk.piece : undefined).toBe('work_exact')
    // ⛔ The reader discards that edge and returns its root and both open pieces, so the UI says
    // it is unrecorded.
    expect(exact?.work.map((work) => work.label)).toEqual([
      store.rootOf('sess_waiting_question')?.label,
      'W40.11',
      'W40.12',
    ])
    const answerableHtml = await renderQueue()
    expect(answerableHtml).toMatch(/W40\.11(?!\d)/)
    // ⚑ **UI-009 (F052) · the question's card names the piece it is about and not the asker's other
    // open work** — *"that conversation is working on …"* was one of the sentences that explained
    // the machinery.
    expect(answerableHtml).not.toMatch(/W40\.12(?!\d)/)
    expect(answerableHtml).toContain('No related task is recorded')
    // ⚑ **UI-009 · the effect under each answer is a decision's** — on a question the label is the
    // answer, and *"the agent is given … as the answer"* said it twice.
    for (const effect of CRITERION_20['a-decision'].effects) {
      expect(answerableHtml).toContain(effect)
    }
    for (const effect of CRITERION_20['a-question'].effects) {
      expect(answerableHtml).not.toContain(effect)
    }
    const transcriptQuestions = [
      {
        part: 'operations',
        question: 'Which refusal permanence and which task-ending cause applied?',
        sessions: [
          'sess_refusals',
          ...CAUSES_A_LEDGER_WRITES.map((cause) => `sess_stall_${cause}`),
          'sess_withdrawn',
        ],
      },
      {
        part: 'waiting',
        question: 'Which five person-only request kinds and exact task were involved?',
        sessions: ['sess_waiting_decisions', 'sess_waiting_question'],
      },
      {
        part: 'tools',
        question: 'What prose did the Codex list_agents tool answer, and what was structured?',
        sessions: ['sess_tool_answer'],
      },
      {
        part: 'unreadable',
        question: 'What happened in the ledger row that could not be parsed?',
        sessions: ['sess_unreadable'],
      },
      {
        part: 'rumour',
        question: 'Which exact conversation answered it?',
        sessions: [agentAnswer.worker],
      },
    ]
    const transcripts = new Map<string, Awaited<ReturnType<typeof readTranscript>>>()
    for (const forced of transcriptQuestions) {
      expect(forced.question.length).toBeGreaterThan(0)
      for (const sessionId of forced.sessions) {
        const read = await readTranscript(sessionId)
        transcripts.set(sessionId, read)
      }
    }
    expect(transcripts.get('sess_refusals')?.history.entries).toHaveLength(RAIL_PERMANENCES.length)
    expect(transcripts.get('sess_refusals')?.html).toContain('Work not given')
    expect(transcripts.get('sess_refusals')?.html).toContain('Reply not sent')
    expect(transcripts.get('sess_stall_turn_ended')?.html).toContain('turn failed')
    expect(transcripts.get('sess_stall_turn_interrupted')?.html).toContain('turn interrupted')
    expect(transcripts.get('sess_stall_message_never_sent')?.html).toContain('not sent')
    // These endings are durable and still transcript-silent, so even manual lookup only partly
    // answers the operations question. ⚑ D-016 · a taking back is one of them: `work_taken_back`
    // draws nothing, and what the owner is told is the notice turn the host sends, not this row.
    for (const id of ['sess_stall_app_restarted', 'sess_withdrawn']) {
      expect(transcripts.get(id)?.history.entries.length).toBeGreaterThan(0)
      expect(transcripts.get(id)?.html).toContain('data-cy="transcript-empty"')
    }
    const decisionTranscript = transcripts.get('sess_waiting_decisions')
    const decisionWords = shown(decisionTranscript!.html).replace(/<[^>]+>/g, ' ')
    expect(
      decisionTranscript?.history.entries.filter(
        ({ event }) => event.type === 'request_routed' && event.to === 'a-person',
      ),
    ).toHaveLength(CHANNEL_REFUSALS.length)
    for (const because of CHANNEL_REFUSALS) {
      expect(
        decisionTranscript?.history.entries.some(
          ({ event }) =>
            event.type === 'request_routed' && event.to === 'a-person' && event.because === because,
        ),
      ).toBe(true)
      expect(decisionWords).not.toContain(because)
    }
    // ⛔ **The summary is what this app KEEPS, and the item is where it is kept** (587). The tool
    // row's receipt used to be in the rendered HTML with `display: none` over it; a collapsed run
    // renders one panel at a time and does not render a closed one at all.
    const answered = transcripts.get('sess_tool_answer')
    expect(
      answered?.items.some(
        (item) => item.kind === 'tool' && item.result?.summary.includes('blocked: schema mismatch'),
      ),
      'the summary is no longer carried on the row at all',
    ).toBe(true)
    // ⚠️ **And the row is on screen** — a run that drew nothing would pass the line above and hide
    // the whole call from a reader.
    expect(answered?.html).toContain('data-cy="tool-run"')
    expect(answered?.html).toContain('list_agents')
    expect(
      transcripts
        .get('sess_tool_answer')
        ?.history.entries.some(({ event }) => 'structured' in event),
    ).toBe(false)
    // The exact edge exists in the handed history and is still absent from the normal transcript.
    expect(
      transcripts
        .get('sess_waiting_question')
        ?.history.entries.some(
          ({ event }) => event.type === 'question_asked' && event.piece === 'work_exact',
        ),
    ).toBe(true)
    expect(transcripts.get('sess_waiting_question')?.html).not.toContain('work_exact')
    expect(transcripts.get('sess_unreadable')?.history.entries).toEqual([])
    expect(transcripts.get('sess_unreadable')?.html).toContain('data-cy="transcript-empty"')
    expect(
      transcripts
        .get(agentAnswer.worker)
        ?.history.entries.some(({ event }) => event.type === 'user_decision'),
    ).toBe(true)
    // ⚑ **D-016 · the worker's brief is a turn now, and the double ECHOES what it was handed** —
    // D-011's direction line, which names the giver's conversation: by the piece it owns since
    // D-016 · commit 7 (R3), and by its id only when it holds none. Those are the provider's own
    // words, not a row this app draws about who answered: every place the page names the PM is
    // inside them, and nothing else on it does — by its work or by its id.
    const rumourRead = transcripts.get(agentAnswer.worker)
    const pmNamed = store.workThatNames(agentAnswer.pm)
    expect(pmNamed, 'the premise: the PM owns work that names it').not.toBeNull()
    const byItsWork = theOwnerOf(pmNamed!)
    const naming = (text: string, name: string): number => text.split(name).length - 1
    const echoed = (name: string): number =>
      (rumourRead?.items ?? []).reduce(
        (sum, item) => sum + (item.kind === 'assistant' ? naming(item.text, name) : 0),
        0,
      )
    expect(echoed(byItsWork), 'the premise: the double echoed the framed brief').toBeGreaterThan(0)
    // Work-label buttons split the markup, not the words a person reads.
    const renderedText = (html: string): string => html.replace(/<[^>]*>/g, '')
    expect(renderedText('the owner of <button>W2</button>')).toBe('the owner of W2')
    expect(rumourRead?.html).toContain('data-brocrew-target="W2"')
    for (const name of [byItsWork, agentAnswer.pm]) {
      expect(naming(renderedText(rumourRead?.html ?? ''), name), name).toBe(echoed(name))
    }

    // Weak point 1: press the pure queue seam on one real derived row of every kind. The injected
    // door writes the same durable ENDINGS, so this measures reader/projection refolds and the
    // pressed surface's lag. It deliberately does NOT claim to exercise RuntimeScreen's IPC door.
    const pressed = Object.values(representative).filter(
      (row): row is PersonsQueueRow => row !== undefined,
    )
    for (const row of pressed) sharedQueue.settle(row, row.answers[0]!)
    expect(settled.map(({ row }) => row.key)).toEqual(pressed.map((row) => row.key))
    const closedKeys = new Set(pressed.map((row) => row.key))
    const sourceAfterPress = personsQueueView(
      host.questionsForAPerson(),
      host.decisionsForAPerson(),
      liveWorld,
    )
    expect(sourceAfterPress?.rows.some((row) => closedKeys.has(row.key))).toBe(false)
    const liveAfterPress = attentionQueue(
      [
        recordFromHistory('sess_waiting_provider_question'),
        recordFromHistory('sess_waiting_decisions'),
      ],
      () => 'waiting on you',
    )
    expect(liveAfterPress.some((row) => closedKeys.has(row.key))).toBe(false)
    // The surface that was pressed still holds the old read until the next look supplies it.
    expect(sharedQueue.view.value?.rows.filter((row) => closedKeys.has(row.key))).toHaveLength(
      pressed.length,
    )
    expect(LOOK_EVERY_MS).toBe(5_000)
    const afterQuestions = host.questionsForAPerson()
    const afterDecisions = host.decisionsForAPerson()
    sharedQueue.supply(afterQuestions, afterDecisions, liveWorld, {
      travel: () => {},
      takeOver: () => {},
      open: () => {},
      settle: () => {},
    })
    expect(sharedQueue.view.value?.rows.some((row) => closedKeys.has(row.key))).toBe(false)

    // Finish the remaining synthetic cards through their one durable ending, then refold all lists.
    for (const row of sharedQueue.view.value?.rows ?? []) {
      at(row.sessionId, TO - 10, {
        type: 'user_decision',
        requestId: row.requestId,
        outcome: row.kind === 'a-question' ? 'answered' : 'deny',
      })
    }
    const fresh = personsQueueView(
      host.questionsForAPerson(),
      host.decisionsForAPerson(),
      initialWorld,
    )
    expect(fresh?.rows).toEqual([])
    // The torn row remains real even after every readable obligation has ended.
    expect(fresh?.rowsDropped).toBe(true)
    expect(
      homeAttention({
        requests: [],
        onlyYou: fresh?.count ?? 0,
        unread: fresh?.mayBeShort ?? true,
      }),
    ).toMatchObject({ total: 0, unread: true, quiet: false, stat: 'Not known' })

    // 🔴 **Weak point 3, isolated — `468` closed it, and D-016 took its subject away** (the demo
    // seed's placeholder rows). ⚑ What stays is the rule under it: nothing waiting is quiet…
    const quiet = homeAttention({ requests: [], onlyYou: 0, unread: false })
    const unreadOnly = homeAttention({ requests: [], onlyYou: 0, unread: true })
    expect(quiet.quiet).toBe(true)
    // ⚠️ **…and a hole in a READ still forbids it** — `086`'s rule is about not knowing.
    expect(unreadOnly.total).toBe(0)
    expect(unreadOnly.quiet).toBe(false)
  })
})
