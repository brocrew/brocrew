import { expect, vi } from 'vitest'
import { RecordingSink, neutralHostDeps } from '../lib/host-fixture'
import { seedHistoricalSuccessor } from '../lib/historical-replacement'
import type { TranscriptEvent } from '../../src/shared/conversation-events'
import { RuntimeHost as GiverNoticeHost } from './giver-notice-host'
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { ResumeError } from '@brobot2/runtime'
import { FakeProviderSessions, FakeRuntime } from '@brobot2/runtime/testing'
import type {
  ProviderRuntimeContext,
  SessionHandle,
  ResumeOptions,
  SessionRef,
  StartOptions,
} from '@brobot2/runtime'
import type { FakeSessionHandle } from '@brobot2/runtime/testing'
import { compatibilityConnectionId, type Provider } from '@brobot2/shared'
import { openDatabase, type AppDatabase } from '../../src/main/db/connection'
import { applyMigrations } from '../../src/main/db/migrate'
import { createSessionStore, type SessionStore } from '../../src/main/db/session-store'
import {
  readProfileExecution,
  writeProfileExecution,
  type KeptProfileExecution,
  type ProfileExecution,
} from '../../src/main/profile-execution-file'
import { agentCallerId, agentToolsFor, type ToolName } from '../../src/main/runtime/agent-tools'
import { RuntimeHost, type GiveOutcome } from './test-host'
import { resourcesRoot } from '../../src/main/resources/resources'
import { resolveSessionCwd } from '../../src/main/runtime/scratch-cwd'
import { withADoor, type DoorPieces } from './a-door'
import { theFirstFreeName } from '../lib/the-first-free-name'

/**
 * A data folder with a database and a services list, and hosts over it, for the tests of service
 * profiles. Fictional agents only; no provider runs: every start is a fake one, and is counted.
 */

const here = dirname(fileURLToPath(import.meta.url))
const migrationsDir = join(here, '../../src/main/db/migrations')

/** 2026-10-11 15:00 UTC. */
const NOW = 1_791_730_800_000

/** Which writes of the services list fail: none, every one, or those holding this field. */
type WritesFail = 'none' | 'all' | keyof ProfileExecution

