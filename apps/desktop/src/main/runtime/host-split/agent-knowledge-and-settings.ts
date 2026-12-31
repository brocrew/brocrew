import { isDeepStrictEqual } from 'node:util'
import {
  type ChildWorkInput,
  type ChildWorkResult,
  type HistoryWindow,
  type ProviderCapabilityMap,
  type CwdVerdict,
  type NewAgent,
  type AgentIdentity,
  agentName,
  type AgentProviderSet,
  PROVIDER_NAME,
  type RuntimeChangeMessage,
} from '../../../shared/runtime-ipc'
import { rowsUnreadOnce } from '../../../shared/rows-unread'
import { allProviderCapabilities, type AgentToolAnswer, type AuthState } from '@brobot2/runtime'
import {
  providerCatalogue as registeredProviderCatalogue,
  providerDefinitions,
} from '../../providers/index'
import {
  ProviderConnectionUnavailable,
  OFFERED_PROVIDERS,
  SUPPORTED_PROVIDERS,
  type ProviderConnection,
  type Provider,
} from '@brobot2/shared'
import {
  NOTHING_SET_UP,
  nothingSetUp,
  providerConnections,
  staysOnItsMachine,
} from '../host-connections'
import {
  connectionsOffered,
  theConnectionsSaid,
  type ConnectionForAgents,
} from '../connections-said'
import { DEFAULT_PROFILE_ID } from '../../profiles'
import { theProviderForAnAgentStart } from '../../../shared/agent-roster'
import { CHECKING_A_FOLDER } from './unclaimed-sessions'
import { errorMessage } from '@brobot2/runtime/wire-values'
import { type Caller, sessionSpeakingAs } from '../conversation-caller'
import type { ModelList, SelectedModel } from '../../../shared/model-choice-contracts'
import type { ALaunch } from '../../models/model-picks'
import type {
  CreateAgentOutcome,
  AgentOwnNotesOutcome,
  ProposeRulesOutcome,
  RulesProposal,
  AgentRulesOutcome,
} from './host-command-contracts'
import type { RulesAuthor } from '../../../shared/own-instructions'
import { foldProfileName, agentIdentityRowId } from '../../../shared/identity'
import type {
  AgentOwnNotesReading,
  OwnNoteWrite,
  OwnNotesReceipt,
  OwnNotesReading,
} from '../../../shared/own-notes'
import type {
  AgentRulesReading,
  AgentRulesWrite,
  AgentRulesReceipt,
} from '../../../shared/agent-rules'
import type {
  OfferedConnection,
  ProviderLaunchChoices,
  ResolveProviderLaunchInput,
  ResolvedProviderLaunch,
} from '../../../shared/provider-launch'
import {
  providerLaunchChoices as launchChoicesFor,
  resolveProviderLaunch as resolveLaunch,
} from '../../models/launch'
import type { ListsAsLastRead } from '../../models/model-rails'
import type { HostedSession } from './hosted-session'
import type { SessionSlot } from './session-slot'
import type { AgentCreation } from '../agent-creation'
import type { ConversationInspection } from './conversation-inspection'
import type { InstructionDecisions } from './instruction-decisions'
import type { McpServerRequests } from './mcp-server-decisions'
import type { ModelCatalogues } from '../../models/catalogues'
import type { GivingConversation } from '../spawn-rails'
import type { RuntimeHostDeps } from '../host-dependencies'
import type { SessionStore } from '../../db/session-store'

/** What AgentKnowledgeAndSettings reaches in RuntimeHost, each read only when called. */
interface AgentKnowledgeAndSettingsHost {
  agentCreation(): AgentCreation
  agentKnowledgeOperations(): Set<Promise<unknown>>
  checkProviderAuth(
    provider: Provider,
    profileId: string,
    probe?: boolean,
    connectionId?: string,
  ): Promise<AuthState>
  conversationInspection(): ConversationInspection
  instructionDecisions(): InstructionDecisions
  mcpServerRequests(): McpServerRequests
  modelCatalogues(): ModelCatalogues
  modelList(provider: Provider, profileId?: string, connectionId?: string): Promise<ModelList>
  record(session: HostedSession, write: () => void, table?: string): void
  slots(): ReadonlyMap<string, SessionSlot>
  theProviderOfConversation(conversation: string): Provider | null
  runningAs(sessionId: string): GivingConversation | null
  theWorldMoved(what: RuntimeChangeMessage['what']): void
}

