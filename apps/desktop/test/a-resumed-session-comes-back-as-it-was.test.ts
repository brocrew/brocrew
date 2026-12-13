import {
  hostsOverAScratchDatabase,
  oneRuntimePerProvider,
} from './lib/hosts-over-a-scratch-database'
import { beforeEach, describe, expect, it } from 'vitest'
import { type AgentRuntime } from '@brobot2/runtime'
import { FakeRuntime } from '@brobot2/runtime/testing'
import { type AppDatabase } from '../src/main/db/connection'
import { type SessionStore } from '../src/main/db/session-store'
import type { ModelLinkReader, UnrecordedLaunch } from '../src/main/database/session-models'
import { DEFAULT_PROFILE_ID } from '../src/main/profiles'
import type { TestHostDeps as RuntimeHostDeps } from './helpers/test-host'
import { RecordingSink, typedTurn, waitFor } from './helpers/session-persistence-fixture'

/**
 * Resuming a recorded session. Split from `session-persistence.test.ts` with every test name unchanged.
 */

/**
 * Reopening a recorded session. The danger here is a resume that looks like a resume
 * but is really a fresh session wearing an old name — so these pin the things that
 * would make it one: the mode it comes back with, the ledger it continues, and what
 * happens when the provider cannot find the conversation at all.
 */