export interface AServiceWorld {
  readonly folder: string
  readonly db: AppDatabase
  readonly store: SessionStore
  readonly window: RecordingSink
  /** Every provider start a host asked for, by the profile it ran as. */
  readonly startedAs: string[]
  /** The provider home of each start in {@link startedAs}, in the same order. */
  readonly startedIn: string[]
  /** Every home preparation, including model-list probes. */
  readonly preparedIn: string[]
  readonly listedOn: Provider[]
  /**
   * Every turn handed to a provider this world started or resumed, in order: the profile it ran as,
   * its words, and the model and effort in force for that turn.
   */
  readonly sent: {
    readonly as: string
    readonly words: string
    readonly model: string | null
    readonly effort: string | null
  }[]
  writesFail: WritesFail
  startsFail: boolean | Error
  failNextResumeFor: string | null
  /** While set, every resume of a conversation of this agent fails. */
  resumesFailFor: string | null
  /** The fictional provider no longer holds conversations of this agent. */
  resumesAreGoneFor: string | null
  /** While set, every provider start waits for it before it goes on. */
  startsWait: Promise<void> | null
  /** While set, every provider resume waits for it before it goes on, and counts as asked. */
  resumesWait: Promise<void> | null
  /** Configure a resumed double before the host sees its handle. */
  onResumed: ((profile: string, handle: SessionHandle) => void) | null
  /** How many resumes this world's providers have been asked for. */
  resumesAsked: number
  /** Every provider handle this world started or resumed, in order, by the profile it runs as. */
  readonly handles: { readonly as: string; readonly handle: FakeSessionHandle }[]
  /** While set, every turn a provider takes stays working until it is released. */
  turnsWait: Promise<void> | null
  /**
   * While set, every send a provider takes has begun its turn but does not settle until it is
   * released, so the words are still being handed over.
   */
  sendsSettle: Promise<void> | null
  /**
   * While set, every stop a provider is asked for waits for it before it is taken — and then stops
   * whatever turn is open, as Claude's stop does once its answer is late.
   */
  stopsWait: Promise<void> | null
  /**
   * Whether a stop that waited for {@link stopsWait} stops only the turn it was asked of, as Codex
   * addresses its stop, rather than whatever turn is open then, as Claude's late stop does.
   */
  stopsAddressTheirTurn: boolean
  /**
   * Whether the providers a host starts from now on check their sign-in, which the double does not:
   * each check waits for {@link signInWait}, then finds it unchanged.
   */
  signInsChecked: boolean
  /** While set, every sign-in check, the last wait before held words go, waits for it. */
  signInWait: Promise<void> | null
  /** How many sign-in checks were made, and how many of them go by {@link signInWait}. */
  signInChecks: number
  signInChecksLetThrough: number
  /**
   * While set, every sign-in check of a provider running as this agent finds it moved on, until a
   * new life of that agent starts, on the current one.
   */
  signInMovedFor: string | null
  /** Every stop a provider was asked for, by the profile it runs as. */
  readonly stopsAsked: string[]
  /**
   * Every stop a provider was asked to make explicit, ending every command the stopped turn
   * started, by the profile it runs as. The double has no such commands of its own.
   */
  readonly explicitStops: string[]
  /** Every model list a provider was asked for, by the profile whose home asked it. */
  readonly listedFor: string[]
  /** While set, every model list a provider is asked for waits for it before it is answered. */
  listsWait: Promise<void> | null
  /** Every model list a provider is asked for fails. */
  listsFail: boolean
  /** The newest provider handle this world started or resumed as `profile`, as the host holds it. */
  handleOf(profile: string): SessionHandle
  /** While set, every send a provider takes waits for it once its words are in, before it settles. */
  sendFinishesWait: Promise<void> | null
  sendReturnsError: boolean
  clock: number
  /** How far the clock moves at each reading: 0 holds it still. */
  clockStep: number
  /**
   * A host over this data folder: the only app on it, with services on, unless said otherwise. The
   * switch is set in the services list as the host starts, as a person's choice would leave it.
   */
  aHost(opts?: {
    owned?: boolean
    retiredServicesOff?: true
    deferStartupUntilFirstList?: boolean
    store?: SessionStore
    archived?: ConstructorParameters<typeof RuntimeHost>[0]['archived']
    interruptWaitMs?: number
    closeDrainTimeoutMs?: number
    deliveryWaitMs?: number
    startGapMs?: number
    launchTimeoutMs?: number
    beforePreparingHome?: (profile: string | undefined) => Promise<void> | undefined
    windowWriterStamp?: ConstructorParameters<typeof RuntimeHost>[0]['windowWriterStamp']
    windowReader?: ConstructorParameters<typeof RuntimeHost>[0]['windowReader']
    limitsWriterStamp?: ConstructorParameters<typeof RuntimeHost>[0]['limitsWriterStamp']
    listProfiles?: (provider?: Provider) => string[]
    connectionFor?: DoorPieces['connectionFor']
    prepareProviderHome?: ConstructorParameters<typeof RuntimeHost>[0]['prepareProviderHome']
    modelRows?: (
      provider: Provider,
      context: ProviderRuntimeContext,
      connectionId?: string,
    ) => ReturnType<FakeRuntime['listModels']>
    /** Each launch gets its own runtime, which lists models for the connection it was made for. */
    launchesPerConnection?: true
    readInstructions?: ConstructorParameters<typeof RuntimeHost>[0]['readInstructions']
    announce?: ConstructorParameters<typeof RuntimeHost>[0]['announce']
    statesMoved?: ConstructorParameters<typeof RuntimeHost>[0]['statesMoved']
    /** Where the person's pause is kept; without it a launch knows nothing of an earlier one. */
    pause?: ConstructorParameters<typeof RuntimeHost>[0]['pause']
  }): RuntimeHost
  /** An agent made now, on Claude unless `provider` says otherwise, kept as a service unless `kind` does. */
  anAgent(
    slug: string,
    kind?: 'service' | 'normal' | 'nothing kept',
    provider?: Provider,
  ): { readonly id: string; readonly createdAt: number }
  /** What the services list keeps for an identity. */
  kept(identity: string): ProfileExecution | undefined
  /** The services list is lost: nothing kept, while the database still holds what it named. */
  loseTheKept(): void
  conversationsRecorded(): number
  seedHistoricalSuccessor(
    previous: string,
    successor: string,
    history?: 'complete' | 'reverse-only',
  ): string
  /** A conversation a person opens as `profile`, running, owning its root. */
  aPersonOpens(host: RuntimeHost, profile: string): Promise<string>
  /** A worker already recorded by an older version, with its fictional provider session. */
  aRecordedWorker(giver: string, profile: string, number?: number): Promise<string>
  /** `caller` gives `profile` a piece, as an agent gives one. */
  gives(
    host: RuntimeHost,
    caller: string,
    profile: string,
    more?: Record<string, unknown>,
  ): Promise<GiveOutcome>
  /** The rows of a conversation's ledger, oldest first. */
  ledger(conversation: string): TranscriptEvent[]
  cleanUp(): Promise<void>
}