type AgentKnowledgeAndSettingsDeps = {
  readonly store: Pick<
    SessionStore,
    | 'agentIdentityNameById'
    | 'connectionOf'
    | 'identityOf'
    | 'pickedKeys'
    | 'renameAgentDisplayName'
    | 'setReportedModel'
    | 'whatItRunsOn'
  >
} & Pick<RuntimeHostDeps, 'door' | 'listProfiles'>

/** The latest pick of a person: its provider and the connection it was made on. */
type ThePick = { readonly provider: Provider; readonly connectionId: string }

const REMOVED = {
  state: 'absent',
  reason: 'This connection was removed. Pick another.',
} as const satisfies AuthState

/** Whether a sign-in check found no sign-in at all, rather than one that is failing. */
function noSignInHere(auth: AuthState): boolean {
  return auth.state === 'absent' && (auth.why ?? 'no-login') === 'no-login'
}

/** Agent creation reads, own notes and rules, history reads and model settings. */
export class AgentKnowledgeAndSettings {
  constructor(
    private readonly readDeps: () => AgentKnowledgeAndSettingsDeps,
    private readonly host: AgentKnowledgeAndSettingsHost,
  ) {}

  /** RuntimeHost's wrapped deps, read when used: the leaf is built before RuntimeHost wraps them. */
  private get deps(): AgentKnowledgeAndSettingsDeps {
    return this.readDeps()
  }

  readChildWork(sessionId: string, input: ChildWorkInput): ChildWorkResult {
    const unread = rowsUnreadOnce()
    return {
      ...this.host.conversationInspection().childWorkRead(sessionId, input, unread),
      rowsUnread: unread.count,
    }
  }

  earlierHistory(sessionId: string, before: number, turns?: number): HistoryWindow {
    return this.historyWindow(sessionId, { before, ...(turns === undefined ? {} : { turns }) })
  }

  /**
   * The newest page of a session's ledger (054) — what "jump to latest" reads: the same query as
   * the page every hand-over carries, whether or not anything runs the conversation.
   */
  latestHistory(sessionId: string): HistoryWindow {
    return this.historyWindow(sessionId, {})
  }

  historyWindow(sessionId: string, options: { before?: number; turns?: number }): HistoryWindow {
    return this.host.conversationInspection().historyWindow(sessionId, options)
  }

  capabilities(): ProviderCapabilityMap {
    return allProviderCapabilities()
  }

  /** Static registration facts; this read starts no provider operation. */
  providerCatalogue(): ReturnType<typeof registeredProviderCatalogue> {
    return registeredProviderCatalogue()
  }

  /** Return declared metadata only, without invoking any provider or credential operation. */
  providerConnections(): readonly ProviderConnection[] {
    return providerConnections(this.deps)
  }

  profiles(provider?: Provider): string[] {
    return this.deps.listProfiles?.(provider) ?? [DEFAULT_PROFILE_ID]
  }

  checkCwd(path: string, connectionId?: string): CwdVerdict {
    if (path.trim() === '') return { ok: true, path: '' }
    try {
      return { ok: true, path: this.deps.door.workingFolder(CHECKING_A_FOLDER, path, connectionId) }
    } catch (error) {
      return { ok: false, reason: errorMessage(error) }
    }
  }

  createAgent(said: NewAgent, by?: Caller): Promise<AgentIdentity> {
    return this.host.agentCreation().createAgent(said, by)
  }

  createAgentFor(
    me: string,
    said: NewAgent,
    by: Caller,
    itsOwnRules: string | null,
  ): Promise<CreateAgentOutcome> {
    return this.host.agentCreation().createAgentFor(me, said, by, itsOwnRules)
  }

