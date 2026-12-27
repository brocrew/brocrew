import { answerOn } from './helpers/call-tool'
import { newConversationGive } from './lib/give-fixture'
import { pollUntil } from './helpers/test-timing'
import type { TranscriptEvent } from '../src/shared/conversation-events'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  AuthUnavailableError,
  type AgentInfo,
  type AgentToolAnswer,
  type ModelChoice,
  type ProviderRuntimeContext,
  type ResumeOptions,
  type SessionRef,
  type StartOptions,
} from '@brobot2/runtime'
import { FakeProviderSessions, type FakeSessionHandle } from '@brobot2/runtime/testing'
import type { Provider } from '@brobot2/shared'
import { type AppDatabase, openDatabase } from '../src/main/db/connection'
import { applyMigrations } from '../src/main/db/migrate'
import { createSessionStore, type SessionStore } from '../src/main/db/session-store'
import { RuntimeHost, THE_APP_ITSELF, type RuntimeEventSink } from './helpers/giver-notice-host'
import { executeRuntimeCommand } from '../src/main/runtime/ipc'
import { agentToolsFor } from '../src/main/runtime/agent-tools'
import { resolveSessionCwd } from '../src/main/runtime/scratch-cwd'
import { TASK_IS_OPEN } from '../src/shared/work-report-contracts'
import type { RuntimeEventMessage } from '../src/shared/runtime-ipc'
import { ProviderDouble, anOpenGate, type ResumeGate } from './lib/provider-double'
import { fixtureProviderConfig, neutralHostDeps } from './lib/host-fixture'

const here = dirname(fileURLToPath(import.meta.url))
const migrationsFolder = join(here, '../src/main/db/migrations')

class Window implements RuntimeEventSink {
  readonly aPersonIsBehindIt = true
  alive = true
  readonly messages: RuntimeEventMessage[] = []
  constructor(readonly ownerId: string) {}
  send(message: RuntimeEventMessage): void {
    this.messages.push(message)
  }
  sendLiveness(): void {}
}

const waitFor = (predicate: () => boolean, what: string) =>
  pollUntil(predicate, what, { attempts: 400, intervalMs: 5 })

const levels = (...ids: string[]): { id: string; label: string }[] =>
  ids.map((id) => ({ id, label: id }))

/** ⚑ BroBot's home offers `wide`; an agent's own home, unless a test says otherwise, does not. */
const WIDE: ModelChoice = { id: 'wide', label: 'Wide', efforts: levels('low', 'high') }
/**
 * ⚑ **D-042 · R1 — every list's DEFAULT row** (`isDefault`, Codex's `model/list` shape): a Codex
 * launch that names nothing runs on it, at its own default effort — never an unnamed default.
 */
const NARROW: ModelChoice = {
  id: 'narrow',
  label: 'Narrow',
  efforts: levels('low', 'medium', 'high'),
  defaultEffort: 'medium',
  isDefault: true,
}

/**
 * `394`'s double, keeping every start and resume, answering each HOME its own list, and — when a
 * test says so — a resumed handle that REPORTS the model and effort it runs (Codex's resume answer
 * does), which D-042 · R5 keeps on the row beside the selected pair.
 */
class HomeListDouble extends ProviderDouble {
  constructor(
    provider: Provider,
    handles: FakeSessionHandle[],
    sessions: FakeProviderSessions,
    gate: ResumeGate,
    private readonly world: World,
  ) {
    super(provider, handles, sessions, gate)
  }
  override async start(options: StartOptions): Promise<FakeSessionHandle> {
    this.world.started.push({ provider: this.provider, options })
    if (this.world.refusedModel !== undefined && options.model === this.world.refusedModel)
      throw new Error('provider rejected the named model')
    return super.start(options)
  }
  override async resume(ref: SessionRef, options: ResumeOptions): Promise<FakeSessionHandle> {
    this.world.resumed.push({ provider: this.provider, options })
    const handle = await super.resume(ref, options)
    if (this.world.reportsItKept !== null) {
      const info: AgentInfo = {
        model: this.world.reportsItKept.model,
        reasoningEffort: this.world.reportsItKept.effort,
        reasoningEffortReported: true,
      }
      Object.defineProperty(handle, 'agentInfo', { value: info, configurable: true })
    }
    return handle
  }
  override async listModels(context: ProviderRuntimeContext): Promise<ModelChoice[]> {
    await super.listModels(context)
    const profile = basename(dirname(context.providerHome))
    this.world.listed.push(`${profile}/${this.provider}`)
    const answer = this.world.lists[`${profile}/${this.provider}`] ?? this.world.lists['*'] ?? []
    if (answer instanceof Error) throw answer
    return answer
  }
}