export function aServiceWorld(fixture: { holderReminders?: 'declined' } = {}): AServiceWorld {
  const folder = mkdtempSync(join(tmpdir(), 'brobot2-a-service-'))
  const db = openDatabase(join(folder, 'brobot2.sqlite'))
  applyMigrations(db, migrationsDir)
  const hosts: RuntimeHost[] = []
  const issued = new FakeProviderSessions()
  let keptLost = false
  const services = new Set<string>()
  const world: AServiceWorld = {
    folder,
    db,
    store: undefined as unknown as SessionStore,
    window: new RecordingSink('webContents:1'),
    startedAs: [],
    startedIn: [],
    preparedIn: [],
    listedOn: [],
    sent: [],
    writesFail: 'none',
    startsFail: false,
    failNextResumeFor: null,
    resumesFailFor: null,
    resumesAreGoneFor: null,
    startsWait: null,
    resumesWait: null,
    onResumed: null,
    resumesAsked: 0,
    handles: [],
    turnsWait: null,
    sendsSettle: null,
    stopsWait: null,
    stopsAddressTheirTurn: false,
    signInsChecked: false,
    signInWait: null,
    signInChecks: 0,
    signInChecksLetThrough: 0,
    signInMovedFor: null,
    stopsAsked: [],
    explicitStops: [],
    listedFor: [],
    listsWait: null,
    listsFail: false,
    handleOf(profile) {
      const kept = world.handles.filter((each) => each.as === profile).at(-1)
      if (kept === undefined) throw new Error(`no provider was started as ${profile}`)
      return kept.handle
    },
    sendFinishesWait: null,
    sendReturnsError: false,
    clock: NOW,
    clockStep: 1,
    aHost(opts = {}) {
      const tick = (): number => {
        const read = world.clock
        world.clock += world.clockStep
        return read
      }
      const profileOf = (home: string): string => basename(dirname(home))
      const itsTurnsKept = (
        handle: Awaited<ReturnType<FakeRuntime['start']>>,
        as: string,
      ): typeof handle => {
        world.handles.push({ as, handle })
        // A new life starts on the current sign-in.
        if (world.signInMovedFor === as) world.signInMovedFor = null
        // The double's turn, held working while the world says so: its drive is the double's own.
        const internals = handle as unknown as {
          driveTurn(text: string, turnId: number): Promise<void>
        }
        const drive = internals.driveTurn.bind(handle)
        internals.driveTurn = async (text, turnId) => {
          if (world.turnsWait !== null) await world.turnsWait
          return drive(text, turnId)
        }
        const machine = (handle as unknown as { machine: { activeTurnId: number | null } }).machine
        const interrupt = handle.interrupt.bind(handle)
        handle.interrupt = async () => {
          world.stopsAsked.push(as)
          const askedOf = machine.activeTurnId
          if (world.stopsWait !== null) await world.stopsWait
          if (world.stopsAddressTheirTurn && machine.activeTurnId !== askedOf) return
          return interrupt()
        }
        ;(
          handle as unknown as { endEverythingTheTurnStarted: () => void }
        ).endEverythingTheTurnStarted = () => {
          world.explicitStops.push(as)
        }
        if (world.signInsChecked) {
          ;(handle as unknown as { checkSignIn: () => Promise<boolean> }).checkSignIn =
            async () => {
              world.signInChecks += 1
              if (world.signInWait !== null && world.signInChecks > world.signInChecksLetThrough) {
                await world.signInWait
              }
              return world.signInMovedFor === as
            }
        }
        const send = handle.send.bind(handle)
        handle.send = async (...args: Parameters<typeof send>) => {
          await send(...args)
          if (world.sendsSettle !== null) await world.sendsSettle
          // The pair a turn runs on is taken up as it begins, so it is read once the send is in.
          const { model, reasoningEffort } = handle.settings
          world.sent.push({
            as,
            words: args[0],
            model: model.effective ?? null,
            effort: reasoningEffort.effective ?? null,
          })
          if (world.sendFinishesWait !== null) await world.sendFinishesWait
          if (world.sendReturnsError) throw new Error('fictional send confirmation lost')
        }
        return handle
      }
      class ProviderOfThisWorld extends FakeRuntime {
        connectionId?: string
        override async start(options: StartOptions): ReturnType<FakeRuntime['start']> {
          const as = profileOf(options.providerHome)
          world.startedAs.push(as)
          world.startedIn.push(options.providerHome)
          if (world.startsWait !== null) await world.startsWait
          if (world.startsFail instanceof Error) throw world.startsFail
          if (world.startsFail) throw new Error('the provider could not start')
          return itsTurnsKept(await super.start(options), as)
        }
        override async resume(
          ref: SessionRef,
          options: ResumeOptions,
        ): ReturnType<FakeRuntime['resume']> {
          const as = profileOf(options.providerHome)
          if (world.resumesAreGoneFor === as) {
            throw new ResumeError(ref, 'the fictional conversation is gone', {
              noSuchSession: true,
            })
          }
          const failsOnce = world.failNextResumeFor === as
          if (failsOnce) world.failNextResumeFor = null
          if (failsOnce || world.resumesFailFor === as) {
            throw new Error('the provider could not start')
          }
          world.resumesAsked++
          if (world.resumesWait !== null) await world.resumesWait
          const handle = itsTurnsKept(await super.resume(ref, options), as)
          world.onResumed?.(as, handle)
          return handle
        }
        override async listModels(
          context: ProviderRuntimeContext,
        ): ReturnType<FakeRuntime['listModels']> {
          world.listedFor.push(profileOf(context.providerHome))
          world.listedOn.push(this.provider)
          if (world.listsWait !== null) await world.listsWait
          if (world.listsFail) throw new Error('the provider could not list its models')
          if (opts.modelRows !== undefined)
            return opts.modelRows(this.provider, context, this.connectionId)
          return super.listModels(context)
        }
      }
      const prepareHome =
        opts.prepareProviderHome ??
        ((provider: Provider, profileId?: string) => {
          const home = join(folder, 'provider-homes', profileId ?? 'default', provider)
          world.preparedIn.push(home)
          mkdirSync(home, { recursive: true })
          return opts.beforePreparingHome?.(profileId)?.then(() => home) ?? home
        })
      const switched = readProfileExecution(db)
      if (opts.retiredServicesOff === true && switched.readable && !keptLost) {
        writeProfileExecution(db, { ...switched.kept, servicesOff: true })
      }
      const Host = fixture.holderReminders === 'declined' ? GiverNoticeHost : RuntimeHost
      const host = new Host(
        withADoor({
          store: opts.store ?? world.store,
          deferStartupUntilFirstList: opts.deferStartupUntilFirstList ?? false,
          ...neutralHostDeps(() => folder),
          ...(opts.archived === undefined ? {} : { archived: opts.archived }),
          ...(opts.pause === undefined ? {} : { pause: opts.pause }),
          resourcesRoot: () => resourcesRoot(folder),
          createRuntime: (provider: Provider) =>
            new ProviderOfThisWorld(provider, { sessions: issued }),
          ...(opts.connectionFor === undefined ? {} : { connectionFor: opts.connectionFor }),
          prepareProviderHome: prepareHome,
          ...(opts.launchesPerConnection === undefined
            ? {}
            : {
                prepareProviderLaunch: async (
                  provider: Provider,
                  profileId: string,
                  connection?: { readonly id: string },
                ) => {
                  const runtime = new ProviderOfThisWorld(provider, { sessions: issued })
                  runtime.connectionId = connection?.id
                  return { home: await prepareHome(provider, profileId), runtime }
                },
              }),
          providerHomePath: (provider: Provider) => join(folder, 'provider-homes', provider),
          ...(opts.listProfiles === undefined ? {} : { listProfiles: opts.listProfiles }),
          ...(opts.readInstructions === undefined
            ? {}
            : { readInstructions: opts.readInstructions }),
          resolveCwd: (sessionId, requested) => resolveSessionCwd(folder, sessionId, requested),
          newSessionId: () => `sess_${String(tick())}`,
          ...(opts.windowWriterStamp === undefined
            ? {}
            : { windowWriterStamp: opts.windowWriterStamp }),
          ...(opts.windowReader === undefined ? {} : { windowReader: opts.windowReader }),
          ...(opts.limitsWriterStamp === undefined
            ? {}
            : { limitsWriterStamp: opts.limitsWriterStamp }),
          now: tick,
          readProviderConfig: (_provider, home) => ({
            home,
            homeEnv: 'CLAUDE_CONFIG_DIR',
            model: 'm',
            authNote: null,
            files: [],
          }),
          profileExecution: {
            read: () => readProfileExecution(db),
            write: (kept: KeptProfileExecution) => {
              const field = world.writesFail
              const failing =
                field === 'all' ||
                (field !== 'none' &&
                  Object.values(kept.profiles).some((entry) => entry[field] !== undefined))
              if (failing) throw new Error('the disk is full')
              writeProfileExecution(db, kept)
            },
            owned: opts.owned ?? true,
          },
          ...(opts.announce === undefined ? {} : { announce: opts.announce }),
          ...(opts.statesMoved === undefined ? {} : { statesMoved: opts.statesMoved }),
          ...(opts.interruptWaitMs === undefined ? {} : { interruptWaitMs: opts.interruptWaitMs }),
          ...(opts.closeDrainTimeoutMs === undefined
            ? {}
            : { closeDrainTimeoutMs: opts.closeDrainTimeoutMs }),
          ...(opts.deliveryWaitMs === undefined ? {} : { deliveryWaitMs: opts.deliveryWaitMs }),
          ...(opts.startGapMs === undefined ? {} : { startGapMs: opts.startGapMs }),
          ...(opts.launchTimeoutMs === undefined ? {} : { launchTimeoutMs: opts.launchTimeoutMs }),
        }),
      )
      hosts.push(host)
      return host
    },
    anAgent(slug, kind = 'service', provider = 'claude') {
      const made = world.store.createAgentIdentity({ slug, provider }, { by: 'a-person' })
      if (made === null) throw new Error(`${slug} already exists`)
      if (kind === 'service') services.add(slug)
      if (kind !== 'nothing kept') {
        const read = readProfileExecution(db)
        if (!read.readable) throw new Error(read.why)
        writeProfileExecution(db, {
          ...read.kept,
          profiles: {
            ...read.kept.profiles,
            [made.id]: { kind, identityCreatedAt: made.createdAt },
          },
        })
      }
      return { id: made.id, createdAt: made.createdAt }
    },
    loseTheKept() {
      keptLost = true
      db.exec('DELETE FROM profile_execution; DELETE FROM profile_execution_state')
    },
    kept(identity) {
      const read = readProfileExecution(db)
      if (!read.readable) throw new Error(read.why)
      return read.kept.profiles[identity]
    },
    conversationsRecorded() {
      return (db.prepare('SELECT COUNT(*) AS n FROM provider_session').get() as { n: number }).n
    },
    seedHistoricalSuccessor(previous, successor, history) {
      const row = world.store.recordedOne(previous)
      if (row?.profileId == null) throw new Error(`no recorded profile for ${previous}`)
      return seedHistoricalSuccessor(
        world.store,
        previous,
        successor,
        world.clock++,
        { sessions: issued, home: join(folder, 'provider-homes', row.profileId, row.provider) },
        history,
      )
    },
    async aPersonOpens(host, profile) {
      const { sessionId } = await host.createSession(
        { provider: 'claude', profileId: profile, cwd: folder, approvalMode: 'ask' },
        world.window,
      )
      return sessionId
    },
    async aRecordedWorker(giver, profile, number = 1) {
      const identity = world.store.agentIdentities().find((one) => one.slug === profile)
      const read = readProfileExecution(db)
      if (identity === undefined || !read.readable) throw new Error('the worker profile is missing')
      const entry = read.kept.profiles[identity.id]
      if (entry?.kind !== 'normal') throw new Error('the worker needs a normal profile')
      const providerHome = join(folder, 'provider-homes', profile, 'claude')
      const provider = new FakeRuntime('claude', { sessions: issued })
      const model = 'fake-claude-a'
      const handle = await provider.start({
        providerHome,
        cwd: folder,
        approvalMode: 'auto',
        model,
      })
      const id = `sess_${String(world.clock++)}`
      world.store.create({
        id,
        provider: 'claude',
        connectionId: compatibilityConnectionId('claude', 'sign-in'),
        model,
        cwd: folder,
        approvalMode: 'auto',
        profileId: profile,
        parentSessionId: giver,
        worker: { identity: identity.id, identityCreatedAt: identity.createdAt, giver, number },
      })
      world.store.append(
        id,
        1,
        { type: 'session', state: 'started', ref: handle.ref },
        world.clock++,
      )
      // The worker took a turn before it was recorded, so its provider holds a thread to resume.
      world.store.append(
        id,
        2,
        { type: 'user_turn', text: 'an earlier brief' } as never,
        world.clock++,
      )
      await handle.close()
      const pools = entry.workerPools ?? []
      const pool = pools.find((one) => one.giver === giver)
      writeProfileExecution(db, {
        ...read.kept,
        profiles: {
          ...read.kept.profiles,
          [identity.id]: {
            ...entry,
            workerPools: [
              ...pools.filter((one) => one.giver !== giver),
              {
                giver,
                nextNumber: number + 1,
                workers: [...(pool?.workers ?? []), { conversation: id, number, phase: 'bound' }],
              },
            ],
          },
        },
      })
      return id
    },
    gives(host, caller, profile, more = {}) {
      const service = services.has(profile) ? world.store.agentIdentityOf(profile) : null
      const kept = service === null ? null : readProfileExecution(db)
      const provider = service === null ? null : world.store.providerOf(profile)
      const firstGive =
        service !== null &&
        kept?.readable === true &&
        kept.kept.profiles[service.id]?.serviceConversation === undefined &&
        provider !== null
          ? {
              connectionId: compatibilityConnectionId(provider, 'sign-in'),
              model: `fake-${provider}-a`,
            }
          : {}
      return host.giveWork(
        {
          profile,
          title: 'Book the room',
          brief: 'book the meeting room for Tuesday',
          definition_of_done: 'The room is booked and the confirmation is recorded.',
          ...(services.has(profile) || 'to' in more
            ? {}
            : { to: 'new', conversation_title: 'Room booking' }),
          ...firstGive,
          ...more,
        },
        { ownerId: agentCallerId(caller) },
      )
    },
    ledger(conversation) {
      return world.store.events(conversation).map((row) => row.event)
    },
    async cleanUp() {
      for (const host of hosts) await host.closeAll()
      db.close()
      rmSync(folder, { recursive: true, force: true })
    },
  }
  ;(world as { store: SessionStore }).store = createSessionStore(
    db,
    () => {
      const read = world.clock
      world.clock += world.clockStep
      return read
    },
    undefined,
    theFirstFreeName,
  )
  return world
}

