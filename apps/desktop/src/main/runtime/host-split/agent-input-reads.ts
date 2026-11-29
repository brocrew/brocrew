import { type Provider, providerDescriptor } from '@brobot2/shared'
import type { AgentToolset, LaunchSetting, ProviderCommand, ContextReading } from '@brobot2/runtime'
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
import { foldProfileName } from '../../db/identity'
import { declaredToolInstructions } from '../declared-tool-instructions'
import { externalMcpContext } from './server-requests'
import { readAgentMemoryPaged, type AgentMemoryInputs } from '../agent-memory'
import { AGENT_MEMORY_NOTES_SHOWN } from '../instructions'
import type { SnapshotAnswer } from '../../../shared/provider-snapshots'
import type { SessionSlot } from './session-slot'
import type { HostedSession } from './hosted-session'
import type { whatTheThreadHolds } from '../codex-lead'
import type { ProviderVersion } from '../../../shared/runtime-ipc'
import type { TurnAsSent } from '../../../shared/turn-as-sent'
import type { ResumableSession, SessionStore } from '../../db/session-store'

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
  turnAsSent(sessionId: string, ordinal: number): Promise<TurnAsSent>
  theLeadsItsThreadHolds(
    sessionId: string,
    provider: Provider,
    recorded: boolean,
    ordinal: number,
  ): Promise<ReturnType<typeof whatTheThreadHolds>['carried'] | null>
  theBuildRunning(): TheBuildRunning | null
  providerVersions(): Promise<Readonly<Record<Provider, ProviderVersion>>>
  providerHomeFor(session: Pick<ResumableSession, 'adoptedAt' | 'profileId' | 'provider'>): string
  memoryInputs(profileId: string): AgentMemoryInputs
  instructionContext(
    profileId: string | null,
    cwd: string,
    parentSessionId: string | null,
    conversation: string | null,
  ): InstructionContext
  contextOfConversation(sessionId: string, live?: HostedSession | null): ContextReading | null
}

/** What an agent was given at its launch and what its model actually got, read for the window and the tools. */
export class AgentInputReads {
  constructor(
    private readonly readDeps: () => AgentInputReadsDeps,
    private readonly host: AgentInputReadsHost,
  ) {}

  private get deps(): AgentInputReadsDeps {
    return this.readDeps()
  }

