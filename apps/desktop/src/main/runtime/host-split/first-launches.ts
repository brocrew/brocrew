import { onAServer } from '@brobot2/shared'
import { DEFAULT_PROFILE_ID, assertProfileMayBeCreated } from '../../profiles'
import { ProviderConnectionUnavailable } from '../../providers/index'
import type { AgentToLaunch, LaunchedAgent } from '../../agent-launch'
import type { CreateSessionInput, CreatedSession } from '../../../shared/runtime-ipc'
import { ROOTS_SCOPE } from '../../../shared/identity'
import { pieceCalled } from '../../../shared/piece-called'
import { BUILT_IN_SKILLS_FAILURE } from '../../../shared/built-in-skills'
import type { KeptPromptStart } from '../../../shared/instruction-contracts'
import type { RuntimeHostDeps } from '../host-dependencies'
import { SessionUnavailable } from '../session-unavailable'
import type { AdmittedSpawn } from '../spawn-rails'
import { mayHandBack, type RuntimeEventSink } from '../conversation-caller'
import { approvalDisclosure, instructionsFor, settingsDisclosure } from '../session-disclosures'
import { whichServerStarted } from '../host-connections'
import type { runtimePluginAttachments } from '../plugin-runtime'
import { type HostedSession, livenessFor } from './hosted-session'
import type { SessionSlot } from './session-slot'
import type { FirstMessageStarts } from './first-message-starts'
import type { ProviderCredentials } from './provider-credentials'
import type { LaunchInstructionFacts } from './launch-instruction-facts'
import type { AgentKnowledgeAndSettings } from './agent-knowledge-and-settings'
import type { AgentInputReads } from './agent-input-reads'
import type { RegistrationAndLedger } from './registration-and-ledger'
import type { Launching } from './launching'
import type { SendBlock } from './send-block'
import type { HeldQueue } from './held-queue'
import type { FinalizeAndArchive } from './finalize-and-archive'
import type { ProviderLimitReads } from './provider-limits-and-person-reads'
import { externalMcpContext } from './server-requests'
import { workFoldersIn } from './whose-words'
import { registrationRefusal } from './session-registration'
import type { AgentToolset } from '@brobot2/runtime'

interface FirstLaunchesHost {
  profiles: AgentKnowledgeAndSettings['profiles']
  refusalsTranslated: FirstMessageStarts['refusalsTranslated']
  removalsOf: ProviderCredentials['removalsOf']
  launchAnAgent(
    slot: SessionSlot,
    agent: Pick<
      AgentToLaunch,
      'provider' | 'connectionId' | 'profileId' | 'address' | 'folder' | 'context' | 'pack'
    >,
  ): Promise<LaunchedAgent>
  instructionContext: LaunchInstructionFacts['instructionContext']
  theSelectedModel: AgentKnowledgeAndSettings['theSelectedModel']
  agentToolsForSession(sessionId: string): AgentToolset
  keepsNotice(sessionId: string, notice: string): Promise<boolean>
  addressOf(conversation: string): string
  awaitLaunch: Launching['awaitLaunch']
  runtimeWithPlugins: ReturnType<typeof runtimePluginAttachments>
  theWorkFoldersALaunchCarries(conversation: string): string[]
  handBack: Launching['handBack']
  whyNotOurs: Launching['whyNotOurs']
  whatALaunchGave: AgentInputReads['whatALaunchGave']
  register: RegistrationAndLedger['register']
  record: RegistrationAndLedger['record']
  keptStart(
    read: ReturnType<NonNullable<RuntimeHostDeps['readInstructions']>> | undefined,
    model: string | null,
  ): KeptPromptStart | undefined
  publishOurs(session: HostedSession, event: Parameters<SendBlock['publishOurs']>[1]): void
  renewalNotice: ProviderCredentials['renewalNotice']
  finishItsReturnFromTheArchive: FinalizeAndArchive['finishItsReturnFromTheArchive']
  putBackWhatWaitedForThisStart: HeldQueue['putBackWhatWaitedForThisStart']
  providerBlockDisclosure: ProviderLimitReads['providerBlockDisclosure']
}

type FirstLaunchesDeps = Pick<RuntimeHostDeps, 'store' | 'door' | 'readTextPack'>

/** First launch and registration, with the claims held by overlapping profile starts. */
export class FirstLaunches {
  /** Keep exact spellings in an array: overlapping launches release their own claim. */
  private readonly profilesBeingCreated: string[] = []

  constructor(
    private readonly readDeps: () => FirstLaunchesDeps,
    private readonly host: FirstLaunchesHost,
  ) {}

  private get deps(): FirstLaunchesDeps {
    return this.readDeps()
  }

