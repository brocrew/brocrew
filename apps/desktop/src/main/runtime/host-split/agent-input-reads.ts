import type { LaunchedAgent } from '../../agent-launch'
import { type Provider, providerDescriptor } from '@brobot2/shared'
import {
  allProviderCapabilities,
  type AgentToolset,
  type LaunchSetting,
  type ProviderCommand,
  type ContextReading,
} from '@brobot2/runtime'
import { askMeansIn } from '../../../shared/what-ask-does'
import type { RuntimeHostDeps } from '../host-dependencies'
import type { InstructionContext, TheBuildRunning } from '../factory-text'
import type { PreparedBuiltInSkills } from '../../skills/prepare-built-in-skills'
import type {
  WhatALaunchGave,
  WhatThisAgentWasGiven,
  WhatTheModelGot,
} from '../../../shared/what-this-agent-was-given'
import {
  whatThisLaunchGave,
  aLaunchRecordIn,
  whatItWasGiven,
  type AnEarlierMessage,
  oneMessageAsTheModelGotIt,
} from '../what-this-agent-was-given'
import { providerKnowledge } from '../../providers/index'
import { errorMessage } from '@brobot2/runtime/wire-values'
import { relative, resolve as resolvePath, isAbsolute } from 'node:path'
import { SessionUnavailable } from '../session-unavailable'
import { savedMethodsUseOf } from '../../saved-methods'
import { foldProfileName } from '../../../shared/identity'
import { externalMcpContext } from './server-requests'
import { readAgentMemoryPaged, type AgentMemoryInputs } from '../agent-memory'
import { AGENT_MEMORY_NOTES_SHOWN } from '../instructions'
import type { SnapshotAnswer } from '../../../shared/provider-snapshots'
import type { SessionSlot } from './session-slot'
import { type HostedSession, NO_INSTRUCTIONS } from './hosted-session'
import { instructionsFor } from '../session-disclosures'
import { theMessagesOf, type ProviderVersion } from '../../../shared/runtime-ipc'
import type { TurnAsSent } from '../../../shared/turn-as-sent'
import type { ResumableSession, SessionStore } from '../../db/session-store'
import type { LaunchInstructionFacts } from './launch-instruction-facts'
import type { TurnHandover } from './turn-handover'

type AgentInputReadsDeps = { readonly store: SessionStore } & Pick<
  RuntimeHostDeps,
  'providerHomesRoot' | 'providerSnapshot' | 'readInstructions' | 'readSavedMethodsFor'
>

/** What AgentInputReads reaches in RuntimeHost, each read only when called. */
interface AgentInputReadsHost {
  slots(): ReadonlyMap<string, SessionSlot>
  refusalTranslated(error: unknown, refused?: string): unknown
  now(): number
  agentToolsForSession(sessionId: string): AgentToolset
  runsOnAServer(sessionId: string): boolean
  turnAsSent(sessionId: string, ordinal: number): Promise<TurnAsSent>
  theLeadsItsThreadHolds: TurnHandover['theLeadsItsThreadHolds']
  theBuildRunning(): TheBuildRunning | null
  providerVersions(): Promise<Readonly<Record<Provider, ProviderVersion>>>
  providerHomeFor(
    session: Pick<ResumableSession, 'sessionId' | 'adoptedAt' | 'profileId' | 'provider'>,
  ): string | null
  memoryInputs(profileId: string): AgentMemoryInputs
  instructionContext: LaunchInstructionFacts['instructionContext']
  contextOfConversation(sessionId: string, live?: HostedSession | null): ContextReading | null
}

export class AgentInputReads {
  constructor(
    private readonly readDeps: () => AgentInputReadsDeps,
    private readonly host: AgentInputReadsHost,
  ) {}

  private get deps(): AgentInputReadsDeps {
    return this.readDeps()
  }