  /**
   * 🔴 **F093 · R2 — the record a launch keeps on its `launched` row** ({@link whatThisLaunchGave}),
   * or `null` when the launch had no instruction reader.
   *
   * ⚑ **From the context its instructions were composed from** — the reader hands it back
   * ({@link RuntimeHostDeps.readInstructions}), so the grants and the own-instructions version the
   * record names are the ones its text was rendered from; ⚠️ a reader that does not (a test's shim)
   * has it built again here. ⛔ **Everything inside the `try`**: a record that cannot be made costs
   * the record, never the launch.
   */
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
  ): WhatALaunchGave | null {
    if (read === undefined) return null
    try {
      const context = read.context ?? contextIfUnsaid()
      // The same reading the turn's words are built from, kept so the person sees what it had.
      const savedMethods =
        context.profileSlug === null
          ? undefined
          : this.deps.readSavedMethodsFor?.(context.profileSlug, this.host.now())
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
                ...(builtInSkills.catalogueRevision === undefined
                  ? {}
                  : { catalogueRevision: builtInSkills.catalogueRevision }),
                ...(builtInSkills.versions ? { versions: builtInSkills.versions } : {}),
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

  /**
   * ⚑ The provider's newest command list at or after a launch's row, with its row's time — what the
   * read's skills come from. `null` where it has listed none since.
   */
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

  /**
   * ⚑ **A conversation's approval mode and whether it is planning**, as this app's record of
   * it holds them now — for the read's launch settings, beside what the launch had.
   */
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

  /**
   * ⚑ **F093 · the own-instructions version a composition was rendered from** — the newest whose
   * text is the configured layer it carries, or `null` when it carries none. ⚑ Matched on the text,
   * so a version saved while a launch was starting is never named as the one it rendered.
   */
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

  /**
   * ⛔ **F093 · is this home one BroBot's rules are composed for?** Only a home under the managed
   * root — or any, on a host that names no root. ⚠️ An imported conversation's home is the person's
   * own `~/.codex` or `~/.claude`, which BroBot's rules file never reaches: on Codex it would shadow
   * their own `AGENTS.md` in every session they run outside BroBot. A read writes nothing into any
   * home; only a start publishes the profile's bundle.
   */
  composesInItsOwnHome(providerHome: string): boolean {
    const root = this.deps.providerHomesRoot?.()
    if (root === undefined) return true
    const inside = relative(resolvePath(root), resolvePath(providerHome))
    return inside !== '' && !inside.startsWith('..') && !isAbsolute(inside)
  }

  /**
   * 🔴 **F093 · the agent-input popup's one read** — everything this conversation's agent was given,
   * as its last launch sent it ({@link WhatThisAgentWasGiven}).
   *
   * ⚑ **The launch's own record** (`launched.given`, R2) when it kept one: the running life's, else
   * the ledger's newest. ⚠️ **Else a composition made now** — what the next start would give it —
   * marked so (`launch.recorded: false`). ⚑ Files and memory are read now, beside the fingerprints the
   * launch kept; the tools come in full, as this build hands them over; every part has its size.
   * ⛔ **It writes nothing of its own** — a composition made now publishes the profile's file, as a
   * look does ({@link recordedHandover}), which every start writes the same.
   */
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
    const providerHome = live?.providerHome ?? this.host.providerHomeFor(row)
    // ⛔ **A record is trusted only off a launch this app made**: an imported ledger (a bundle, a
    // person's own provider home) could name any file, and the read would open it.
    const imported = row.restoredFromBundle || row.foundInUserHome
    const launchedRow = this.deps.store.newestOfType?.(sessionId, 'launched') ?? null
    const stored = launchedRow?.event.type === 'launched' ? launchedRow.event.given : undefined
    const kept = imported
      ? null
      : (live?.launchGave ?? (stored === undefined ? null : aLaunchRecordIn(stored, provider)))
    const running = live !== null
    const build = this.host.theBuildRunning()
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
      // ⚠️ **Composed now** — the next start's, as a look composes it, writing nothing into the
      // home; ⛔ and never for a home this app does not manage ({@link composesInItsOwnHome}).
      const context = this.host.instructionContext(
        row.profileId,
        row.cwd,
        this.deps.store.parentOf(sessionId),
        sessionId,
      )
      const read = this.composesInItsOwnHome(providerHome)
        ? this.deps.readInstructions?.(
            provider,
            row.cwd,
            providerHome,
            context,
            undefined,
            'a-look',
          )
        : undefined
      record = this.whatALaunchGave(
        provider,
        sessionId,
        this.host.agentToolsForSession(sessionId),
        providerKnowledge[provider].instructions.given.nativeFiles(row.cwd),
        read,
        () => context,
      )
      launch = {
        recorded: false,
        // ⚑ An adopted conversation ran before this app took it in — by the provider in a home this
        // app made, or by an earlier build — so it was launched, just not by a launch recorded here.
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
    const versions = (await this.host.providerVersions())[provider]
    // ⚑ The tool names the provider last published, off the ledger's newest list.
    const toolInventory = this.deps.store.newestOfType?.(sessionId, 'tool_inventory') ?? null
    const published =
      toolInventory?.event.type === 'tool_inventory'
        ? (toolInventory.event.published?.tools ?? null)
        : null
    const publishedAt = published === null ? null : (toolInventory?.at ?? null)
    const declaredWith = declaredToolInstructions(
      providerDescriptor(provider).contextPlacement === 'first-message' ? toolInventory : null,
      (before) => this.deps.store.newestOfType?.(sessionId, 'tool_inventory', before) ?? null,
    )
    const context = this.host.contextOfConversation(sessionId, live)
    return whatItWasGiven({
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
  }

  /**
   * ⚑ **F093 · R3 — the snapshot for the model a conversation runs**: the one its provider last
   * reported running, else the one selected, else the provider's default when it names none. The
   * first name this build captured wins; when it captured none of them, the first one's answer says
   * why. `null`: this host carries no snapshots.
   */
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
   * 🔴 **F093 · C9 d — one message as the model got it** ({@link WhatTheModelGot}): the message at
   * `ordinal` — or, for any other row, the one handed to the model at or before it — with BroBot's
   * parts in the order the model read them, each where it sat (`oneMessageAsTheModelGotIt`), and
   * the provider's own record of the turn (R1).
   *
   * ⚑ **The conversation's own record**: the row at that place, then the newest launch and the
   * newest message before the message, read back from it — and, on Codex, the launch's earlier
   * messages, newest first, until one carried this conversation's lead. ⛔ **A launch record is taken
   * only off a launch this app made**, as {@link whatThisAgentWasGiven} takes it: the record names
   * files, and one brought in from elsewhere could name any.
   *
   * ⚑ **And the provider's own record of the turn** ({@link turnAsSent}, R1), read only: the
   * transcript or rollout the provider's own lookup names, held to that provider's record folders
   * (`isTheProvidersRecord`) — for a conversation found in the person's own provider home, their own
   * file, read as the export reads it. ⚠️ On Codex that lookup reads the
   * state database through a copy in the temporary folder, and removes it. ⛔ Nothing is composed,
   * and nothing is written in a provider home or a person's folder.
   */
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
    /** ⚑ The launch's messages before this one, newest first, each with whether it was the first. */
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
        row.provider,
        record !== null,
        message.ordinal,
      ),
      providersRecord: await this.host.turnAsSent(sessionId, message.ordinal),
    })
  }
}