  async startSession(
    slot: SessionSlot,
    input: CreateSessionInput,
    sink: RuntimeEventSink,
    spawn: AdmittedSpawn | null,
    recorded: boolean,
  ): Promise<CreatedSession> {
    // Resolved once, here, like the approval mode: absent ⇒ the default profile. Everything
    // downstream — the home, the recorded row, what resume will use — reads this one value.
    const profileId = input.profileId ?? DEFAULT_PROFILE_ID
    const namedBefore = this.host.profiles()
    this.host.refusalsTranslated(() =>
      assertProfileMayBeCreated(profileId, [...namedBefore, ...this.profilesBeingCreated]),
    )
    this.profilesBeingCreated.push(profileId)
    const place: { folder?: string } = {}
    try {
      return await this.startSessionInProfile(
        slot,
        input,
        sink,
        profileId,
        namedBefore,
        spawn,
        recorded,
        place,
      )
    } catch (error) {
      // Recorded, it starts there later.
      if (!recorded && place.folder !== undefined)
        this.deps.door.leaveFolder?.(profileId, place.folder)
      throw error
    } finally {
      // By index of the FIRST match, so two launches into one profile release one claim each.
      const at = this.profilesBeingCreated.indexOf(profileId)
      if (at !== -1) this.profilesBeingCreated.splice(at, 1)
    }
  }