  whatALaunchGave(
    provider: Provider,
    sessionId: string,
    /** The toolset the launch handed over, or the one a launch would hand now. */
    toolset: AgentToolset,
    reportedByTheProvider: readonly string[],
    read: ReturnType<NonNullable<RuntimeHostDeps['readInstructions']>> | undefined,
    contextIfUnsaid: () => InstructionContext,
    /** The settings the adapter says it launched with; none for a composition made for a read. */
    launchSettings?: readonly LaunchSetting<string>[],
    builtInSkills?: PreparedBuiltInSkills,
    /** The launched agent's reading of its saved methods; a read for a look asks this machine. */
    readSavedMethods: LaunchedAgent['readSavedMethods'] | undefined = this.deps.readSavedMethodsFor,
  ): WhatALaunchGave | null {
    if (read === undefined) return null
    try {
      const context = read.context ?? contextIfUnsaid()
      // The same reading the turn's words are built from, kept so the person sees what it had.
      const savedMethods =
        context.profileSlug === null
          ? undefined
          : readSavedMethods?.(context.profileSlug, this.host.now())
      return whatThisLaunchGave({
        provider,
        build: context.build ?? null,
        instructions: read.instructions,
        profileFile: read.profileFile ?? null,
        ownInstructionsVersion: this.theVersionRenderedIn(context),
        ownNotesVersion: context.ownNotes?.version ?? null,
        reportedByTheProvider,
        toolset,
        ...(launchSettings === undefined ? {} : { launchSettings }),
        ...(read.textPack === undefined ? {} : { textPack: read.textPack }),
        ...(savedMethods === undefined ? {} : { savedMethods: savedMethodsUseOf(savedMethods) }),
        ...(builtInSkills
          ? {
              builtInSkills: {
                version: builtInSkills.version,
                listed: builtInSkills.context.skills.map((skill) => ({
                  ...skill,
                  descriptionMayBeCut: false,
                  scope: providerKnowledge[provider].skills.builtInScope,
                })),
              },
            }
          : {}),
      })
    } catch (error) {
      console.warn(
        `runtime host could not keep what launch ${sessionId} gave: ${errorMessage(error)}`,
      )
      return null
    }
  }

  private commandsListedSinceItsLaunch(
    sessionId: string,
    launchedAt: number,
  ): {
    readonly commands: readonly ProviderCommand[]
    readonly at: number
    readonly dropped: number
  } | null {
    const row = this.deps.store.newestOfType?.(
      sessionId,
      'provider_commands',
      undefined,
      launchedAt,
    )
    return row?.event.type === 'provider_commands'
      ? { commands: row.event.commands, at: row.at, dropped: row.event.dropped ?? 0 }
      : null
  }

  private whereItStandsNow(sessionId: string): {
    readonly approval: 'ask' | 'auto' | null
    readonly planning: boolean | null
  } {
    const row = this.deps.store.find(sessionId)
    if (row === null) return { approval: null, planning: null }
    return {
      approval: row.approvalMode,
      planning: row.planMode === null ? null : row.planMode && row.planEndedAt === null,
    }
  }

  private theVersionRenderedIn(context: InstructionContext): number | null {
    if (context.profileSlug === null) return null
    if (context.rulesVersion !== undefined) return context.rulesVersion || null
    const rendered = context.configured?.trim() ?? ''
    const versions = this.deps.store.ownInstructionsOf(context.profileSlug).versions
    if (rendered === '') {
      const newest = versions[0]
      return newest !== undefined && newest.text.trim() === '' ? newest.version : null
    }
    return versions.find((one) => one.text.trim() === rendered)?.version ?? null
  }

  private composesInItsOwnHome(providerHome: string): boolean {
    const root = this.deps.providerHomesRoot?.()
    if (root === undefined) return true
    const inside = relative(resolvePath(root), resolvePath(providerHome))
    return inside !== '' && !inside.startsWith('..') && !isAbsolute(inside)
  }

