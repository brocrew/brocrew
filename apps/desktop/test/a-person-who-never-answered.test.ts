import { theParentAnswersWhichDatabase } from './helpers/the-parent-answers-which-database'
import type { TranscriptEvent } from '../src/shared/conversation-events'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { FakeProviderSessions, type FakeSessionHandle } from '@brobot2/runtime/testing'
import type { Provider } from '@brobot2/shared'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { waitFor } from './lib/f093-host'
import { ProviderDouble } from './lib/provider-double'
import { openDatabase, type AppDatabase } from '../src/main/db/connection'
import { applyMigrations } from '../src/main/db/migrate'
import { createSessionStore, type SessionStore } from '../src/main/db/session-store'
import { agentToolsFor } from '../src/main/runtime/agent-tools'
import { RuntimeHost } from './helpers/test-host'
import {
  RecordingSink,
  syntheticProviderHome,
  neutralHostDeps,
  migrationsFolder as migrationsDir,
  fixtureLaunches,
} from './lib/host-fixture'
import { callOn } from './helpers/call-tool'

const HOUR = 3_600_000
const FROM = 1_800_000_000_000
const TO = FROM + 12 * HOUR
/** Comfortably inside the window, and on neither boundary. */
const INSIDE = FROM + 6 * HOUR
const INSIDE_NEXT = TO + 6 * HOUR

/** A window sink: `aPersonIsBehindIt` is what the person's answer door reads (`340`). */