/** Two ordinary profiles and the person's opened giver, using the existing service world. */
export async function aGiverAndHelper() {
  const world = aServiceWorld()
  world.anAgent('giver', 'normal')
  world.anAgent('helper', 'normal')
  const host = world.aHost()
  const giver = await world.aPersonOpens(host, 'giver')
  return { world, host, giver }
}

export async function openServiceAndTwoCallers(
  world: AServiceWorld,
): Promise<{ host: RuntimeHost; first: string; second: string }> {
  world.anAgent('browser-driver')
  world.anAgent('caller', 'nothing kept')
  world.anAgent('other-caller', 'nothing kept')
  const host = world.aHost()
  return {
    host,
    first: await world.aPersonOpens(host, 'caller'),
    second: await world.aPersonOpens(host, 'other-caller'),
  }
}

export function acceptedGive(outcome: GiveOutcome): Extract<GiveOutcome, { ok: true }> {
  if (!outcome.ok) throw new Error(`refused (${outcome.refusal.rail}): ${outcome.refusal.reason}`)
  return outcome
}

/** One tool call as a conversation of `host` makes it: what it structured, and its sentence. */
export async function callAs(
  host: RuntimeHost,
  conversation: string,
  name: ToolName,
  args: Record<string, unknown>,
): Promise<{ structured: Record<string, unknown>; text: string }> {
  const tool = agentToolsFor(host, conversation).tools.find((one) => one.name === name)
  if (tool === undefined) throw new Error(`no such tool: ${name}`)
  const result = await tool.call(args)
  return { structured: result.structured as Record<string, unknown>, text: result.text }
}

export async function aServiceAndCaller(world: AServiceWorld, opts: { auto?: boolean } = {}) {
  world.anAgent('browser-driver')
  world.anAgent('caller', 'nothing kept')
  if (opts.auto === true) world.store.setDefaultApprovalMode('auto')
  const host = world.aHost()
  return { host, caller: await world.aPersonOpens(host, 'caller') }
}

export async function aServiceWithHeldFirstBrief(world: AServiceWorld) {
  const { host, caller } = await aServiceAndCaller(world)
  let release = (): void => {}
  world.startsWait = new Promise((done) => {
    release = done
  })
  const one = await world.gives(host, caller, 'browser-driver')
  if (!one.ok) throw new Error(`refused (${one.refusal.rail}): ${one.refusal.reason}`)
  await vi.waitFor(() => {
    expect(world.startedAs).toContain('browser-driver')
  })
  return {
    host,
    caller,
    one,
    release: () => {
      world.startsWait = null
      release()
    },
  }
}