  runAgentKnowledgeTool(run: () => Promise<AgentToolAnswer>): Promise<AgentToolAnswer> {
    return this.trackAgentKnowledge(run())
  }

  /** Bind attribution to the actual running conversation, never a supplied profile or label. */
  rulesAuthor(me: string, by: Caller): RulesAuthor | null {
    if (sessionSpeakingAs(by) !== me) return null
    const caller = this.host.runningAs(me)
    const identity = this.deps.store.identityOf(me)
    if (
      caller === null ||
      identity === null ||
      foldProfileName(caller.profileId) !== identity.profileSlug
    )
      return null
    const named = this.deps.store.agentIdentityNameById(agentIdentityRowId(identity.profileSlug))
    if (named === null) return null
    return { profile: named.slug, name: agentName(named.slug, [named]) }
  }

  /** Reading another profile returns data; only the caller's own live identity authenticates it. */
  readOwnNotes(
    me: string,
    about: string | undefined,
    by: Caller,
    title?: string,
  ): Promise<AgentOwnNotesOutcome<AgentOwnNotesReading>> {
    return this.host.instructionDecisions().readOwnNotes(me, about, by, title)
  }

  /** All bound conversations of one profile share this page, including its helpers. */
  writeOwnNotes(
    me: string,
    said: OwnNoteWrite,
    by: Caller,
  ): Promise<AgentOwnNotesOutcome<OwnNotesReceipt>> {
    return this.host.instructionDecisions().writeOwnNotes(me, said, by)
  }

  agentOwnNotes(profile: string): OwnNotesReading | null {
    return this.host.instructionDecisions().agentOwnNotes(profile)
  }

  agentOwnNotesUnread(profile: string) {
    return this.host.instructionDecisions().agentOwnNotesUnread(profile)
  }

  markOwnNotesSeen(profile: string, throughVersion: number, by: Caller): Promise<boolean> {
    return this.host.instructionDecisions().markOwnNotesSeen(profile, throughVersion, by)
  }

  /** Known agents may propose changes. Historical relay grants no longer authorize a write. */
  proposeAgentRules(me: string, said: RulesProposal, by: Caller): ProposeRulesOutcome {
    return this.host.instructionDecisions().proposeAgentRules(me, said, by)
  }

  /** Internal preparation for the agent tool; public exposure follows the history and Undo UI. */
  readAgentRules(
    me: string,
    about: string,
    by: Caller,
  ): Promise<AgentRulesOutcome<AgentRulesReading>> {
    return this.host.instructionDecisions().readAgentRules(me, about, by)
  }

  /** The host's fixed role policy ignores dormant per-profile grants. */
  writeAgentRules(
    me: string,
    said: AgentRulesWrite,
    by: Caller,
  ): Promise<AgentRulesOutcome<AgentRulesReceipt>> {
    return this.host.instructionDecisions().writeAgentRules(me, said, by)
  }

  removeExternalMcpServer(serverId: string): Promise<boolean> {
    return this.host.mcpServerRequests().removeExternalMcpServer(serverId)
  }

  setAgentProvider(
    profileSlug: string,
    provider: Provider | null,
  ): Promise<AgentProviderSet | null> {
    return this.host.modelCatalogues().setAgentProvider(profileSlug, provider)
  }

  async modelList(
    provider: Provider,
    profileId: string = DEFAULT_PROFILE_ID,
    connectionId?: string,
  ): Promise<ModelList> {
    if (connectionId === undefined)
      return this.host.modelCatalogues().modelList(provider, profileId)
    const selected = this.deps.door.chosen(provider, connectionId).id
    return this.host.modelCatalogues().modelList(provider, profileId, selected)
  }