interface World {
  started: { provider: Provider; options: StartOptions }[]
  resumed: { provider: Provider; options: ResumeOptions }[]
  listed: string[]
  lists: Record<string, ModelChoice[] | Error>
  reportsItKept: { model: string; effort: string } | null
  refusedModel?: string
}

describe('682 · a person’s choice holds the whole launch', () => {
  let userData: string
  let root: string
  let db: AppDatabase
  let store: SessionStore
  let host: RuntimeHost
  let counter: number
  let clock: number
  let world: World
  let announced: string[]
  let failSignIn: boolean
  const window = new Window('webContents:1')
  const tick = (): number => clock++
  const homes = (): string => join(userData, 'provider-homes')

  beforeEach(() => {
    userData = mkdtempSync(join(tmpdir(), 'brobot2-682-'))
    root = mkdtempSync(join(tmpdir(), 'brobot2-682-root-'))
    db = openDatabase(join(userData, 'brobot2.sqlite'))
    applyMigrations(db, migrationsFolder)
    clock = 6_820_000
    store = createSessionStore(db, tick)
    counter = 0
    announced = []
    failSignIn = false
    world = {
      started: [],
      resumed: [],
      listed: [],
      lists: { 'brobot/claude': [WIDE, NARROW], 'brobot/codex': [WIDE, NARROW], '*': [NARROW] },
      reportsItKept: null,
    }
    const handles: FakeSessionHandle[] = []
    const issued = new FakeProviderSessions()
    const gate = anOpenGate()
    host = new RuntimeHost({
      store,
      ...neutralHostDeps(() => userData),
      createRuntime: (provider: Provider) =>
        new HomeListDouble(provider, handles, issued, gate, world),
      prepareProviderHome: (provider: Provider, profileId?: string) => {
        // ⚑ Claude's machine login is checked HERE in the real app, before any child exists — the
        // shape inbox 9 is about.
        if (failSignIn && provider === 'claude') {
          throw new AuthUnavailableError(
            'claude',
            'Claude machine login unavailable: not signed in',
          )
        }
        const home = join(homes(), profileId ?? 'brobot', provider)
        mkdirSync(home, { recursive: true })
        return home
      },
      providerHomePath: (provider: Provider) => join(homes(), provider),
      resolveCwd: (sessionId, requested) => resolveSessionCwd(userData, sessionId, requested),
      // ⚑ The app's rule: a profile IS its folder, and BroBot's is always listed.
      listProfiles: () => [
        'brobot',
        ...(existsSync(homes()) ? readdirSync(homes()).filter((one) => one !== 'brobot') : []),
      ],
      // `persons` comes from the store's record of each commit, and is pinned in its own file.
      announce: ({ what }) => void (what !== 'persons' && announced.push(what)),
      newSessionId: () => `sess_${++counter}`,
      now: tick,
      readProviderConfig: fixtureProviderConfig,
    })
  })

  afterEach(async () => {
    await host.closeAll()
    db.close()
    for (const dir of [userData, root]) rmSync(dir, { recursive: true, force: true })
  })

  it('starts on the hand-added model when the provider offers no effort levels', async () => {
    world.lists['brobot/codex'] = [{ id: 'fern-default', label: 'Fern', isDefault: true }]
    expect(await host.addHandAddedModel('codex', 'fern-custom')).toContain('fern-custom')

    await host.createSession(
      { provider: 'codex', profileId: 'brobot', model: 'fern-custom', cwd: root },
      window,
    )

    expect(world.started.map(({ options }) => [options.model, options.reasoningEffort])).toEqual([
      ['fern-custom', undefined],
    ])
  })

  it('lets the provider reject a named model when discovery is unavailable', async () => {
    world.lists['brobot/codex'] = new Error('catalogue unavailable')
    world.refusedModel = 'fern-unlisted'
    await expect(
      host.createSession(
        { provider: 'codex', profileId: 'brobot', model: 'fern-unlisted', cwd: root },
        window,
      ),
    ).rejects.toThrow('provider rejected the named model')
    expect(world.started.map(({ options }) => [options.model, options.reasoningEffort])).toEqual([
      ['fern-unlisted', undefined],
    ])
  })

  it('refuses a named connection without a model before starting', async () => {
    host.theGiveIsAsWritten = true
    await expect(
      host.createSession(
        { provider: 'codex', profileId: 'brobot', connectionId: 'codex:sign-in', cwd: root },
        window,
      ),
    ).rejects.toThrow(/names its connection and its model.*no conversation was made/i)
    expect(world.started).toEqual([])
  })

  const events = (sessionId: string): TranscriptEvent[] =>
    store.events(sessionId).map((entry) => entry.event)
  const turnsIn = (sessionId: string): number =>
    events(sessionId).filter((event) => event.type === 'turn').length
  const runningOf = (sessionId: string): string | undefined =>
    [...host.resumableSessions(), ...host.unresumableSessions()].find(
      (row) => row.sessionId === sessionId,
    )?.running
  const rowOf = (sessionId: string) =>
    db
      .prepare(
        'SELECT model, reasoning_effort, model_or_effort_set_by_a_person_at AS setLive, reported_model, reported_effort FROM provider_session WHERE id = ?',
      )
      .get(sessionId) as {
      model: string | null
      reasoning_effort: string | null
      setLive: number | null
      /** ⚑ D-042 · R5 — what the provider last reported running, kept beside the selected pair. */
      reported_model: string | null
      reported_effort: string | null
    }

  const structured = (answer: AgentToolAnswer): Record<string, unknown> =>
    answer.structured as Record<string, unknown>

  /** ⚑ D-049 · both providers' lists for one profile, each through the host's one-provider read. */
  const bothLists = async (profileId: string) => {
    const [claude, codex] = await Promise.all([
      host.providerModels(profileId, 'claude'),
      host.providerModels(profileId, 'codex'),
    ])
    return { claude, codex }
  }

  /** An identity a person made, with its own provider or none — and NO folder: it has never run. */
  const anAgent = (slug: string, provider: Provider | null = null): void => {
    expect(
      store.createAgentIdentity({ slug, displayName: null, provider }, { by: 'a-person' }),
    ).not.toBeNull()
  }

  /**
   * A PM a person opened; like every agent, it may start any identity this app holds. ⚑ In `ask`: a
   * child inherits its parent's mode, and `auto` would take the sandbox off a Codex child —
   * `wider-than-its-parent`, a rail this file is not about.
   */
  const aPm = async (): Promise<string> => aPmOn('claude', 'ask')
  /**
   * ⚑ §4's PM: `auto` on the worker's own provider, so the child's turns run to their end without an
   * approval nobody would give, and nothing is wider than its parent.
   */
  const aPmOn = async (provider: Provider, approvalMode: 'ask' | 'auto'): Promise<string> => {
    const { sessionId } = await host.createSession(
      {
        provider,
        profileId: 'pm',
        connectionId: `${provider}:sign-in`,
        model: 'narrow',
        approvalMode,
        cwd: root,
      },
      window,
    )
    return sessionId
  }

  const startOf = (profile: string, provider: Provider): StartOptions => {
    const found = world.started.find(
      (one) =>
        one.provider === provider && one.options.providerHome === join(homes(), profile, provider),
    )
    if (found === undefined) throw new Error(`${profile} never started on ${provider}`)
    return found.options
  }

  /* ───────────────────────────────────────────── §1 · `R31d` — a never-run identity ── */

  describe('a never-run identity can read a list and start on a named pair', () => {
    it('🔴 the list read answers a never-run AGENT from BroBot’s home, marked `standIn` — and creates no folder of its', async () => {
      anAgent('fresh')
      const menu = await bothLists('fresh')
      expect(menu.codex).toEqual({ ok: true, models: [WIDE, NARROW], standIn: 'brobot' })
      expect(menu.claude).toEqual({ ok: true, models: [WIDE, NARROW], standIn: 'brobot' })
      expect(world.listed.sort()).toEqual(['brobot/claude', 'brobot/codex'])
      expect(existsSync(join(homes(), 'fresh'))).toBe(false)
      // ⛔ CONTROL · a name with no identity row is still somebody typing — no list, nothing asked.
      world.listed = []
      expect(await bothLists('typing')).toEqual({
        claude: { ok: false, reason: 'no-profile' },
        codex: { ok: false, reason: 'no-profile' },
      })
      expect(world.listed).toEqual([])
      // Creating the agent home changes its context marker, not the provider catalogue.
      mkdirSync(join(homes(), 'fresh', 'codex'), { recursive: true })
      const own = await bothLists('fresh')
      expect(own.codex).toEqual({ ok: true, models: [WIDE, NARROW] })
    })

    it('sends the named pair for a never-run identity when discovery is unavailable', async () => {
      anAgent('fresh', 'codex')
      world.lists['brobot/codex'] = new Error('network is down')
      const pm = await aPm()
      const answered = await answerOn(agentToolsFor(host, pm), 'give_work', {
        ...newConversationGive('fresh', 'work', 'work'),
        provider: 'codex',
        connectionId: 'codex:sign-in',
        model: 'wide',
        effort: 'high',
      })
      expect(structured(answered).outcome, answered.text).toBe('ok')
      expect(startOf('fresh', 'codex')).toMatchObject({ model: 'wide', reasoningEffort: 'high' })
      expect(structured(answered).runs_on).toEqual({ model: 'wide', effort: 'high' })
    })
  })

  describe('changing an identity provider', () => {
    it('announces the committed change', async () => {
      anAgent('builder', 'codex')
      expect(
        await executeRuntimeCommand(host, window, {
          kind: 'setAgentProvider',
          profileId: 'builder',
          provider: 'claude',
        }),
      ).toMatchObject({ slug: 'builder', provider: 'claude' })
      expect(store.providerOf('builder')).toBe('claude')
      expect(announced).toEqual(['agents'])
    })

    it('accepts clearing the provider and announces nothing for a missing identity', async () => {
      anAgent('builder', 'codex')
      const same = await executeRuntimeCommand(host, window, {
        kind: 'setAgentProvider',
        profileId: 'builder',
        provider: 'codex',
      })
      expect(same).toMatchObject({ provider: 'codex' })
      const cleared = await executeRuntimeCommand(host, window, {
        kind: 'setAgentProvider',
        profileId: 'builder',
        provider: null,
      })
      expect(cleared).toMatchObject({ provider: null })
      expect(store.providerOf('builder')).toBeNull()
      announced = []
      expect(
        await executeRuntimeCommand(host, window, {
          kind: 'setAgentProvider',
          profileId: 'nobody',
          provider: 'codex',
        }),
      ).toBeNull()
      expect(announced).toEqual([])
    })
  })

  /* ─────────────────────────────── §4 · `R31c`, and inbox 4 and 5 — what a wake runs on ── */

  describe('§4 · a wake — `R31c`, and what it runs on', () => {
    /**
     * ⚑ A worker the PM's give started on `provider`, its brief's turn over, then STOPPED — exactly
     * what a wake is for. `live`, when given, is a model a PERSON set on it while it ran (after claiming it).
     *
     * ⚑ **D-017 — nothing ends a conversation** (`end_agent` is gone): the stop is the app's own,
     * which is what the parent's `end_agent` was.
     */
    const anEndedWorker = async (
      provider: Provider,
      live?: { model?: string; effort?: string },
      chosenFirst?: { model: string; effort: string },
    ): Promise<{ pm: string; worker: string }> => {
      anAgent('worker', provider)
      mkdirSync(join(homes(), 'worker', provider), { recursive: true })
      const pm = await aPmOn(provider, 'auto')
      // ⚑ **D-016 · the give starts the worker, and its brief is the worker's first turn.**
      const given = await answerOn(agentToolsFor(host, pm), 'give_work', {
        definition_of_done: 'The requested result and its checks are recorded.',
        profile: 'worker',
        to: 'new',
        conversation_title: 'work',
        title: 'work',
        brief: 'go',
        connectionId: `${provider}:sign-in`,
        model: chosenFirst?.model ?? 'narrow',
        effort: chosenFirst?.effort ?? 'medium',
      })
      expect(structured(given).outcome, given.text).toBe('ok')
      const worker = structured(given).agent as string
      await waitFor(() => turnsIn(worker) > 0, 'the work’s turn to end')
      if (live !== undefined) {
        host.claimSession(worker, window)
        if (live.model !== undefined) {
          await executeRuntimeCommand(host, window, {
            kind: 'setSessionSetting',
            sessionId: worker,
            body: { kind: 'model', value: live.model },
          })
        }
        if (live.effort !== undefined) {
          await executeRuntimeCommand(host, window, {
            kind: 'setSessionSetting',
            sessionId: worker,
            body: { kind: 'reasoningEffort', value: live.effort },
          })
        }
        await host.close(worker, window)
      } else {
        await host.close(worker, THE_APP_ITSELF)
      }
      await waitFor(() => runningOf(worker) === 'not-running', 'the worker to be over')
      expect(
        store
          .piecesOwnedBy(worker)
          .some((piece) => piece.giver === pm && TASK_IS_OPEN[piece.state]),
      ).toBe(true)
      return { pm, worker }
    }
    /**
     * ⚑ **D-017 — the wake is the start the parent's MESSAGE makes** (`resume_agent` is gone).
     * ⚠️ Its answer is `message_agent`'s, and says nothing of what it resumed on — so what is
     * measured below is what was SENT and what the conversation RECORDS.
     */
    const wake = async (pm: string, worker: string): Promise<AgentToolAnswer> => {
      const resumed = world.resumed.length
      // ⚑ **D-016 · a follow-up names the piece it follows** — the one the PM gave this worker.
      const piece = store.piecesOwnedBy(worker).find((one) => one.giver === pm)?.label
      const woke = await answerOn(agentToolsFor(host, pm), 'message_agent', {
        agent: worker,
        text: 'carry on',
        kind: 'follow-up',
        piece,
      })
      expect(structured(woke).outcome, woke.text).toBe('ok')
      await waitFor(() => world.resumed.length > resumed, 'the message to start the worker')
      await waitFor(() => runningOf(worker) !== 'not-running', 'the worker to be running')
      return woke
    }
    const lastResume = (): ResumeOptions => {
      const last = world.resumed.at(-1)
      if (last === undefined) throw new Error('nothing was resumed')
      return last.options
    }
    /** ⚑ Stopped again by the app, between two wakes. */
    const stopAgain = async (worker: string): Promise<void> => {
      await host.close(worker, THE_APP_ITSELF)
      await waitFor(() => runningOf(worker) === 'not-running', 'the worker to be over again')
    }

    it('⚑ `R31c` · the live-change door STAMPS the row — the control below it carries none', async () => {
      const { worker } = await anEndedWorker('claude', { model: 'hand-picked' })
      expect(rowOf(worker).setLive).toEqual(expect.any(Number))
    })

    it('a wake is told the folder as it was given, beside the one the provider noted', async () => {
      const { pm, worker } = await anEndedWorker('claude', { model: 'hand-picked' })
      await wake(pm, worker)
      const given = db.prepare('SELECT cwd FROM provider_session WHERE id = ?').get(worker)
      expect(given).toEqual({ cwd: expect.any(String) })
      expect({ cwd: lastResume().cwd }).toEqual(given)
    })

    it('🔴 `R31c` · a model a PERSON set live survives a wake', async () => {
      const { pm, worker } = await anEndedWorker('claude', { model: 'hand-picked' })
      expect(rowOf(worker).model).toBe('hand-picked')
      store.aPersonPicked('claude:sign-in', { model: 'wide', effort: 'high' }, tick())
      await wake(pm, worker)
      expect(lastResume().model).toBe('hand-picked')
      expect(rowOf(worker).model).toBe('hand-picked')
      // ⚑ **D-042** — the stamp's force at a wake is now every row's (R1 replays it); where it still
      // decides is a GIVE naming another pair, which it keeps from switching (F1).
    })

    it('⛔ CONTROL · a wake replays an untouched pair despite a later pick', async () => {
      const { pm, worker } = await anEndedWorker('claude')
      // ⚑ No stamp — and the wake below writes none either.
      expect(rowOf(worker).setLive).toBeNull()
      expect(rowOf(worker)).toMatchObject({ model: 'narrow', reasoning_effort: 'medium' })
      store.aPersonPicked('claude:sign-in', { model: 'wide', effort: 'high' }, tick())
      await wake(pm, worker)
      // ⛔ **`677`/`682`'s wake re-read of the standing choice is gone**: it took `wide` here.
      expect(lastResume().model).toBe('narrow')
      expect(lastResume().reasoningEffort).toBe('medium')
      expect(rowOf(worker).setLive).toBeNull()
    })

    it('⚑ a live EFFORT counts as the person’s act too — the pair stays as recorded', async () => {
      const { pm, worker } = await anEndedWorker('claude', { effort: 'low' })
      store.aPersonPicked('claude:sign-in', { model: 'wide', effort: 'high' }, tick())
      await wake(pm, worker)
      expect(lastResume().model).toBe('narrow')
      expect(lastResume().reasoningEffort).toBe('low')
    })

    it('⚑ inbox 4 · an effort-only value beside a recorded model is not applied', async () => {
      const { pm, worker } = await anEndedWorker('claude')
      // ⚑ **D-042 — `682`'s effort-only choice is no default** (a default is a model and its effort),
      // so only the column can still hold one, written before D-042; the fold reads it as none.
      db.prepare(`UPDATE agent_identity SET model_choice = ? WHERE slug = 'worker'`).run(
        '{"provider":"claude","model":null,"effort":"low"}',
      )
      await wake(pm, worker)
      expect(lastResume().reasoningEffort).toBe('medium')
      expect(lastResume().model).toBe('narrow')
    })

    it('⛔ changing the identity provider leaves the conversation’s recorded provider and pair', async () => {
      const { pm, worker } = await anEndedWorker('claude')
      expect(store.setAgentProvider('worker', 'codex')).toBe(true)
      store.aPersonPicked('claude:sign-in', { model: 'wide', effort: 'high' }, tick())
      await wake(pm, worker)
      expect(lastResume().model).toBe('narrow')
      expect(world.resumed.at(-1)?.provider).toBe('claude')
    })

    it('requires a named pair to reopen a conversation whose model is missing', async () => {
      const { pm, worker } = await anEndedWorker('claude')
      store.setModel(worker, null)
      store.setReasoningEffort(worker, null)
      expect(store.setAgentProvider('worker', 'codex')).toBe(true)
      store.aPersonPicked('claude:sign-in', { model: 'wide', effort: 'high' }, tick())

      const piece = store.piecesOwnedBy(worker).find((one) => one.giver === pm)?.label
      const message = await answerOn(agentToolsFor(host, pm), 'message_agent', {
        agent: worker,
        text: 'carry on',
        kind: 'follow-up',
        piece,
      })
      expect(structured(message)).toMatchObject({
        outcome: 'refused',
        rail: 'name-the-connection-and-model',
      })
      expect(message.text).toContain('Claude: wide, narrow')
      await expect(host.reopenForAPerson(worker, window, null)).rejects.toThrow(
        'Choose a connection and model to continue this conversation.',
      )
      expect(world.resumed).toEqual([])
      expect(rowOf(worker)).toMatchObject({ model: null, reasoning_effort: null })

      await host.reopenForAPerson(worker, window, null, 'reopen', {
        connectionId: 'claude:sign-in',
        model: 'narrow',
        effort: 'medium',
      })
      expect(lastResume()).toMatchObject({ model: 'narrow', reasoningEffort: 'medium' })
      expect(rowOf(worker)).toMatchObject({ model: 'narrow', reasoning_effort: 'medium' })
    })

    // ⚑ **D-017 — `inbox 4 CONTROL · with no choice in play the wake’s answer is what it always was`
    // is gone with that answer** (`resume_agent`'s). What a wake with nothing chosen SENDS is
    // `a-spawn-reaches-the-provider-with-a-persons-model.test.ts`' own control.

    it('🔴 inbox 5 · a recorded model whose effort was left to the provider is SENT that model’s own default — and records it', async () => {
      // ⚑ **The hazard, planted**: the thread ran `wide` at `high`, so it HOLDS an effort (Codex
      // keeps it across a resume — `677` D2).
      const { pm, worker } = await anEndedWorker('codex', undefined, {
        model: 'wide',
        effort: 'high',
      })
      expect(rowOf(worker).reasoning_effort).toBe('high')
      world.lists['worker/codex'] = [NARROW, WIDE]
      // ⚑ **D-042 · R1** — a recorded MODEL with no effort beside it (what a pre-D-042 launch that
      // left the effort to the provider wrote) is resolved at the wake: its row's own default.
      store.setModel(worker, 'narrow')
      store.setReasoningEffort(worker, null)
      await wake(pm, worker)
      expect(lastResume().model).toBe('narrow')
      expect(lastResume().reasoningEffort).toBe('medium')
      expect(rowOf(worker).reasoning_effort).toBe('medium')
    })

    it('⚑ inbox 5 → D-042 · R5 · what the provider REPORTS is kept beside the selected pair — never written over it', async () => {
      // ⚑ **D-042 moved inbox 5's second half**: the effort the provider reports it kept was written
      // over `reasoning_effort` (the selected pair); R5 keeps the report in its own columns, so a
      // card can say both. ⚑ A model named alone whose list row names its effort is the case above;
      // one the provider's rows do not hold (a person added it, or the list lacks it) runs at its
      // row's default where it has one, else the provider's default effort — and refuses the launch
      // (F2, `nothing-names-a-model`) only where that is unnamed too: Codex's list could not be
      // read, or marks no default at an effort (Claude's is `high`, by name).
      // ⚑ **UNPINNED since D-042 — the retired half's own row**: a model the provider's list DOES
      // hold, offering efforts but naming no default (a Claude row without `high`, a Codex row with
      // an empty `defaultReasoningEffort`), is neither refused nor named one — R1 sends it with NO
      // effort (`theEffortOfAModelNamedAlone` hands back the row's `null`; `theSettingNamed` too).
      // Passed to DEV as a product defect; its case lands beside the WHOLE-pair control below once
      // the fallback or the refusal is ruled.
      const { pm, worker } = await anEndedWorker('codex', undefined, {
        model: 'wide',
        effort: 'high',
      })
      world.reportsItKept = { model: 'wide-2026-09', effort: 'xhigh' }
      const turns = turnsIn(worker)
      await wake(pm, worker)
      expect([lastResume().model, lastResume().reasoningEffort]).toEqual(['wide', 'high'])
      // ⚑ Read once the woken turn is over — the moment its CONTROL below reads nothing: the pump
      // keeps the report as it delivers each event, and the turn's row is appended in that same call.
      await waitFor(() => turnsIn(worker) > turns, 'the woken turn to end')
      expect(rowOf(worker)).toMatchObject({
        model: 'wide',
        reasoning_effort: 'high',
        reported_model: 'wide-2026-09',
        reported_effort: 'xhigh',
      })
    })

    it('⛔ inbox 5 CONTROL · a provider that reports nothing leaves the row saying nothing was reported', async () => {
      const { pm, worker } = await anEndedWorker('codex', undefined, {
        model: 'wide',
        effort: 'high',
      })
      const turns = turnsIn(worker)
      await wake(pm, worker)
      // ⛔ **Not read at the resume**: R5's report is kept as the pump delivers each event, so a
      // null read before the woken conversation's events were delivered proves nothing. Its twin
      // above holds the report at this same moment.
      await waitFor(() => turnsIn(worker) > turns, 'the woken turn to end')
      expect(rowOf(worker)).toMatchObject({
        model: 'wide',
        reasoning_effort: 'high',
        reported_model: null,
        reported_effort: null,
      })
    })

    it('⛔ inbox 5 CONTROL · a row that names its WHOLE pair is not asked for a default — no list, the pair sent as recorded', async () => {
      // ⚑ **D-042 · R1** — its give named `narrow`, and the start recorded the effort it ran at.
      const { pm, worker } = await anEndedWorker('codex')
      expect(rowOf(worker)).toMatchObject({ model: 'narrow', reasoning_effort: 'medium' })
      world.lists['worker/codex'] = [NARROW, WIDE]
      world.listed = []
      await wake(pm, worker)
      expect([lastResume().model, lastResume().reasoningEffort]).toEqual(['narrow', 'medium'])
      expect(world.listed).toEqual([])
    })

    it('wakes on the recorded pair when the catalogue now omits it', async () => {
      anAgent('worker', 'codex')
      const pm = await aPmOn('codex', 'auto')
      world.lists['worker/codex'] = new Error('network is down')
      const given = await answerOn(agentToolsFor(host, pm), 'give_work', {
        ...newConversationGive('worker', 'work', 'go'),
        provider: 'codex',
        connectionId: 'codex:sign-in',
        model: 'wide',
        effort: 'high',
      })
      expect(structured(given).outcome, given.text).toBe('ok')
      const worker = structured(given).agent as string
      expect(rowOf(worker)).toMatchObject({ model: 'wide', reasoning_effort: 'high' })
      await waitFor(() => turnsIn(worker) > 0, 'the work’s turn to end')
      await stopAgain(worker)
      world.lists['worker/codex'] = [NARROW]
      await wake(pm, worker)
      // 🔴 **D-042 · R1 reverses `682`'s *"not asked for again"***: every start names the row's pair,
      // so the wake asks for `wide` at `high` — both keys — and a provider that refuses it says so in
      // its own words (R3, D-039).
      expect([lastResume().model, lastResume().reasoningEffort]).toEqual(['wide', 'high'])
      expect(rowOf(worker)).toMatchObject({ model: 'wide', reasoning_effort: 'high' })
    })

    it('an effort recorded alone does not satisfy the reopen choice', async () => {
      const { pm, worker } = await anEndedWorker('claude')
      store.setModel(worker, null)
      store.setReasoningEffort(worker, 'low')
      await expect(host.reopenForAPerson(worker, window, null)).rejects.toThrow(
        'Choose a connection and model to continue this conversation.',
      )
      expect(world.resumed).toEqual([])
      expect(rowOf(worker)).toMatchObject({ model: null, reasoning_effort: 'low' })

      await host.reopenForAPerson(worker, window, null, 'reopen', {
        connectionId: 'claude:sign-in',
        model: 'wide',
        effort: 'high',
      })
      expect(lastResume()).toMatchObject({ model: 'wide', reasoningEffort: 'high' })
      expect(rowOf(worker)).toMatchObject({ model: 'wide', reasoning_effort: 'high' })
      await stopAgain(worker)
      await wake(pm, worker)
      expect(lastResume()).toMatchObject({ model: 'wide', reasoningEffort: 'high' })
    })

    it('🔴 a conversation whose row recorded `high` wakes on `high` — the new fallback reaches only what named nothing', async () => {
      const { pm, worker } = await anEndedWorker('claude')
      // ⚑ The pair every Claude conversation once started on, planted on its row.
      store.setModel(worker, 'default')
      store.setReasoningEffort(worker, 'high')
      await wake(pm, worker)
      expect([lastResume().model, lastResume().reasoningEffort]).toEqual(['default', 'high'])
      expect(rowOf(worker)).toMatchObject({ model: 'default', reasoning_effort: 'high' })
    })
  })

  /* ──────────────────────────────────────────── §5 · inbox 9 — the probe's real reason ── */
  describe('§5 · inbox 9 — a sign-in failure is `refused`, in its own words', () => {
    it('🔴 a Claude machine login that is unavailable is NOT `closing` — the reason is the provider’s', async () => {
      failSignIn = true
      const menu = await bothLists('brobot')
      expect(menu.claude).toEqual({
        ok: false,
        reason: 'refused',
        detail: 'Claude machine login unavailable: not signed in',
        setupRequired: true,
      })
      // ⚑ …and the provider that could answer still did.
      expect(menu.codex.ok).toBe(true)
    })
  })
})