  async startSessionInProfile(
    slot: SessionSlot,
    input: CreateSessionInput,
    sink: RuntimeEventSink,
    profileId: string,
    namedBefore: readonly string[],
    spawn: AdmittedSpawn | null,
    /**
     * A conversation recorded before its first launch. Update its row and continue its ledger.
     */
    recorded = false,
    /** Says which folder was chosen, for a start that fails. */
    place: { folder?: string } = {},
  ): Promise<CreatedSession> {
    const id = slot.id
    const parent = recorded ? slot.spawnedBy : (spawn?.parentSessionId ?? null)
    const instructionConversation = recorded ? id : null
    const runsOn = input.connectionId ?? (recorded ? this.deps.store.connectionOf(id) : undefined)
    if (input.model === undefined || (!recorded && runsOn === undefined)) {
      throw new SessionUnavailable(
        'nothing-names-a-model',
        `${input.provider}: a new conversation names its connection and its model, and one was left out`,
      )
    }
    // Its number is taken before the start, which names its folders by it.
    const rootNumber =
      recorded || parent !== null ? undefined : this.deps.store.numberUnder(ROOTS_SCOPE)
    const address = rootNumber === undefined ? this.host.addressOf(id) : pieceCalled([rootNumber])
    const folder = this.deps.door.workingFolder(profileId, input.cwd, runsOn ?? undefined, address)
    place.folder = folder
    const connection = this.deps.door.chosen(input.provider, runsOn)
    slot.connectionId = connection.id
    const removals = this.host.removalsOf(connection.id)
    // Everything else in the agent's folders for this start: the sign-in, the skills and the
    // instruction files.
    const agent = await this.host.launchAnAgent(slot, {
      provider: input.provider,
      connectionId: connection.id,
      profileId,
      address,
      folder,
      // The folder as asked; the launch answers with the one it runs in, which differs on a server.
      context: () => this.host.instructionContext(profileId, folder, parent, id),
      // One reading of a text pack for the whole launch: its skills and its core are the same one's.
      pack: this.deps.readTextPack?.(),
    })
    const { cwd, providerHome, loginRenewed, renewal, builtInSkills, instructions } = agent
    const appeared = this.host
      .profiles()
      .filter((named) => named !== profileId && !namedBefore.includes(named))
    this.host.refusalsTranslated(() => assertProfileMayBeCreated(profileId, appeared))
    const selected = await this.host.theSelectedModel(
      input.provider,
      {
        model: input.model,
        ...(input.reasoningEffort === undefined ? {} : { effort: input.reasoningEffort }),
      },
      connection.id,
    )
    const model = selected.model
    const reasoningEffort = selected.effort ?? undefined
    // The composition root resolves the mode once: absent ⇒ the prompting default, and only
    // the exact string `'auto'` opts out. Neither the renderer nor the adapters re-decide this.
    const approvalMode = input.approvalMode === 'auto' ? 'auto' : 'ask'
    const systemHint = instructions?.systemHint
    // A fresh session is never mid-plan, so nothing is passed for the go-ahead half.
    const planMode = input.planMode
    const ultracode = input.ultracode
    const agentTools = this.host.agentToolsForSession(id)
    const handle = await this.host.awaitLaunch(
      slot,
      { provider: input.provider, kind: 'fresh' },
      (startPhases) => {
        if (builtInSkills && !builtInSkills.isCurrent()) throw new Error(BUILT_IN_SKILLS_FAILURE)
        const runtime = this.host.runtimeWithPlugins(agent.runtime, connection, profileId, slot.id)
        return runtime.start({
          startPhases,
          startedByAgent: parent !== null,
          cwd,
          ...agent.folderOptions,
          approvalMode,
          // The launch's own cancel. It is what a Close, a Cancel or a quit during this await
          // reaches — the provider, rather than the promise waiting for it.
          signal: slot.launch.signal,
          ...(reasoningEffort ? { reasoningEffort } : {}),
          model,
          ...(planMode ? { planMode } : {}),
          ...(systemHint ? { systemHint } : {}),
          ...(ultracode ? { ultracode } : {}),
          // The same agent tools for every conversation, built by the common wrapper for start,
          // resume and inventory reads; every call still goes through the host rails.
          agentTools,
          keepsNotice: (notice) => this.host.keepsNotice(id, notice),
          ...externalMcpContext(this.deps.store, input.provider, profileId),
          ...workFoldersIn(this.host.theWorkFoldersALaunchCarries(id)),
        })
      },
    )
    // Removed while this started: recorded now, it would run on the next key saved there.
    if (this.host.removalsOf(connection.id) !== removals) {
      await this.host.handBack(slot, handle)
      throw new ProviderConnectionUnavailable()
    }
    // Nothing may await before register: a close in that gap can wait on this start.
    const refused = registrationRefusal(this.host, slot, builtInSkills)
    if (refused !== null) {
      await this.host.handBack(slot, handle)
      throw refused
    }
    const launchGave = this.host.whatALaunchGave(
      input.provider,
      id,
      agentTools,
      handle.instructionSources ?? [],
      instructions,
      () => this.host.instructionContext(profileId, cwd, parent, instructionConversation),
      handle.launchSettings,
      builtInSkills,
      agent.readSavedMethods,
    )
    const { config, memoryNotes } = agent.afterStart()
    const session = this.host.register(slot, {
      memoryNotes,
      ...(agent.handedOnTheServer === undefined
        ? {}
        : { handedOnTheServer: agent.handedOnTheServer }),
      ...(onAServer(connection) ? { configNow: () => agent.afterStart().config } : {}),
      readSavedMethods: agent.readSavedMethods,
      id,
      provider: input.provider,
      cwd,
      providerHome,
      profileId,
      connection,
      renewal,
      launchGave,
      promptStart: this.host.keptStart(instructions, model),
      createdApprovalMode: approvalMode,
      handle,
      sink,
      startingOrdinal: recorded ? this.deps.store.nextOrdinal(id) : 0,
      continuesARecording: recorded,
      instructions: instructions?.instructions,
      ...(builtInSkills ? { builtInSkills } : {}),
      ...(instructions?.firstTurnLead === undefined
        ? {}
        : { firstTurnLead: instructions.firstTurnLead }),

      onRegistered: (registered) => {
        this.host.record(
          registered,
          () => {
            if (recorded) {
              const launched = this.deps.store.firstLaunchOf({
                id,
                connectionId: connection.id,
                model,
                ...(reasoningEffort ? { reasoningEffort } : {}),
                ...(planMode !== undefined ? { planMode } : {}),
                ...(handle.launchedAs ? { launchedAs: handle.launchedAs } : {}),
              })
              if (!launched) throw new Error(`${id} was launched before, or is not recorded`)
              return
            }
            this.deps.store.create({
              id,
              provider: input.provider,
              connectionId: connection.id,
              cwd,
              approvalMode,
              profileId,
              ...(reasoningEffort ? { reasoningEffort } : {}),
              model,
              ...(planMode !== undefined ? { planMode } : {}),
              ...(spawn?.parentSessionId == null ? {} : { parentSessionId: spawn.parentSessionId }),
              ...(rootNumber === undefined ? {} : { rootNumber }),
              ...(handle.launchedAs ? { launchedAs: handle.launchedAs } : {}),
            })
          },
          'provider_session',
        )
        if (instructions?.memoryLoaded) this.host.publishOurs(registered, instructions.memoryLoaded)
        this.host.publishOurs(registered, {
          type: 'launched',
          ...whichServerStarted(connection, handle),
          ...this.host.renewalNotice(registered.provider, loginRenewed),
        })
        if (recorded) {
          const broughtBack = this.host.finishItsReturnFromTheArchive(id)
          if (broughtBack !== undefined) {
            this.host.publishOurs(registered, { type: 'reopened', broughtBack })
          }
          this.host.putBackWhatWaitedForThisStart(registered)
        }
      },
    })

    return {
      sessionId: id,
      provider: session.provider,
      connectionId: connection.id,
      cwd,
      providerHome,
      profileId,
      // Codex has a ref the instant start() resolves; Claude's stays null until its
      // first turn's init — the canonical `session` event announces it either way.
      ref: handle.ref,
      config,
      instructions: instructionsFor(session),
      ...approvalDisclosure(session),
      // Read from the handle rather than echoed from `planMode`: the launcher asks for plan
      // mode, the adapter decides whether a go-ahead is a thing this provider's plan mode needs,
      // and only the second answer may drive a button.
      planNeedsGoAhead: handle.planNeedsGoAhead,
      // Read from the handle for the same reason: the launcher's request and what the session
      // is actually running with are two facts, and only the second may drive a control.
      settings: settingsDisclosure(session),
      queued: [],
      liveness: livenessFor(session),
      ...this.host.providerBlockDisclosure(session.id, session.provider),
      hasACommander: slot.commandedBy !== null,
      startedWithoutAWindow: slot.bornWithoutASurface,
      mayHandItBack: mayHandBack(slot, sink),
    }
  }
}