  private async setUpConnections(
    provider: Provider,
    profileId: string,
    judged: {
      readonly connectionId?: string
      readonly answers: string
      readonly auth: AuthState
    },
  ): Promise<{ connections: OfferedConnection[]; settingUpServer?: boolean }> {
    const recorded = new Set([judged.connectionId])
    // A read for one connection never waits on another's server check, which can be a setup of
    // minutes: a server is offered as it last answered, and one that never has, once it does.
    // Each such read checks the server again behind it, and the lists are read again when the
    // answer moved.
    const elsewhere = (row: ProviderConnection) =>
      row.sshHost != null && row.id !== judged.answers && !recorded.has(row.id)
    const held = (row: ProviderConnection) => this.deps.door.lastServerStanding(row.id)
    const all = this.providerConnections().filter((row) => row.provider === provider)
    for (const row of all.filter(elsewhere)) {
      const used = held(row)
      const readAgainIfMoved = () => {
        if (!isDeepStrictEqual(held(row), used)) this.host.modelCatalogues().listsMoved(provider)
      }
      void this.deps.door.ownStanding(row.id)?.then(readAgainIfMoved, readAgainIfMoved)
    }
    const declared = all.filter((row) => !elsewhere(row) || held(row) !== undefined)
    // What Connections says of each by itself; the program's check answers for the rest.
    const ownOf = new Map(
      await Promise.all(
        declared.map(
          async (row) =>
            [
              row.id,
              // The server asked just now isn't asked twice: two answers could disagree.
              elsewhere(row) || (row.sshHost != null && row.id === judged.answers && held(row))
                ? held(row)
                : await this.deps.door.ownStanding(row.id),
            ] as const,
        ),
      ),
    )
    const rows = declared.filter(
      (row) => ownOf.get(row.id)?.offered !== false || recorded.has(row.id),
    )
    const standing = (row: ProviderConnection): Promise<AuthState> | AuthState => {
      const own = ownOf.get(row.id)
      if (own) return own.auth
      if (row.id === judged.answers) return judged.auth
      const look = this.host.checkProviderAuth(provider, profileId, false, row.id)
      return row.baseUrl === undefined ? look : this.asItLastAnswered(provider, row.id, look)
    }
    const judge = async (row: ProviderConnection) => {
      const keySavedAt = this.deps.door.keys.saved(provider, row.id).setAt
      return {
        ...row,
        kind: this.deps.door.kindOf(row),
        auth: await standing(row),
        ...(keySavedAt === null ? {} : { keySavedAt }),
      }
    }
    const offered = await Promise.all(rows.map(judge))
    // A removed connection is shown to what records it, and offered to nobody else.
    const removed = [...recorded].flatMap((id) => {
      const gone = id === undefined ? undefined : this.deps.door.removed(provider, id)
      return gone === undefined
        ? []
        : [{ ...gone, kind: this.deps.door.kindOf(gone), auth: REMOVED }]
    })
    return {
      connections: [
        ...offered.filter(
          ({ id, auth }) => recorded.has(id) || Boolean(ownOf.get(id)) || !noSignInHere(auth),
        ),
        ...removed,
      ],
      ...(declared.length < all.length && { settingUpServer: true }),
    }
  }

  /** What each model server last answered, by connection. */
  private readonly modelServersSaid = new Map<string, AuthState>()

  /**
   * Its last answer at once, as a silent one takes long, and the lists are read again if it moved.
   * Only the first is waited for: a window that was refused its list would not hear of it later.
   */
  private asItLastAnswered(
    provider: Provider,
    connectionId: string,
    look: Promise<AuthState>,
  ): Promise<AuthState> | AuthState {
    const before = this.modelServersSaid.get(connectionId)
    void look.then((now) => {
      this.modelServersSaid.set(connectionId, now)
      if (before !== undefined && !isDeepStrictEqual(now, before))
        this.host.modelCatalogues().listsMoved(provider)
    })
    return before ?? look
  }

  /** What a removed connection offers: no model, and the connections still there to pick. */
  private choicesForConversation(
    current: ProviderConnection,
    offered: readonly OfferedConnection[],
  ): readonly OfferedConnection[] {
    const records = this.deps.door.recorded()
    return offered.filter((row) =>
      staysOnItsMachine(current, records.find((one) => one.id === row.id) ?? row),
    )
  }