  async whatThisAgentWasGiven(sessionId: string): Promise<WhatThisAgentWasGiven> {
    const live = this.host.slots().get(sessionId)?.session ?? null
    const row = this.deps.store.recordedOne(sessionId)
    if (row === null) {
      throw this.host.refusalTranslated(
        new SessionUnavailable('not-recorded', `session ${sessionId} has no record`),
        'read what an agent was given',
      )
    }
    const provider = row.provider
    const profileSlug = row.profileId === null ? null : foldProfileName(row.profileId)
    // A conversation on a server keeps its folders there; none is read on this Mac.
    const homeHere = this.host.providerHomeFor(row)
    const providerHome = homeHere === null ? null : (live?.providerHome ?? homeHere)
    const imported = row.restoredFromBundle || row.foundInUserHome
    const launchedRow = this.deps.store.newestOfType?.(sessionId, 'launched') ?? null
    const stored = launchedRow?.event.type === 'launched' ? launchedRow.event.given : undefined
    const kept = imported
      ? null
      : (live?.launchGave ?? (stored === undefined ? null : aLaunchRecordIn(stored, provider)))
    const running = live !== null
    const build = this.host.theBuildRunning()
    const composing = (): InstructionContext =>
      this.host.instructionContext(
        row.profileId,
        row.cwd,
        this.deps.store.parentOf(sessionId),
        sessionId,
      )
    // A running launch that kept its record holds all it was told, so its files are not read again.
    const read =
      (kept === null || !running) &&
      providerHome !== null &&
      this.composesInItsOwnHome(providerHome)
        ? this.deps.readInstructions?.(
            provider,
            row.cwd,
            providerHome,
            composing(),
            undefined,
            'a-look',
          )
        : undefined
    let record = kept
    let launch: WhatThisAgentWasGiven['launch']
    if (record !== null) {
      launch = {
        recorded: true,
        at: launchedRow?.at ?? live?.lifeSince ?? this.host.now(),
        build: record.build,
        thisBuild: record.build !== null && build !== null && record.build.commit === build.commit,
        running,
      }
    } else {
      record = this.whatALaunchGave(
        provider,
        sessionId,
        this.host.agentToolsForSession(sessionId),
        providerKnowledge[provider].instructions.given.nativeFiles(row.cwd),
        read,
        composing,
      )
      launch = {
        recorded: false,
        why: imported
          ? 'before-this-build'
          : launchedRow === null
            ? row.adoptedAt !== null
              ? 'before-this-build'
              : 'never-launched'
            : running || stored !== undefined
              ? 'not-kept'
              : 'before-this-build',
        running,
      }
    }
    // The memory page below reads the disk too: never both in one stretch of the main thread.
    if (read !== undefined) await new Promise<void>((resolve) => setImmediate(resolve))
    const versions = (await this.host.providerVersions())[provider]
    const toolInventory = this.deps.store.newestOfType?.(sessionId, 'tool_inventory') ?? null
    const published =
      toolInventory?.event.type === 'tool_inventory'
        ? (toolInventory.event.published?.tools ?? null)
        : null
    const publishedAt = published === null ? null : (toolInventory?.at ?? null)
    const declaredWith =
      providerKnowledge[provider].instructions.given.declaredInstructions?.(
        toolInventory,
        (before) => this.deps.store.newestOfType?.(sessionId, 'tool_inventory', before) ?? null,
      ) ?? null
    const context = this.host.contextOfConversation(sessionId, live)
    const given = whatItWasGiven({
      sessionId,
      provider,
      profileId: row.profileId,
      launch,
      record: record ?? {
        build: null,
        placement: providerDescriptor(provider).contextPlacement,
        profileFile: null,
        ownInstructionsVersion: null,
        thisConversation: null,
        files: [],
        memory: [],
        tools: { server: '', count: 0, sha256: '' },
      },
      own: profileSlug === null ? null : this.deps.store.ownInstructionsOf(profileSlug),
      toolset: this.host.agentToolsForSession(sessionId),
      published,
      publishedAt,
      declaredWith,
      standsNow: this.whereItStandsNow(sessionId),
      askSays: askMeansIn(
        allProviderCapabilities()[provider].approvals,
        this.host.runsOnAServer(sessionId)
          ? 'server'
          : process.platform === 'darwin'
            ? 'mac'
            : 'windows',
      ),
      listedCommands: this.commandsListedSinceItsLaunch(sessionId, launchedRow?.ordinal ?? 0),
      externalServers: (
        externalMcpContext(this.deps.store, provider, row.profileId).externalMcp?.servers ?? []
      ).map((one) => one.name),
      memory:
        profileSlug === null
          ? { stores: [], readAt: this.host.now() }
          : readAgentMemoryPaged(this.host.memoryInputs(profileSlug), {
              after: null,
              limit: AGENT_MEMORY_NOTES_SHOWN,
            }),
      providerVersion: versions.version,
      snapshot: this.snapshotForWhatItRunsOn(sessionId, provider),
      context,
      now: Date.now(),
    })
    return {
      ...given,
      instructions: live !== null ? instructionsFor(live) : (read?.instructions ?? NO_INSTRUCTIONS),
    }
  }