describe('resume', () => {
  let db: AppDatabase
  let store: SessionStore
  let sink: RecordingSink
  /**
   * One runtime per provider, SHARED across hosts. A relaunched app gets a new host,
   * but the provider's own conversation state is on disk and outlives us — and the
   * Fake models that faithfully by refusing to resume a ref it never issued (034).
   */
  let runtimes: Map<string, FakeRuntime>

  const scratch = hostsOverAScratchDatabase('brobot2-resume-')
  const buildHost = (overrides: Partial<RuntimeHostDeps> = {}) =>
    scratch.host({
      createRuntime: oneRuntimePerProvider(() => runtimes),
      ...overrides,
    })

  beforeEach(() => {
    db = scratch.db
    store = scratch.store
    runtimes = new Map()
    sink = new RecordingSink()
  })

  /** Run a session to the point where it is recorded and resumable, then close it. */
  let recorded = 0
  async function recordASession(
    approvalMode: 'ask' | 'auto' = 'ask',
    reasoningEffort?: 'low' | 'medium' | 'high',
    model = 'fake-codex-a',
    planMode?: boolean,
  ) {
    const nth = ++recorded
    const host = buildHost({ newSessionId: () => `sess_${nth}` })
    const created = await host.createSession(
      {
        provider: 'codex',
        connectionId: 'codex:sign-in',
        approvalMode,
        ...(reasoningEffort ? { reasoningEffort } : {}),
        model,
        ...(planMode !== undefined ? { planMode } : {}),
      },
      sink,
    )
    // ⚠️ **Counted FROM HERE, not `some(…)` over the whole sink** (186). `sink` is shared across
    // every session a test records, so a wait for "a card exists" was satisfied by the PREVIOUS
    // session's card the moment a test recorded two — the second recording then answered a request
    // that had not been raised yet and passed on the first one's timing.
    const from = sink.messages.length
    const seen = (type: string): boolean =>
      sink.messages.slice(from).some((m) => m.event.type === type)

    await host.send(created.sessionId, 'hello', sink)
    if (approvalMode === 'auto') {
      // ⛔ **An unattended session is asked nothing, so there is no card to answer** (186). This used
      // to wait for one anyway and got it, because the Fake raised a card in every mode — which is
      // the contradiction 182 H4 names, and it meant the yolo half of every setting-survives-a-quit
      // test was recorded through a prompt yolo would never have produced.
      await waitFor(() => seen('turn'), 'the unattended turn to finish')
    } else {
      await waitFor(() => seen('permission_request'), 'the first turn')
      // `turn_1_perm`: each recording is a fresh host and a fresh session, so its turn counter is 1.
      await host.respondPermission(created.sessionId, 'turn_1_perm', { outcome: 'allow' }, sink)
      await waitFor(() => seen('turn'), 'the turn to finish')
    }
    await host.close(created.sessionId, sink)
    return { created, before: [...sink.messages] }
  }

  it('hands back the transcript the session had before', async () => {
    const { created, before } = await recordASession()

    // A brand-new host, as if the app had been quit and relaunched.
    const relaunched = buildHost()
    const resumed = await relaunched.resumeSession(created.sessionId, new RecordingSink())

    expect(resumed.sessionId).toBe(created.sessionId)
    expect(resumed.history.entries.map((h) => h.event.type)).toEqual(
      before.map((m) => m.event.type),
    )
    expect(resumed.history.entries.map((h) => h.ordinal)).toEqual(before.map((m) => m.ordinal))
    // Including our side of it — the half no provider reports back: what we said…
    // ⚑ **F093 · R2** — `sent`, the whole text the provider was handed, set aside: it is kept too.
    expect(
      resumed.history.entries
        .map((h) => h.event)
        .filter((e) => e.type === 'user_turn')
        .map(({ sent, ...row }) => (void sent, row)),
    ).toEqual([typedTurn('hello')])
    // …and which button we pressed, so an allowed card does not come back looking unanswered.
    expect(
      resumed.history.entries.map((h) => h.event).filter((e) => e.type === 'user_decision'),
      // ⚑ **477 · the answer was taken through the window that owns this conversation**, so the
      // replayed row names one — and a resume hands back what was written rather than a shape this
      // build would produce today.
    ).toEqual([
      {
        type: 'user_decision',
        requestId: 'turn_1_perm',
        outcome: 'allow',
        by: { who: 'a-person' },
      },
    ])
    await relaunched.closeAll()
  })

  it('continues the ledger instead of restarting it — no collision, no rewind at the seam', async () => {
    const { created, before } = await recordASession()
    const seam = before.length

    const relaunched = buildHost()
    const liveSink = new RecordingSink()
    await relaunched.resumeSession(created.sessionId, liveSink)
    await waitFor(() => liveSink.messages.length > 0, 'the resumed session to emit')

    // Live ordinals pick up exactly where the recording left off…
    expect(liveSink.messages[0]?.ordinal).toBe(seam)
    // …and the ledger is still one dense sequence across the quit.
    const rows = db
      .prepare('SELECT ordinal FROM events WHERE session_id = ? ORDER BY ordinal')
      .all(created.sessionId) as { ordinal: number }[]
    expect(rows.map((row) => row.ordinal)).toEqual(rows.map((_row, index) => index))
    await relaunched.closeAll()
  })

  it('comes back with the mode it was recorded with, not the default', async () => {
    // The reverse of this is the dangerous one: a session that ran without prompts
    // must not silently start prompting, and an asking session must never stop.
    const yolo = await recordASession('auto')
    const asked = await recordASession('ask')

    const modes: ('ask' | 'auto' | undefined)[] = []
    const relaunched = buildHost({
      createRuntime: (provider) => {
        const runtime = runtimes.get(provider)!
        const spy: AgentRuntime = {
          provider,
          start: (options) => runtime.start(options),
          listModels: (context) => runtime.listModels(context),
          resume: (ref, options) => {
            modes.push(options.approvalMode)
            return runtime.resume(ref, options)
          },
        }
        return spy
      },
    })

    await relaunched.resumeSession(yolo.created.sessionId, new RecordingSink())
    await relaunched.resumeSession(asked.created.sessionId, new RecordingSink())
    expect(modes).toEqual(['auto', 'ask'])
    await relaunched.closeAll()
  })

  it('comes back with the EFFORT it was recorded with, not the default of the day (024)', async () => {
    // Same rule as the mode and the cwd above: a conversation carries on the way it was started.
    // Re-deriving it would silently change how the agent behaves on reopen — and the effort a
    // session ran with is exactly the kind of thing nobody would think to check.
    const hard = await recordASession('ask', 'high')
    const easy = await recordASession('ask', 'low')
    const unset = await recordASession('ask')
    // ⚑ **D-042 · R1 — "unset" is no longer a state a conversation can start in**: a launch that
    // names no effort is named one by the host — here Codex's default row at its own `medium` — and
    // that pair is RECORDED on the row, as a named one is. Read off the ledger, so the replay below
    // is of what the row holds rather than of a value this test assumed.
    const onItsRow = (sessionId: string): unknown =>
      db.prepare('SELECT model, reasoning_effort FROM provider_session WHERE id = ?').get(sessionId)
    expect(onItsRow(unset.created.sessionId)).toEqual({
      model: 'fake-codex-a',
      reasoning_effort: 'medium',
    })
    // ⛔ **…and "the default of the day" moves before the relaunch**: a person picks `low` on
    // Codex, which every later start that names nothing would now run at (R2's last pick). A resume
    // that re-derived its effort would come back at it.
    store.aPersonPicked('codex', { model: 'fake-codex-a', effort: 'low' }, Date.now())

    const efforts: (string | undefined)[] = []
    const relaunched = buildHost({
      createRuntime: (provider) => {
        const runtime = runtimes.get(provider)!
        const spy: AgentRuntime = {
          provider,
          start: (options) => runtime.start(options),
          listModels: (context) => runtime.listModels(context),
          resume: (ref, options) => {
            efforts.push(options.reasoningEffort)
            return runtime.resume(ref, options)
          },
        }
        return spy
      },
    })

    await relaunched.resumeSession(hard.created.sessionId, new RecordingSink())
    await relaunched.resumeSession(easy.created.sessionId, new RecordingSink())
    await relaunched.resumeSession(unset.created.sessionId, new RecordingSink())
    // The third used to be the honest gap: nothing was chosen, so nothing was replayed — NOT
    // 'medium', which would have been this app inventing a setting the conversation never had.
    // ⚑ **D-042 moved it**: the conversation HAD `medium` — R1 named it at its start and recorded
    // it — so `medium` is what it comes back with, and ⛔ NOT today's `low`, which is the 024 rule
    // itself: a conversation carries on the way it was started.
    expect(efforts).toEqual(['high', 'low', 'medium'])
    await relaunched.closeAll()
  })

  it('…and with the MODEL it was recorded with, for the same reason (038)', async () => {
    // Until 038 the app never asked for a model, so "the provider re-reports it on resume" was a
    // complete answer. Once a session can CHOOSE one it stops being complete: the provider reports
    // what it is running, which after a forgetful resume is its own default — a conversation
    // started deliberately on a small model would come back on a large one, answering differently
    // and costing differently, and the only trace would be the reported value quietly changing.
    const haiku = await recordASession('ask', undefined, 'claude-haiku-4-5-20251001')
    const unset = await recordASession('ask')
    const models: (string | undefined)[] = []
    const relaunched = buildHost({
      createRuntime: (provider) => {
        const runtime = runtimes.get(provider)!
        const spy: AgentRuntime = {
          provider,
          start: (options) => runtime.start(options),
          listModels: (context) => runtime.listModels(context),
          resume: (ref, options) => {
            models.push(options.model)
            return runtime.resume(ref, options)
          },
        }
        return spy
      },
    })

    await relaunched.resumeSession(haiku.created.sessionId, new RecordingSink())
    await relaunched.resumeSession(unset.created.sessionId, new RecordingSink())
    expect(models).toEqual(['claude-haiku-4-5-20251001', 'fake-codex-a'])
    await relaunched.closeAll()
  })

  const newerModel = {
    id: 'fake-codex-newer',
    label: 'Newer',
    isDefault: true,
    efforts: [{ id: 'medium', label: 'medium' }],
    defaultEffort: 'medium',
  }
  const olderModel = { id: 'fake-codex-older', label: 'Older', efforts: newerModel.efforts }

  function observeLaunches(
    listModels: AgentRuntime['listModels'] = async () => [olderModel, newerModel],
    overrides: Partial<RuntimeHostDeps> = {},
  ) {
    const launches: { model?: string; effort?: string }[] = []
    const host = buildHost({
      ...overrides,
      keyWhenUnasked: () => false,
      createRuntime: (provider) => {
        const runtime = runtimes.get(provider) ?? new FakeRuntime(provider)
        return {
          provider,
          listModels,
          start: (options) => {
            launches.push({ model: options.model, effort: options.reasoningEffort })
            return runtime.start(options)
          },
          resume: (ref, options) => {
            launches.push({ model: options.model, effort: options.reasoningEffort })
            return runtime.resume(ref, options)
          },
        }
      },
    })
    return { host, launches }
  }

  it('links the reported model once at startup and reopens it on that model', async () => {
    const { created } = await recordASession('ask')
    const id = created.sessionId
    store.setModel(id, null)
    store.setReasoningEffort(id, null)
    store.setReportedModel(id, olderModel.id, 'high')
    const { host, launches } = observeLaunches()
    await host.linkOlderConversations()
    expect(store.whatItRunsOn(id)).toMatchObject({ model: olderModel.id, reasoningEffort: 'high' })

    store.setReportedModel(id, newerModel.id, 'medium')
    await host.linkOlderConversations()
    expect(store.whatItRunsOn(id)).toMatchObject({ model: olderModel.id, reasoningEffort: 'high' })

    await host.resumeSession(id, new RecordingSink())
    expect(launches).toEqual([{ model: olderModel.id, effort: 'high' }])
    await host.closeAll()
  })

  /** A model link whose ledger read is still going until the test answers it. */
  function aLinkStillReading() {
    let answer!: (launches: UnrecordedLaunch[]) => void
    const reader: ModelLinkReader = {
      read: () => new Promise((resolve) => (answer = resolve)),
      close: () => {},
    }
    return { reader, answer: (launches: UnrecordedLaunch[]) => answer(launches) }
  }
  const settled = (work: Promise<unknown>) => {
    const state = { done: false }
    work.then(
      () => (state.done = true),
      () => (state.done = true),
    )
    return state
  }
  const aMomentPasses = () => new Promise((resolve) => setTimeout(resolve, 25))

  async function unnamedAndLinkReading() {
    const { created } = await recordASession('ask')
    const id = created.sessionId
    store.setModel(id, null)
    store.setReasoningEffort(id, null)
    store.setReportedModel(id, null, null)
    const link = aLinkStillReading()
    const { host, launches } = observeLaunches(undefined, { modelLinkReader: link.reader })
    const linking = host.linkOlderConversations()
    const named: UnrecordedLaunch = { id, provider: 'codex', model: olderModel.id, settings: null }
    return { id, host, launches, linking, link, named }
  }

  it('holds a reopen of a conversation with no model until the link ends, then reopens on its model', async () => {
    const { id, host, launches, linking, link, named } = await unnamedAndLinkReading()
    const reopening = host.resumeSession(id, new RecordingSink())
    const state = settled(reopening)

    await aMomentPasses()
    expect(state.done).toBe(false)
    expect(launches).toEqual([])

    link.answer([named])
    await linking
    await reopening
    expect(launches.map((launch) => launch.model)).toEqual([olderModel.id])
    expect(store.whatItRunsOn(id)?.model).toBe(olderModel.id)
    await host.closeAll()
  })

  it('holds a first send to a conversation with no model until the link ends, then sends on its model', async () => {
    const { id, host, launches, linking, link, named } = await unnamedAndLinkReading()
    const sending = host.startAndSend(id, 'continue here', new RecordingSink())
    const state = settled(sending)

    await aMomentPasses()
    expect(state.done).toBe(false)
    expect(launches).toEqual([])

    link.answer([named])
    await linking
    expect(await sending).not.toHaveProperty('notSent')
    expect(launches.map((launch) => launch.model)).toEqual([olderModel.id])
    await host.closeAll()
  })

  it('asks for a pair after the link ends when the ledger names no model', async () => {
    const { id, host, launches, linking, link } = await unnamedAndLinkReading()
    const reopening = host.resumeSession(id, new RecordingSink())
    const refused = expect(reopening).rejects.toThrow(/choose.*model/i)

    link.answer([])
    await linking
    await refused
    expect(launches).toEqual([])
    expect(store.whatItRunsOn(id)?.model).toBeNull()
    await host.closeAll()
  })

  it('does not hold a conversation that already has a model while the link reads', async () => {
    const { created } = await recordASession('ask', 'high', olderModel.id)
    const link = aLinkStillReading()
    const { host, launches } = observeLaunches(undefined, { modelLinkReader: link.reader })
    const linking = host.linkOlderConversations()

    await host.resumeSession(created.sessionId, new RecordingSink())

    expect(launches).toEqual([{ model: olderModel.id, effort: 'high' }])
    link.answer([])
    await linking
    await host.closeAll()
  })

  const firstPick = { connectionId: 'codex:api-key', model: olderModel.id, effort: 'high' }

  it('refuses a row without evidence when reopen or first send names no pair', async () => {
    const { created } = await recordASession('ask')
    const id = created.sessionId
    store.setModel(id, null)
    store.setReasoningEffort(id, null)
    store.setReportedModel(id, null, null)
    const { host, launches } = observeLaunches()
    await host.linkOlderConversations()
    expect(store.whatItRunsOn(id)?.model).toBeNull()

    await expect(host.resumeSession(id, new RecordingSink())).rejects.toThrow(/choose.*model/i)
    expect(await host.startAndSend(id, 'continue here', new RecordingSink())).toMatchObject({
      notSent: { refusedBy: 'the-start' },
    })
    expect(launches).toEqual([])
    expect(store.whatItRunsOn(id)?.model).toBeNull()
    await host.closeAll()
  })

  it('keeps a recorded older model even when the list defaults to a newer one', async () => {
    const { created } = await recordASession('ask', 'high', olderModel.id)
    const id = created.sessionId
    store.setReportedModel(id, newerModel.id, 'medium')
    const { host, launches } = observeLaunches()
    await host.linkOlderConversations()

    await host.resumeSession(id, new RecordingSink())
    expect(launches).toEqual([{ model: olderModel.id, effort: 'high' }])
    expect(store.whatItRunsOn(id)).toMatchObject({ model: olderModel.id, reasoningEffort: 'high' })
    await host.closeAll()
  })

  it('names and records the explicit pair before the first message into an import', async () => {
    const { created } = await recordASession('auto')
    const { ref, profileId } = store.find(created.sessionId)!
    const id = 'imported-conversation'
    store.adopt({
      id,
      provider: ref.provider,
      sessionId: ref.sessionId,
      cwd: ref.cwd,
      profileId,
      connectionId: 'codex:sign-in',
      createdAt: Date.now(),
      updatedAt: Date.now(),
    })
    const { host, launches } = observeLaunches()
    expect(store.whatItRunsOn(id)?.model).toBeNull()

    expect(
      await host.startAndSend(id, 'continue here', new RecordingSink(), [], null, firstPick),
    ).toHaveProperty('sent')
    expect(launches).toEqual([{ model: olderModel.id, effort: 'high' }])
    expect(store.whatItRunsOn(id)).toMatchObject({ model: olderModel.id, reasoningEffort: 'high' })
    expect(store.connectionOf(id)).toBe(firstPick.connectionId)
    await host.closeAll()
  })

  it('names and records the explicit pair at the first launch of a stopped row', async () => {
    const id = 'not-started-yet'
    store.create({
      id,
      provider: 'codex',
      connectionId: 'codex:sign-in',
      cwd: scratch.dir,
      approvalMode: 'auto',
      profileId: DEFAULT_PROFILE_ID,
    })
    const { host, launches } = observeLaunches()

    expect(
      await host.startAndSend(id, 'start here', new RecordingSink(), [], null, firstPick),
    ).toHaveProperty('sent')
    expect(launches).toEqual([{ model: olderModel.id, effort: 'high' }])
    expect(store.whatItRunsOn(id)).toMatchObject({ model: olderModel.id, reasoningEffort: 'high' })
    expect(store.connectionOf(id)).toBe(firstPick.connectionId)
    await host.closeAll()
  })

  it('a turn open when the app quit does not come back running (045)', async () => {
    // The durable half of `markReopened`'s renderer rule. Nothing else would ever close that turn —
    // its ending is simply not in the ledger — so resume closes it with the only truthful reason,
    // and the session stops claiming to be working.
    const { created } = await recordASession()
    // Re-open a turn and leave it open, exactly as a mid-turn quit does.
    const ordinal = store.events(created.sessionId).length
    store.append(
      created.sessionId,
      ordinal,
      { type: 'user_turn', text: 'interrupted by a quit' },
      1,
    )
    expect(store.turns(created.sessionId).at(-1)?.endReason, 'open before resume').toBeNull()

    const relaunched = buildHost()
    await relaunched.resumeSession(created.sessionId, new RecordingSink())

    const last = store.turns(created.sessionId).at(-1)
    // `unknown`, never `completed`: we did not observe how it went, and saying otherwise would be
    // the app inventing an outcome for a turn nobody watched end.
    expect(last?.endReason).toBe('unknown')
    expect(last?.closedAt).not.toBeNull()
    // ⛔ **`idle`, and this line said `ended` until 179** — where it was asserting the defect.
    //
    // Terminal permanence is valid for {@link SessionStore.closeOpenTurn}, asserted in
    // `turn-table.test.ts`, but resuming a session makes it live again. A measured sequence
    // of `status: working`, `user_turn`, completed turn, and `status: idle` left the stale
    // column `ended` while the host and rail held it open. `SessionStore.reopened` must
    // update the resumed session’s state.
    expect(store.find(created.sessionId)?.status).not.toBe('working')
    expect(store.find(created.sessionId)?.status).toBe('idle')
    await relaunched.closeAll()
  })

  it('…and PLANNING, if it was planning (030)', async () => {
    // The fourth setting to ride the launch context, and the one whose loss would be least visible:
    // a resumed session that quietly stopped proposing would just start doing things, and the only
    // sign would be the absence of a plan nobody was waiting for.
    const planning = await recordASession('ask', undefined, undefined, true)
    const plain = await recordASession('ask', undefined, undefined, false)
    const never = await recordASession('ask')

    const modes: (boolean | undefined)[] = []
    const relaunched = buildHost({
      createRuntime: (provider) => {
        const runtime = runtimes.get(provider)!
        const spy: AgentRuntime = {
          provider,
          start: (options) => runtime.start(options),
          listModels: (context) => runtime.listModels(context),
          resume: (ref, options) => {
            modes.push(options.planMode)
            return runtime.resume(ref, options)
          },
        }
        return spy
      },
    })

    await relaunched.resumeSession(planning.created.sessionId, new RecordingSink())
    await relaunched.resumeSession(plain.created.sessionId, new RecordingSink())
    await relaunched.resumeSession(never.created.sessionId, new RecordingSink())
    // `false` and "never asked" both resume without plan mode, and they arrive here the same way —
    // the difference between them is recorded in the row, not re-litigated at the provider.
    expect(modes).toEqual([true, undefined, undefined])
    // …and the row keeps the distinction the resume call does not need.
    expect(store.find(planning.created.sessionId)?.planMode).toBe(true)
    expect(store.find(plain.created.sessionId)?.planMode).toBe(false)
    expect(store.find(never.created.sessionId)?.planMode).toBeNull()
    await relaunched.closeAll()
  })

  it('…and a plan that was RELEASED stays released across a relaunch (060)', async () => {
    // The durable half of the go-ahead, end to end: a real database, a real migration, a real
    // resume. Without it the conversation comes back proposing — and the sticky server-side mode
    // means it would genuinely still be in plan mode, with the bar gone and nothing to say why.
    // ⚑ **741 · the go-ahead is given while the conversation is LIVE** — since R99 (corrected) a
    // reopened conversation is no longer planning, so there is no plan left to release after one.
    const live = buildHost({ newSessionId: () => 'sess_goahead' })
    const created = await live.createSession(
      { provider: 'codex', approvalMode: 'ask', planMode: true },
      sink,
    )
    const from = sink.messages.length
    const seenHere = (type: string): boolean =>
      sink.messages.slice(from).some((m) => m.event.type === type)
    await live.send(created.sessionId, 'hello', sink)
    await waitFor(() => seenHere('permission_request'), 'the first turn')
    await live.respondPermission(created.sessionId, 'turn_1_perm', { outcome: 'allow' }, sink)
    await waitFor(() => seenHere('turn'), 'the turn to finish')
    await live.endPlanMode(created.sessionId, sink, 'Go ahead with this plan.')
    await live.closeAll()
    const planning = { created }
    const untouched = await recordASession('ask', undefined, undefined, true)

    const seen: { planMode?: boolean; ended?: boolean }[] = []
    const relaunched = buildHost({
      createRuntime: (provider) => {
        const runtime = runtimes.get(provider)!
        return {
          provider,
          start: (options) => runtime.start(options),
          listModels: (context) => runtime.listModels(context),
          resume: (ref, options) => {
            seen.push({ planMode: options.planMode, ended: options.planModeEnded })
            return runtime.resume(ref, options)
          },
        } satisfies AgentRuntime
      },
    })
    const released = await relaunched.resumeSession(planning.created.sessionId, new RecordingSink())
    const still = await relaunched.resumeSession(untouched.created.sessionId, new RecordingSink())

    // Check the go-ahead's causality and authorship through publication, SQLite and replay.
    // The person's `hello` is unmarked, and it is the only turn in the untouched session.
    // The ledger keeps `sent`, the full text handed to the provider, separately.
    const turnsOf = (sessionId: string) =>
      store
        .events(sessionId)
        .map((entry) => entry.event)
        .filter((event) => event.type === 'user_turn')
        .map(({ sent, ...row }) => (void sent, row))
    expect(turnsOf(planning.created.sessionId)).toEqual([
      typedTurn('hello'),
      { type: 'user_turn', text: 'Go ahead with this plan.', attribution: 'app_authored' },
    ])
    expect(turnsOf(untouched.created.sessionId)).toEqual([
      typedTurn('hello', { peers: expect.stringMatching(/^[0-9a-f]{64}$/) }),
    ])

    // ⚠️ BOTH fields reach the adapter, and both are needed: `planMode` alone cannot distinguish a
    // released session from one that never planned, and those two must send different things on
    // every turn (see the column comment).
    // 🔴 **741 · R99 (corrected) — and a plan still OPEN at the close is released by the reopen**:
    // *"a reopened conversation does NOT resume planning, whoever started the plan"* — the
    // interactive CLI's resume comes back in its default mode (measured, `740` K7). ⛔ Until `741` the
    // untouched session came back `{ planMode: true, ended: undefined }` — still planning (060).
    expect(seen).toEqual([
      { planMode: true, ended: true },
      { planMode: true, ended: true },
    ])
    expect(released.planNeedsGoAhead).toBe(false)
    expect(still.planNeedsGoAhead).toBe(false)
    // The row keeps both facts rather than overwriting one with the other — and the reopen's release
    // is one of them now.
    expect(store.find(planning.created.sessionId)?.planMode).toBe(true)
    expect(store.find(planning.created.sessionId)?.planEndedAt).toBeGreaterThan(0)
    expect(store.find(untouched.created.sessionId)?.planMode).toBe(true)
    expect(store.find(untouched.created.sessionId)?.planEndedAt).toBeGreaterThan(0)
    await relaunched.closeAll()
  })

  it('a go-ahead on a session that never planned writes NOTHING (060)', async () => {
    // The store's own guard, checked against a real database rather than trusted to the caller. A
    // `plan_ended_at` on a row whose `plan_mode` is not set would have the adapter assert a
    // collaboration mode on a thread that has none — replacing the developer instructions a
    // workspace hint put there. The `WHERE` is what makes that unreachable even by mistake.
    const plain = await recordASession('ask')
    store.endPlanMode(plain.created.sessionId, 1_700_000_000_000)
    expect(store.find(plain.created.sessionId)?.planEndedAt).toBeNull()
  })

  it('refuses to resume what it cannot resume, rather than starting something new', async () => {
    const host = buildHost()
    await expect(host.resumeSession('sess_nope', sink)).rejects.toThrow(
      'There is no record of this conversation here.',
    )

    // A provider that cannot find the conversation surfaces as a rejection…
    const { created } = await recordASession()
    const failing = buildHost({
      createRuntime: () =>
        ({
          provider: 'codex' as const,
          start: () => Promise.reject(new Error('unused')),
          resume: () => Promise.reject(new Error('session not found: gone')),
        }) as unknown as AgentRuntime,
    })
    await expect(failing.resumeSession(created.sessionId, sink)).rejects.toThrow(
      'session not found',
    )
    // …and nothing half-registered is left behind.
    expect(failing.sessionIds).toEqual([])
  })

  /**
   * ⚠️ **This test used to assert the refusal, and the refusal was the bug** (100).
   *
   * A second resume from the same surface can recover a live host session the window has lost
   * sight of. The invariant is one session, provider, and slot; rejecting with `already open`
   * is not itself the property to preserve.
   *
   * So it asserts the property directly now, which the old form could not: the second ask is
   * answered with the SAME session, no second provider is spawned, and the host still holds one
   * slot. A regression that started a second child would have passed the old test by rejecting for
   * any reason at all.
   */
  it('hands the same session back when the surface that owns it asks again', async () => {
    const { created } = await recordASession()
    // Counted at the RUNTIME, which is the only witness that cannot be satisfied by the host
    // merely tidying up after itself: if a second provider is asked for, this goes to 2.
    let resumesAsked = 0
    const relaunched = buildHost({
      createRuntime: (provider) => {
        const runtime = runtimes.get(provider) ?? new FakeRuntime(provider)
        runtimes.set(provider, runtime)
        return {
          provider,
          listModels: (context) => runtime.listModels(context),
          start: (options) => runtime.start(options),
          resume: (ref, options) => {
            resumesAsked++
            return runtime.resume(ref, options)
          },
        } satisfies AgentRuntime
      },
    })
    const first = await relaunched.resumeSession(created.sessionId, sink)
    expect(resumesAsked).toBe(1)

    const again = await relaunched.resumeSession(created.sessionId, sink)

    expect(again.sessionId).toBe(first.sessionId)
    expect(again.ref).toEqual(first.ref)
    // Nothing was opened, something was handed back.
    expect(resumesAsked).toBe(1)
    expect(relaunched.sessionIds).toEqual([created.sessionId])
    // …and it comes back with its transcript, which is what makes it usable rather than merely
    // not-an-error: a window that has forgotten a conversation needs the conversation.
    expect(again.history.entries.length).toBeGreaterThan(0)
    await relaunched.closeAll()
  })

  it('still refuses a DIFFERENT surface the session it is running', async () => {
    // 062's rule, and the line the attach above must not have crossed: joining a second window onto
    // a live session would send its events to somebody else's sink.
    const { created } = await recordASession()
    const relaunched = buildHost()
    await relaunched.resumeSession(created.sessionId, sink)

    await expect(
      relaunched.resumeSession(created.sessionId, new RecordingSink('owner:2')),
    ).rejects.toThrow('already open in another window')
    await relaunched.closeAll()
  })

  /**
   * **The one launch setting that must NOT come back** (106).
   *
   * Every pair above says the opposite thing — mode, effort, model, plan mode all carry on, because
   * *"a conversation carries on the way it was started"*. The provider's max-effort orchestration
   * mode is the exception, and the SDK says so itself: *"Session-scoped … interactive toggles never
   * persist it."* So it has no column, `reopenSession` has nothing to read, and
   * `StartOptions.ultracode` sits on the start options rather than the launch context precisely so
   * the resume call could not carry it even if someone added the read.
   *
   * ⚠️ The failure this prevents is 085's ended latch with a new subject: an app that re-asked on
   * every reopen would be claiming a state it has no way to confirm — 106 measured that the CLI
   * accepts the setting, and a key that does not exist, with equal silence.
   */
  describe('the max-effort mode is asked for once and never restored (106)', () => {
    /** A host whose adapter records what `start` and `resume` were actually handed. */
    function spyingHost(seen: { starts: unknown[]; resumes: unknown[] }, nth?: number) {
      return buildHost({
        ...(nth === undefined ? {} : { newSessionId: () => `sess_${nth}` }),
        createRuntime: (provider) => {
          // The same get-or-create the default `buildHost` does. The resume tests above can assume
          // the map is warm because `recordASession` filled it; a test that STARTS a session is the
          // first caller, so `runtimes.get(provider)!` would be `undefined` and the spy would throw
          // on `.start`.
          let runtime = runtimes.get(provider)
          if (!runtime) {
            runtime = new FakeRuntime(provider)
            runtimes.set(provider, runtime)
          }
          const real = runtime
          const spy: AgentRuntime = {
            provider,
            start: (options) => {
              seen.starts.push(options)
              return real.start(options)
            },
            listModels: (context) => real.listModels(context),
            resume: (ref, options) => {
              seen.resumes.push(options)
              return real.resume(ref, options)
            },
          }
          return spy
        },
      })
    }

    it('reaches the adapter on the launch that asked for it', async () => {
      const seen = { starts: [] as unknown[], resumes: [] as unknown[] }
      const asking = spyingHost(seen)
      await asking.createSession({ provider: 'claude', ultracode: true }, sink)
      // The A/B: the same host, one launch that asked and one that did not, so "it arrives" and
      // "the field is always there" are distinguishable.
      await asking.createSession({ provider: 'claude' }, sink)

      expect(seen.starts).toHaveLength(2)
      expect(seen.starts[0]).toMatchObject({ ultracode: true })
      // Omitted, not `false` — the whole stack reads an absent field as "we did not ask".
      expect(seen.starts[1]).not.toHaveProperty('ultracode')
      await asking.closeAll()
    })

    it('is not written to the session row, so a reopen has nothing to read', async () => {
      const host2 = buildHost({ newSessionId: () => 'sess_ultra' })
      await host2.createSession({ provider: 'claude', ultracode: true }, sink)

      const row = db.prepare('SELECT * FROM provider_session WHERE id = ?').get('sess_ultra') as
        Record<string, unknown> | undefined
      expect(row, 'the session really was recorded').toBeDefined()
      // ⚠️ Asserted over the COLUMN NAMES rather than by reading one: a column added later would
      // pass `row['ultracode'] === undefined` on the day it was added and empty, and this is the
      // shape that keeps failing once it exists.
      expect(Object.keys(row!).filter((key) => /ultra/i.test(key))).toEqual([])
      // The paired positive: the settings that ARE recorded still are, so the sweep above is about
      // this one field rather than about a row that recorded nothing.
      expect(Object.keys(row!)).toContain('reasoning_effort')
      expect(Object.keys(row!)).toContain('plan_mode')
      await host2.closeAll()
    })

    it('a reopened conversation is not re-asked, while everything else IS', async () => {
      // Recorded through the ordinary path, WITH the settings that do survive, so the negative below
      // sits next to four positives from the same resume call.
      const { created } = await recordASession('auto', 'high', 'some-model', true)

      const seen = { starts: [] as unknown[], resumes: [] as unknown[] }
      const relaunched = spyingHost(seen)
      await relaunched.resumeSession(created.sessionId, new RecordingSink())

      expect(seen.resumes).toHaveLength(1)
      const options = seen.resumes[0] as Record<string, unknown>
      expect(options).toMatchObject({
        approvalMode: 'auto',
        reasoningEffort: 'high',
        model: 'some-model',
        planMode: true,
      })
      expect(options, 'the mode was for that run').not.toHaveProperty('ultracode')
      await relaunched.closeAll()
    })
  })
})