  private async choicesOnARemovedConnection(
    provider: Provider,
    profileId: string,
    connection: ProviderConnection,
  ): Promise<ProviderLaunchChoices> {
    const connectionId = connection.id
    const list: ModelList = {
      provider,
      notAsked: { ok: false, reason: 'refused', detail: REMOVED.reason },
      standIn: null,
      models: [],
      lastPicked: null,
      startsOn: null,
    }
    const { connections } = await this.setUpConnections(provider, profileId, {
      connectionId,
      answers: connectionId,
      auth: REMOVED,
    })
    return {
      ...launchChoicesFor(list, REMOVED),
      connections,
      conversationConnections: this.choicesForConversation(connection, connections),
      defaultConnectionId: connectionId,
    }
  }

  /**
   * The latest pick of a person, on `only` or on any provider: where a new conversation with nothing
   * named would start. Only the latest counts. If its connection is deleted nothing is preselected
   * from it and no older pick takes its place. A connection that exists but cannot be used now
   * stays the pick, and the read of it says where it stands, as it does for any named connection.
   */
  private lastPick(
    only?: Provider,
    keys = this.deps.store.pickedKeys(),
  ): ThePick | 'deleted' | undefined {
    // The provider asked about goes first, so a connection is read as that provider's if it is.
    const providers = [...new Set([only, ...SUPPORTED_PROVIDERS])].filter(
      (provider) => provider !== undefined,
    )
    for (const key of keys) {
      // The provider's own key holds picks from before connections kept their own.
      if ((SUPPORTED_PROVIDERS as readonly string[]).includes(key)) continue
      const owned = providers.flatMap((provider) => {
        const row = this.connectionOf(provider, key)
        return row === undefined ? [] : [{ provider, connectionId: row.id }]
      })[0]
      if (owned === undefined) return 'deleted'
      if (only === undefined && !OFFERED_PROVIDERS.includes(owned.provider)) continue
      // Another provider's pick is not this provider's latest.
      if (only === undefined || owned.provider === only) return owned
    }
    return undefined
  }

  /** Where a new conversation with nothing named would start. */
  usualProvider(): Provider | undefined {
    return this.theLatestPick()?.provider
  }

  private theLatestPick(): ThePick | undefined {
    const pick = this.lastPick()
    return pick === 'deleted' ? undefined : pick
  }

  private pickedInsteadOfTheDefault(
    provider: Provider,
    pick: ThePick | 'deleted' | undefined,
  ): string | undefined {
    const picked = pick === 'deleted' ? undefined : pick?.connectionId
    return picked === this.deps.door.chosen(provider).id ? undefined : picked
  }

  private connectionOf(provider: Provider, id: string): ProviderConnection | undefined {
    try {
      const row = this.deps.door.chosen(provider, id)
      return row.provider === provider ? row : undefined
    } catch (error) {
      if (error instanceof ProviderConnectionUnavailable) return undefined
      throw error
    }
  }

  async providerLaunchChoices(
    provider: Provider,
    profileId: string = DEFAULT_PROFILE_ID,
    connectionId?: string,
  ): Promise<ProviderLaunchChoices> {
    if (connectionId === undefined && nothingSetUp(this.deps.door, provider)) {
      const list = await this.host.modelList(provider, profileId)
      return {
        ...launchChoicesFor(list, NOTHING_SET_UP),
        connections: [],
        conversationConnections: [],
      }
    }
    const keys = this.deps.store.pickedKeys()
    const pick = this.lastPick(provider, keys)
    const named = connectionId ?? this.pickedInsteadOfTheDefault(provider, pick)
    const removed = named === undefined ? undefined : this.deps.door.removed(provider, named)
    if (removed !== undefined) return this.choicesOnARemovedConnection(provider, profileId, removed)
    const explicit = named === undefined ? undefined : this.deps.door.chosen(provider, named)
    const selected = explicit?.id
    // The connection every answer below describes: the one named, else the default as it is now,
    // before anything is awaited. An unnamed list is read for that same default in this turn.
    const route = explicit ?? this.deps.door.chosen(provider)
    const list =
      selected === undefined
        ? await this.host.modelList(provider, profileId)
        : await this.host.modelList(provider, profileId, selected)
    // Its own standing, else the program's sign-in check, decided in one place.
    const auth = await this.host.checkProviderAuth(provider, profileId, false, route.id)
    // A deleted latest pick leaves the form to ask on any read of any connection, named by the
    // window or not: no model is preselected until he picks, and never an older one.
    const choices =
      pick === 'deleted'
        ? {
            ...launchChoicesFor({ ...list, lastPicked: null, startsOn: null }, auth),
            defaultModel: null,
            defaultModelToSend: null,
          }
        : launchChoicesFor(list, auth)
    const offered = await this.setUpConnections(provider, profileId, {
      ...(selected === undefined ? {} : { connectionId: selected }),
      answers: route.id,
      auth,
    })
    return {
      ...choices,
      ...offered,
      ...(keys.length === 0 && { beforeFirstPick: true }),
      conversationConnections: this.choicesForConversation(route, offered.connections),
      defaultConnectionId: route.id,
    }
  }