  private snapshotForWhatItRunsOn(
    sessionId: string,
    provider: Provider,
  ): { readonly model: string | null; readonly answer: SnapshotAnswer } | null {
    if (this.deps.providerSnapshot === undefined) return null
    const runs = this.deps.store.whatItRunsOn(sessionId)
    const named = [runs?.reportedModel, runs?.model].filter(
      (one, at, all): one is string =>
        typeof one === 'string' && one !== '' && all.indexOf(one) === at,
    )
    let first: { readonly model: string | null; readonly answer: SnapshotAnswer } | null = null
    for (const model of named.length === 0 ? [null] : named) {
      const answer = this.deps.providerSnapshot(provider, model)
      if (answer.found) return { model, answer }
      if (first === null) first = { model, answer }
    }
    return first
  }

  /**
   * The path of one thing handed over with a message of this conversation: by its turn, the message
   * among those of that turn, and its place in that message.
   */
  attachedPath(sessionId: string, ordinal: number, part: number, at: number): string | null {
    const there = this.deps.store.eventsFrom(sessionId, ordinal, 1)[0]
    if (there?.ordinal !== ordinal || there.event.type !== 'user_turn') return null
    return theMessagesOf(there.event)[part]?.attachments?.[at]?.path ?? null
  }

  async whatTheModelGot(sessionId: string, ordinal: number): Promise<WhatTheModelGot> {
    const store = this.deps.store
    const row = store.recordedOne(sessionId)
    if (row === null) {
      throw this.host.refusalTranslated(
        new SessionUnavailable('not-recorded', `session ${sessionId} has no record`),
        'read what the model got',
      )
    }
    const there = store.eventsFrom(sessionId, ordinal, 1)[0]
    if (there?.ordinal !== ordinal) {
      throw new Error('There is no row at that place in this conversation’s record.')
    }
    const message =
      there.event.type === 'user_turn'
        ? there
        : (store.newestOfType?.(sessionId, 'user_turn', ordinal) ?? null)
    if (message?.event.type !== 'user_turn') {
      throw new Error('No message was handed to the model at or before that place.')
    }
    const launched = store.newestOfType?.(sessionId, 'launched', message.ordinal) ?? null
    const before =
      launched === null
        ? null
        : (store.newestOfType?.(sessionId, 'user_turn', message.ordinal) ?? null)
    const stored = launched?.event.type === 'launched' ? launched.event.given : undefined
    const record =
      row.restoredFromBundle || row.foundInUserHome || stored === undefined
        ? null
        : aLaunchRecordIn(stored, row.provider)
    const kept =
      row.restoredFromBundle || row.foundInUserHome
        ? 'imported'
        : stored === undefined
          ? 'none'
          : record === null
            ? 'unreadable'
            : 'recorded'
    const earlierInThisLaunch = function* (): Generator<AnEarlierMessage> {
      if (launched === null) return
      for (let one = before; one !== null && one.ordinal > launched.ordinal;) {
        const older = store.newestOfType?.(sessionId, 'user_turn', one.ordinal) ?? null
        yield {
          ordinal: one.ordinal,
          sent: one.event.type === 'user_turn' ? one.event.sent : undefined,
          first: older === null || older.ordinal < launched.ordinal,
        }
        one = older
      }
    }
    return oneMessageAsTheModelGotIt({
      sessionId,
      provider: row.provider,
      message: { ordinal: message.ordinal, at: message.at, event: message.event },
      launch:
        launched === null ? null : { ordinal: launched.ordinal, at: launched.at, kept, record },
      firstOfItsLaunch:
        launched === null ? null : before === null || before.ordinal < launched.ordinal,
      earlierInThisLaunch,
      leadsInThisThread: await this.host.theLeadsItsThreadHolds(
        sessionId,
        record?.placement ?? null,
        message.ordinal,
      ),
      providersRecord: await this.host.turnAsSent(sessionId, message.ordinal),
    })
  }
}