describe('465 · a person who never answered', () => {
  let userData: string
  let root: string
  let db: AppDatabase
  let store: SessionStore
  let host: RuntimeHost
  let clock: number
  let counter: number
  let handles: FakeSessionHandle[]
  let window: RecordingSink

  const tick = (): number => clock++

  beforeEach(() => {
    userData = mkdtempSync(join(tmpdir(), 'brobot2-465-'))
    root = mkdtempSync(join(tmpdir(), 'brobot2-465-root-'))
    db = openDatabase(join(userData, 'brobot2.sqlite'))
    applyMigrations(db, migrationsDir)
    clock = INSIDE
    counter = 0
    handles = []
    const sessions = new FakeProviderSessions()
    store = createSessionStore(db, tick)
    host = new RuntimeHost({
      store,
      ...neutralHostDeps(() => userData),
      createRuntime: (provider: Provider) => new ProviderDouble(provider, handles, sessions),
      prepareProviderHome: syntheticProviderHome(() => userData),
      ...fixtureLaunches(() => userData),
      newSessionId: () => `sess_live_${String(++counter)}`,
      now: tick,
    })
    window = new RecordingSink('webContents:465')
  })

  afterEach(async () => {
    await host.closeAll()
    db.close()
    rmSync(userData, { recursive: true, force: true })
    rmSync(root, { recursive: true, force: true })
  })

  const answerRowOf = (sessionId: string): Record<string, unknown> => {
    const row = store.events(sessionId).find(({ event }) => event.type === 'user_decision')?.event
    if (row === undefined) throw new Error(`no user_decision in ${sessionId}`)
    return row as unknown as Record<string, unknown>
  }

  /** The PERSON's door: a provider card, answered by the window that owns the conversation. */
  const answeredByAPerson = async (): Promise<{ sessionId: string; requestId: string }> => {
    const opened = await host.createSession(
      {
        provider: 'claude',
        profileId: 'person-side',
        approvalMode: 'ask',
        cwd: root,
      },
      window,
    )
    const handle = handles.at(-1)
    if (handle === undefined) throw new Error('the conversation received no provider handle')
    const asked = handle.simulateUserInput('Which database?', ['Postgres', 'SQLite'])
    const taken = await host.respondUserInput(
      opened.sessionId,
      asked.id,
      { kind: 'answer', answers: { q0: ['Postgres'] } },
      window,
    )
    expect(taken, JSON.stringify(taken)).toEqual({ outcome: 'taken' })
    await expect(asked.answered).resolves.toMatchObject({ kind: 'answer' })
    return { sessionId: opened.sessionId, requestId: asked.id }
  }

  /**
   * The AGENT's door: a started worker's routed question, answered by its parent (`463`'s path). ⚑
   * D-016 · the parent starts it with a give, and the brief is the worker's first turn.
   */
  const answeredByAnAgent = async (): Promise<{
    sessionId: string
    requestId: string
    /** ⚑ **477** — the conversation the row must now name, so §1 compares against a value it built. */
    parentSessionId: string
  }> => {
    const seeded = await host.createSession(
      {
        provider: 'claude',
        profileId: 'agent-side-worker',
        approvalMode: 'ask',
        cwd: root,
      },
      window,
    )
    await host.close(seeded.sessionId, window)
    const parent = await host.createSession(
      {
        provider: 'claude',
        profileId: 'agent-side-parent',
        approvalMode: 'ask',
        cwd: root,
      },
      window,
    )
    const spawned = await callOn(agentToolsFor(host, parent.sessionId), 'give_work', {
      to: 'new',
      conversation_title: 'the question under test',
      definition_of_done: 'The requested result and its checks are recorded.',
      profile: 'agent-side-worker',
      title: 'the question under test',
      brief: 'raise the question whose answer provenance is under test',
    })
    expect(spawned.outcome, JSON.stringify(spawned)).toBe('ok')
    const worker = spawned.agent as string
    const asked = { id: await theParentAnswersWhichDatabase(host, worker, parent.sessionId) }
    return { sessionId: worker, requestId: asked.id, parentSessionId: parent.sessionId }
  }

  // ───────────────────────────────────────────────────────────────────────────────────────────
  // §1 · two doors, one row — and since `477` the row says which door
  // ───────────────────────────────────────────────────────────────────────────────────────────

  it('🔴 the two production answer doors write different actors', async () => {
    const person = await answeredByAPerson()
    clock = INSIDE_NEXT
    const agent = await answeredByAnAgent()

    // ⛔ **The keys, enumerated — not `toHaveProperty('by')`.** A named absence is only as strong as
    // its search shape (standing rule 4), and the same is true of a named presence: this asserts
    // the WHOLE key set, so a row that grew `by` and also grew something nobody decided about is a
    // failure rather than a pass.
    //
    // 🔴 **`477` · this assertion is `465`'s, inverted by the fix it asked for.** It used to read
    // `['outcome','requestId','type']` and then assert the agent's row had the SAME keys — *"byte-
    // identical apart from the id a provider minted… the ledger cannot tell you which."* ⚑ The
    // keys are the same on both rows again; what changed is that the VALUE of `by` differs, which
    // is the whole of HO-029 §2.1.
    expect(Object.keys(answerRowOf(person.sessionId)).sort()).toEqual([
      'by',
      'outcome',
      'requestId',
      'type',
    ])
    expect(answerRowOf(person.sessionId)).toEqual({
      type: 'user_decision',
      requestId: person.requestId,
      outcome: 'answered',
      // ⛔ **`a-person` and NOT a name.** This app has no person identity; what
      // `RuntimeHost.requireToAnswer` proved is that the surface this card was shown on declares a
      // person behind it and that this caller is that surface.
      by: { who: 'a-person' },
    })
    expect(Object.keys(answerRowOf(agent.sessionId)).sort()).toEqual(
      Object.keys(answerRowOf(person.sessionId)).sort(),
    )
    expect(answerRowOf(agent.sessionId)).toEqual({
      type: 'user_decision',
      requestId: agent.requestId,
      outcome: 'answered',
      // ⛔ **The answering conversation's SESSION id**, not its `agent:` caller id — built here
      // from what `give_work` returned rather than re-derived, so the assertion cannot agree with
      // the code by copying it.
      by: { who: 'an-agent', agent: agent.parentSessionId },
    })
    // 🔴 **The property `463` measured, now true the other way**: the two doors disagree, in the
    // ledger, about who answered — which is the only thing that lets a sentence say it.
    expect(answerRowOf(agent.sessionId)['by']).not.toEqual(answerRowOf(person.sessionId)['by'])
  })

  it('⛔ a question to a named agent is not a request only a person can settle', async () => {
    const seeded = await host.createSession(
      {
        provider: 'claude',
        profileId: 'peer-refused',
        approvalMode: 'ask',
        cwd: root,
      },
      window,
    )
    await host.close(seeded.sessionId, window)
    const asker = await host.createSession(
      {
        provider: 'claude',
        profileId: 'peer-asker',
        approvalMode: 'ask',
        cwd: root,
      },
      window,
    )
    const askerTools = agentToolsFor(host, asker.sessionId)
    const spawned = await callOn(askerTools, 'give_work', {
      to: 'new',
      conversation_title: 'hold a card',
      definition_of_done: 'The requested result and its checks are recorded.',
      profile: 'peer-refused',
      title: 'hold a card',
      brief: 'hold a card only a person can settle',
    })
    expect(spawned.outcome, JSON.stringify(spawned)).toBe('ok')
    const child = spawned.agent as string
    const childHandle = handles.at(-1)
    if (childHandle === undefined) throw new Error('the spawned agent received no provider handle')
    const eventsOf = (sessionId: string): TranscriptEvent[] =>
      store.events(sessionId).map(({ event }) => event)
    const routingIn = (sessionId: string, requestId: string): TranscriptEvent | undefined =>
      eventsOf(sessionId).find(
        (event) => event.type === 'request_routed' && event.requestId === requestId,
      )

    // ⚑ **The control** — a permission the spawned agent's provider raises, which the channel
    // refuses by name.
    void childHandle.simulatePermission('perm_peer', {
      action: 'Bash',
      detail: 'run: ls',
      availableDecisions: ['allow', 'deny'],
    })
    await waitFor(
      () => routingIn(child, 'perm_peer') !== undefined,
      'the permission to be refused the channel',
    )
    expect(routingIn(child, 'perm_peer')).toMatchObject({ because: 'a-permission-decision' })
    // ⚑ **D-016 · and the give's brief is that agent's first turn**, which in `ask` parks on its
    // OWN card — a permission the channel refuses the same way, so it is a second request of the
    // same reason, from a row that earns it.
    await waitFor(
      () =>
        eventsOf(child).filter(
          (event) =>
            event.type === 'request_routed' &&
            event.requestId !== 'perm_peer' &&
            event.because === 'a-permission-decision',
        ).length === 1,
      'the brief’s own card to be refused the channel',
    )

    // ⚑ **The one asked** — a conversation a person opened from a window.
    const named = await host.createSession(
      {
        provider: 'claude',
        profileId: 'peer-named',
        approvalMode: 'ask',
        cwd: root,
      },
      window,
    )

    // ⚑ **The subject** — the asker asks that agent by name, through D-009's door.
    const question = await callOn(askerTools, 'ask_question', {
      who_answers: 'an-agent',
      agent: named.sessionId,
      question: 'which schema do you use?',
    })
    expect(question.outcome, JSON.stringify(question)).toBe('ok')
    const id = question.question as string
    // ⛔ **The premise, off the ledger**: the routing names the agent and carries no refusal.
    const routedAt = store
      .events(asker.sessionId)
      .find(({ event }) => event.type === 'request_routed' && event.requestId === id)?.ordinal
    expect(routingIn(asker.sessionId, id)).toEqual({
      type: 'request_routed',
      requestId: id,
      to: 'an-agent',
      parent: named.sessionId,
      originalOpening: JSON.stringify([
        asker.sessionId,
        store.theActiveGeneration(asker.sessionId),
        routedAt,
      ]),
    })
    // ⛔ **Settled before it is read**: the question reached the one asked, started its turn, and
    // that turn parked on its own card in the person's window. ⚠️ It had no turn before this one,
    // so its only card is this turn's.
    await waitFor(
      () =>
        eventsOf(named.sessionId).some(
          (event) =>
            (event.type === 'user_turn' || event.type === 'message_queued') &&
            event.text.includes(id),
        ) &&
        window.messages.some(
          (message) =>
            message.sessionId === named.sessionId && message.event.type === 'permission_request',
        ),
      'the question to start the named agent’s turn, and its card to reach the person’s window',
    )
    // ⚑ **D-017 · R19 — that card is written down as a PERSON's**: the one asked is a conversation
    // nobody spawned, so its card has no channel and is a person's, with its reason and no parent.
    // ⛔ It is the one asked's own card and not the question: the question is routed to the AGENT.
    const card = window.messages.find(
      (message) =>
        message.sessionId === named.sessionId && message.event.type === 'permission_request',
    )?.event
    if (card === undefined || card.type !== 'permission_request') throw new Error('no card')
    await waitFor(
      () => routingIn(named.sessionId, card.id) !== undefined,
      'the routing of the named agent’s own card',
    )
    expect(eventsOf(named.sessionId).filter((event) => event.type === 'request_routed')).toEqual([
      {
        type: 'request_routed',
        requestId: card.id,
        to: 'a-person',
        because: 'a-permission-decision',
      },
    ])
  })
})