  resolveProviderLaunch(asked: ResolveProviderLaunchInput): ResolvedProviderLaunch {
    const profileId = asked.profileId ?? DEFAULT_PROFILE_ID
    const catalogues = this.host.modelCatalogues()
    const own = theProviderForAnAgentStart(catalogues.itsProvider(profileId), () => null)
    const identity = own !== null && OFFERED_PROVIDERS.includes(own) ? own : null
    // A fresh form, with no provider named, asks for the latest pick's provider and connection as if
    // he had named them, so no provider's readiness moves it elsewhere. An agent's own provider
    // stays its own; the front door has none that a conversation it once started on can set.
    const latest =
      asked.askedProvider === null &&
      (identity === null || profileId === DEFAULT_PROFILE_ID) &&
      asked.askedConnectionId === undefined
        ? this.theLatestPick()
        : undefined
    const input =
      latest === undefined
        ? asked
        : { ...asked, askedProvider: latest.provider, askedConnectionId: latest.connectionId }
    const provider = input.askedProvider ?? identity
    const resolved = resolveLaunch(input, provider)
    const selected = input.askedConnectionId
    if (selected !== undefined) {
      // A removed connection is still named, so what asks can show it and offer another.
      const connectionId =
        this.deps.door.removed(resolved.provider, selected) === undefined
          ? this.deps.door.chosen(resolved.provider, selected).id
          : selected
      return resolveLaunch(
        { ...input, askedProvider: resolved.provider, askedConnectionId: connectionId },
        provider,
      )
    }
    if (nothingSetUp(this.deps.door, resolved.provider)) return resolved
    return {
      ...resolved,
      connectionId:
        this.pickedInsteadOfTheDefault(resolved.provider, this.lastPick(resolved.provider)) ??
        this.deps.door.chosen(resolved.provider).id,
    }
  }

  addHandAddedModel(provider: Provider, model: string): Promise<readonly string[]> {
    return this.host.modelCatalogues().addHandAddedModel(provider, model)
  }

  afterALaunch(aPerson: boolean, launch: ALaunch): Promise<void> {
    return this.host.modelCatalogues().picks.afterALaunch(aPerson, launch)
  }

  deleteHandAddedModel(provider: Provider, model: string): Promise<readonly string[]> {
    return this.host.modelCatalogues().deleteHandAddedModel(provider, model)
  }

  /**
   * The set-up connections an agent can name, with the one the `reader` conversation runs on and
   * those whose server could not be reached just now. No server is asked for it.
   */
  connectionsForAgents(reader?: string): readonly ConnectionForAgents[] {
    const own = reader === undefined ? null : this.connectionIdOf(reader)
    return connectionsOffered(this.deps.door.connections.list()).map((one) => ({
      ...one,
      ...(one.id === own && { isTheReaders: true as const }),
      ...(one.host !== undefined &&
        this.deps.door.serverNotReached?.(one.host) && { cannotBeReached: true as const }),
    }))
  }

  /** The connection a conversation runs on now, or is recorded on. */
  connectionIdOf(conversation: string): string | null {
    const live = this.host.slots().get(conversation)?.session?.connection.id
    return live ?? this.deps.store.connectionOf(conversation)
  }

  theConnectionNamed(
    requested: string,
    named: Provider | null,
    preferred: Provider | null,
    /** The conversation that reads a refusal. */
    reader?: string,
  ): ProviderConnection {
    const choices = () => theConnectionsSaid(this.connectionsForAgents(reader))
    const resolved = (provider: Provider): ProviderConnection[] => {
      try {
        return [this.deps.door.chosen(provider, requested)]
      } catch (error) {
        if (error instanceof ProviderConnectionUnavailable) return []
        throw error
      }
    }
    const own = named === null ? [] : resolved(named)
    if (own[0] !== undefined) return own[0]
    const declared = this.providerConnections().find((row) => row.id === requested)
    const candidates = (declared === undefined ? SUPPORTED_PROVIDERS : [declared.provider])
      .filter((provider) => provider !== named)
      .flatMap(resolved)
    const connection =
      candidates.length === 1 ? candidates[0] : candidates.find((row) => row.provider === preferred)
    if (connection === undefined) {
      const said = choices()
      throw new ProviderConnectionUnavailable(
        `The selected connection is unavailable${said === '' ? '' : `.${said}`}`,
      )
    }
    if (named === null) return connection
    throw new ProviderConnectionUnavailable(
      `This connection belongs to ${PROVIDER_NAME[connection.provider]}; the request named ${PROVIDER_NAME[named]}.${choices()}`,
    )
  }

  theListsAsLastRead(sessionId: string): ListsAsLastRead {
    const slot = this.host.slots().get(sessionId)
    const provider = this.host.theProviderOfConversation(sessionId)
    const connectionId = slot?.connectionId ?? this.deps.store.connectionOf(sessionId)
    return connectionId == null
      ? this.host.modelCatalogues().theListsAsLastRead()
      : this.host.modelCatalogues().theListsAsLastRead(provider ?? undefined, connectionId)
  }

  theSelectedModel(
    provider: Provider,
    named: { readonly model: string; readonly effort?: string },
    connectionId?: string,
  ): Promise<SelectedModel> {
    return connectionId === undefined
      ? this.host.modelCatalogues().theSelectedModel(provider, named)
      : this.host.modelCatalogues().theSelectedModel(provider, named, connectionId)
  }

  recordWhatItReportsRunning(session: HostedSession): void {
    const model = session.handle.agentInfo?.model ?? null
    if (model === null) return
    const info = session.handle.agentInfo
    const effort = info?.reasoningEffortReported === true ? (info.reasoningEffort ?? null) : null
    const key = `${model}\u0000${effort ?? ''}`
    if (session.lastReported === key) return
    const firstOfThisLife = session.lastReported === ''
    this.host.record(
      session,
      () => {
        const onRecord =
          effort === null &&
          firstOfThisLife &&
          providerDefinitions[session.provider].transcripts.keepEarlierReportedEffort()
            ? this.deps.store.whatItRunsOn(session.id)
            : null
        const kept = onRecord?.reportedModel === model ? onRecord.reportedEffort : null
        this.deps.store.setReportedModel(session.id, model, effort ?? kept)
      },
      'provider_session',
    )
    session.lastReported = key
  }

  trackAgentKnowledge<T>(operation: Promise<T>): Promise<T> {
    this.host.agentKnowledgeOperations().add(operation)
    const finished = () => this.host.agentKnowledgeOperations().delete(operation)
    void operation.then(finished, finished)
    return operation
  }

  setAgentDisplayName(
    profileSlug: string,
    displayName: string | null,
  ): Promise<AgentIdentity | null> {
    return this.trackAgentKnowledge(
      this.deps.store.renameAgentDisplayName(profileSlug, displayName).then((identity) => {
        if (identity !== null) this.host.theWorldMoved('agents')
        return identity
      }),
    )
  }
}
