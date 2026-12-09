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
  SUPPORTED_PROVIDERS,
  type ProviderConnection,
  type Provider,
} from '@brobot2/shared'
import { freshConnectionId, providerConnections, staysOnItsMachine } from '../host-connections'
import { theConnectionsSaid } from '../connections-said'
import { DEFAULT_PROFILE_ID } from '../../profiles'
import { theProviderForAnAgentStart } from '../../../shared/agent-roster'
import { CHECKING_A_FOLDER } from './unclaimed-sessions'
import { errorMessage } from '@brobot2/runtime/wire-values'
import { type Caller, sessionSpeakingAs } from '../conversation-caller'
import type {
  AgentModelChoice,
  ModelChoiceSaved,
  ModelList,
  ModelAndEffort,
  SelectedModel,
} from '../../../shared/model-choice-contracts'
import type {
  CreateAgentOutcome,
  AgentOwnNotesOutcome,
  ProposeRulesOutcome,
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
import type { ModelRefusal, ListsAsLastRead } from '../../models/model-rails'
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
    | 'modelChoiceOf'
    | 'renameAgentDisplayName'
    | 'setReportedModel'
    | 'whatItRunsOn'
  >
} & Pick<RuntimeHostDeps, 'door' | 'listProfiles'>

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

  /**
   * What one sub-agent did (112) — the answer to *"where can I actually see what the sub agents
   * did?"*
   *
   * ⚠️ **Three steps, and the order is the boundary.** The ledger is asked first whether this
   * session ever reported that agent; only then is a directory composed, out of the session's own
   * provider home, cwd and provider session id; only then is a file opened. The renderer supplies
   * an agent id and a word, and nothing that reaches a filesystem.
   *
   * A journal and a script belong to the RUN, so they are asked for by task id and this resolves
   * the run through **whichever of its agents has a file** — see {@link runAgentFor}.
   *
   * ⚑ **Both providers, since 115.** `112` refused Codex by name and said what it would take;
   * `115` built it — see {@link readCodexChild}. What is still `unsupported` is a JOURNAL or a
   * SCRIPT of a Codex child, and that is a different sentence: a thread is not a run, so those two
   * artefacts do not exist for it rather than being unread.
   */
  readChildWork(sessionId: string, input: ChildWorkInput): ChildWorkResult {
    // ⚑ 697 · `676` §5: one count per answer, on every arm — the ledger's reads happen in the
    // candidate lookup, and whatever the file read then says, the count says what they passed over.
    const unread = rowsUnreadOnce()
    return {
      ...this.host.conversationInspection().childWorkRead(sessionId, input, unread),
      rowsUnread: unread.count,
    }
  }

  /**
   * The page of conversation before `before` (054) — what scrolling back asks for.
   *
   * One method behind both this and the page every hand-over carries — {@link resumeSession}'s,
   * {@link attachHeldSession}'s and a {@link look} drawn from the ledger: one definition of what a
   * page IS. Splitting them is how a running conversation's view and a recorded one's would come to
   * disagree about where a page ends.
   */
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

  /**
   * What each provider can do, as its adapter declares it (039).
   *
   * A pass-through holding no state, and that is the point: this is the only route by which a
   * capability fact reaches a surface, so there is nowhere for the host to form a second opinion
   * about one. The renderer looks up the provider it has selected; it never names one.
   */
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

  /**
   * **Which profiles exist** (167) — what the launcher's menu is built from.
   *
   * A pass-through for the same reason {@link capabilities} is: the answer belongs to the layer that
   * owns the directory layout, and a host that computed one would be a second opinion about a
   * question the filesystem already settles.
   *
   * ⚠️ **Free and re-read rather than cached**, unlike {@link providerModels}. It is a `readdir` of one
   * shallow directory, and it CHANGES while the app runs — starting a session in a name that was
   * typed into the launcher is what brings that profile into existence. A cache here would mean a
   * profile you just created not appearing in the menu until you restarted the app.
   */
  profiles(provider?: Provider): string[] {
    return this.deps.listProfiles?.(provider) ?? [DEFAULT_PROFILE_ID]
  }

  /**
   * **Would a launch accept this folder** (203, from 195 H4).
   *
   * ⛔ **It asks {@link AgentDoor.workingFolder} — the rule a start applies**, rather
   * than a second, friendlier copy of the rule. 076 §3 built `checkSessionCwd` so the folder PICKER
   * and the launch could not disagree; the launcher can now type a path as well as pick one, and
   * the cheapest way to keep that promise for the typed half is not to share a function but to make
   * the same call and report what it says.
   *
   * ⚠️ **A blank path is `ok` and provisions nothing.** Blank means "the profile's own home" — and
   * it is short-circuited HERE rather than left to `workingFolder`, whose blank branch makes that home
   * and would make a keystroke create a directory. `path` is deliberately absent from that answer:
   * there is no resolved path to show for a folder the user has not named.
   *
   * ⚠️ **Advisory.** A folder can vanish between this answer and the press, so this is what stops
   * the app offering a gesture it already knows cannot work — 106/118's rule — and not what makes
   * the launch safe. That is the ordering in `startSession`, which refuses before it provisions.
   */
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
    itsDefault: AgentModelChoice | null,
  ): Promise<CreateAgentOutcome> {
    return this.host.agentCreation().createAgentFor(me, said, by, itsOwnRules, itsDefault)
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
  proposeAgentRules(
    me: string,
    said: {
      readonly about: string
      readonly text: string
      readonly why: string
      readonly relaying: boolean
      readonly expectedVersion?: number
    },
    by: Caller,
  ): ProposeRulesOutcome {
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

  async setAgentModelAndEffort(
    profileSlug: string,
    choice: AgentModelChoice | null,
  ): Promise<ModelChoiceSaved> {
    if (choice === null || choice.connectionId === undefined)
      return this.host.modelCatalogues().setAgentModelAndEffort(profileSlug, choice)
    const connectionId = this.deps.door.chosen(choice.provider, choice.connectionId).id
    return this.host
      .modelCatalogues()
      .setAgentModelAndEffort(profileSlug, { ...choice, connectionId })
  }

  agentModelAndEffort(profileSlug: string): AgentModelChoice | null {
    return this.host.modelCatalogues().agentModelAndEffort(profileSlug)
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

  freshConnectionId(
    provider: Provider,
    profileId: string,
    requested?: string,
    giver?: string,
  ): string | undefined {
    return freshConnectionId(this.deps, provider, profileId, requested, giver)
  }

  /**
   * The provider's connections that are set up, each with where it stands: a key whenever one is
   * saved, and a sign-in unless there is none here. A failing one stays offered, since it may only
   * need a top-up or a new sign-in. The connection asked about and the agent's own are always
   * offered.
   */
  private async setUpConnections(
    provider: Provider,
    profileId: string,
    judged: {
      /** The connection asked about, when one was. */
      readonly connectionId?: string
      /** The connection `auth` answers for, settled before it was asked. */
      readonly answers: string
      readonly auth: AuthState
    },
  ): Promise<OfferedConnection[]> {
    const agents = this.deps.store.modelChoiceOf(profileId)
    const recorded = new Set([
      judged.connectionId,
      agents?.provider === provider ? agents.connectionId : undefined,
    ])
    const declared = this.providerConnections().filter((row) => row.provider === provider)
    // What Connections says of each by itself; the program's check answers for the rest.
    const ownOf = new Map(
      await Promise.all(
        declared.map(async (row) => [row.id, await this.deps.door.ownStanding(row.id)] as const),
      ),
    )
    const rows = declared.filter(
      (row) => ownOf.get(row.id)?.offered !== false || recorded.has(row.id),
    )
    const standing = (row: ProviderConnection): Promise<AuthState> | AuthState => {
      const own = ownOf.get(row.id)
      if (own) return own.auth
      if (row.id === judged.answers) return judged.auth
      return this.host.checkProviderAuth(provider, profileId, false, row.id)
    }
    const judge = async (row: ProviderConnection) => ({
      ...row,
      kind: this.deps.door.kindOf(row),
      auth: await standing(row),
    })
    const offered = await Promise.all(rows.map(judge))
    // A removed connection is shown to what records it, and offered to nobody else.
    const removed = [...recorded].flatMap((id) => {
      const gone = id === undefined ? undefined : this.deps.door.removed(provider, id)
      return gone === undefined
        ? []
        : [{ ...gone, kind: this.deps.door.kindOf(gone), auth: REMOVED }]
    })
    return [
      ...offered.filter(
        ({ id, auth }) => recorded.has(id) || Boolean(ownOf.get(id)) || !noSignInHere(auth),
      ),
      ...removed,
    ]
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
    const connections = await this.setUpConnections(provider, profileId, {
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

  async providerLaunchChoices(
    provider: Provider,
    profileId: string = DEFAULT_PROFILE_ID,
    connectionId?: string,
  ): Promise<ProviderLaunchChoices> {
    const named = connectionId ?? this.freshConnectionId(provider, profileId)
    const removed = named === undefined ? undefined : this.deps.door.removed(provider, named)
    if (removed !== undefined) return this.choicesOnARemovedConnection(provider, profileId, removed)
    const explicit =
      connectionId === undefined ? undefined : this.deps.door.chosen(provider, connectionId)
    const selected = explicit?.id
    const list =
      selected === undefined
        ? await this.host.modelList(provider, profileId)
        : await this.host.modelList(provider, profileId, selected)
    // Which connection an unnamed check answers for, as it is when asked: the default can move
    // while the answer is awaited.
    const answers = selected ?? this.deps.door.chosen(provider).id
    const own = explicit === undefined ? null : await this.deps.door.ownStanding(explicit.id)
    const auth =
      own?.auth ??
      (selected === undefined
        ? await this.host.checkProviderAuth(provider, profileId)
        : await this.host.checkProviderAuth(provider, profileId, false, selected))
    const choices = launchChoicesFor(list, auth)
    const connections = await this.setUpConnections(provider, profileId, {
      ...(selected === undefined ? {} : { connectionId: selected }),
      answers,
      auth,
    })
    const preferred = this.freshConnectionId(provider, profileId, selected)
    const connection = explicit ?? this.deps.door.chosen(provider, preferred)
    return {
      ...choices,
      connections,
      conversationConnections: this.choicesForConversation(connection, connections),
      defaultConnectionId: connection.id,
    }
  }

  resolveProviderLaunch(input: ResolveProviderLaunchInput): ResolvedProviderLaunch {
    const profileId = input.profileId ?? DEFAULT_PROFILE_ID
    const catalogues = this.host.modelCatalogues()
    const provider =
      input.askedProvider ??
      theProviderForAnAgentStart(
        catalogues.itsProvider(profileId),
        () => catalogues.agentModelAndEffort(profileId)?.provider ?? null,
      )
    const resolved = resolveLaunch(input, provider)
    const selected = this.freshConnectionId(resolved.provider, profileId, input.askedConnectionId)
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
    return { ...resolved, connectionId: this.deps.door.chosen(resolved.provider).id }
  }

  addHandAddedModel(provider: Provider, model: string): Promise<readonly string[]> {
    return this.host.modelCatalogues().addHandAddedModel(provider, model)
  }

  aPersonPicked(provider: Provider, profileId: string, pair: ModelAndEffort): Promise<void> {
    return this.host.modelCatalogues().aPersonPicked(provider, profileId, pair)
  }

  deleteHandAddedModel(provider: Provider, model: string): Promise<readonly string[]> {
    return this.host.modelCatalogues().deleteHandAddedModel(provider, model)
  }

  /** The set-up connections an agent can name, said once for a refusal and the tools' fields. */
  theConnectionsAgentsCanUse(): string {
    return theConnectionsSaid(this.deps.door.connections.list())
  }

  /**
   * The connection a name or an id means, else the refusal both tools give: the choices, and which
   * provider a connection of another one belongs to. A provider the request names, or the give is
   * already on, settles a name two providers share: it is read among that provider's connections
   * first. With none named, a name two providers share is refused.
   */
  theConnectionNamed(requested: string, named: Provider | null): ProviderConnection {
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
    const choices = this.theConnectionsAgentsCanUse()
    const connection = candidates.length === 1 ? candidates[0] : undefined
    if (connection === undefined)
      throw new ProviderConnectionUnavailable(
        `The selected connection is unavailable${choices === '' ? '' : `.${choices}`}`,
      )
    if (named !== null)
      throw new ProviderConnectionUnavailable(
        `This connection belongs to ${PROVIDER_NAME[connection.provider]}; the request named ${PROVIDER_NAME[named]}.${choices}`,
      )
    return connection
  }

  /** {@link theConnectionNamed}'s id for a give; none named, the one a start takes unasked. */
  theConnectionIdNamed(named: Provider, requested?: string): string {
    return requested === undefined
      ? this.deps.door.chosen(named).id
      : this.theConnectionNamed(requested, named).id
  }

  async judgeTheDefaultItNames(
    me: string,
    named: Provider | null,
    asked: { readonly model?: string; readonly effort?: string; readonly connectionId?: string },
  ): Promise<
    | { readonly ok: true; readonly chosen: AgentModelChoice }
    | { readonly ok: false; readonly refusal: ModelRefusal }
  > {
    const requested = asked.connectionId
    if (requested === undefined)
      return this.host.modelCatalogues().judgeTheDefaultItNames(me, named, asked)
    const connection = this.theConnectionNamed(requested, named)
    const judged = await this.host
      .modelCatalogues()
      .judgeTheDefaultItNames(me, connection.provider, {
        ...asked,
        connectionId: connection.id,
      })
    return judged.ok
      ? { ok: true, chosen: { ...judged.chosen, connectionId: connection.id } }
      : judged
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
    /** The identity whose default is asked — `null` for a conversation no identity holds. */
    profileSlug: string | null,
    named: { readonly model?: string; readonly effort?: string },
    connectionId?: string,
  ): Promise<SelectedModel> {
    return connectionId === undefined
      ? this.host.modelCatalogues().theSelectedModel(provider, profileSlug, named)
      : this.host.modelCatalogues().theSelectedModel(provider, profileSlug, named, connectionId)
  }

  /**
   * 🔴 **D-042 · R5 — what the PROVIDER reports this conversation runs, kept on its row** — the
   * model from Claude's per-turn `init` or Codex's handshake, settings and reroute; the effort only
   * where the provider reports one: Codex's with its settings, ⚑ F099 · Claude's at each turn's end
   * (its `Stop`), a request until then.
   *
   * ⚑ **Before the pump's watched gate**, so a helper nobody watches is recorded too; ⚑ written
   * only when it moved. ⚑ **F099 · a Claude life's FIRST report keeps the effort on record** while
   * its model is the same: a reopened conversation's first `init` names its model and no effort
   * (Claude states one only as a turn ends), and is not a report that the effort became unknown.
   * ⚠️ Only the first: later in a life, an `init` with no reported effort means the ask moved or
   * the model did, and what was on record is not what it runs any more.
   */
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

  /**
   * 🔴 **Correct what an identity is CALLED** (558, `HO-063` gap 2) — the rename, and the reason
   * `538`'s refusal no longer binds.
   *
   * ## ⛔ What this unlocks, stated as the measurement it reverses
   *
   * ⚠️ **`538` was asked to make BroBot use `create_agent`'s display-name field and DECLINED**, on
   * two measurements rather than a preference. The second was this: *"`display_name` has EXACTLY
   * ONE WRITER AND NO RENAME, so an invented word would be permanent and uncorrectable."* ⚑ Both
   * halves of that were re-measured at 558 and both held — one `INSERT OR IGNORE`, zero `UPDATE`s
   * naming the column — and this method is what retires the second one. ⛔ **A name a person can
   * correct is a name this app may invent**, which is `HO-063` gap 2's unlock; whether it then
   * SHOULD invent one is `538`'s first measurement and is untouched here.
   *
   * ## ⚠️ `HO-016` §2 governs, and the direction is what satisfies it
   *
   * ⛔ ***"The app may seed a default at creation; it never re-grants what a person removed."*** ⚑
   * The app's two writers are `ensureIdentityRow`'s `INSERT OR IGNORE`, which cannot touch a row
   * that exists. A seed cannot overwrite a rename because of those statement shapes.
   *
   * ⚑ **Read back rather than echoed**, which is {@link setAgentProvider}'s shape and 339's rule:
   * the store folds a blank to null, so what comes back is what the column now says rather than
   * what was asked for.
   *
   * ⛔ **`null` when there was no row** — criterion 12, through a third configuration door.
   *
   * 🔴 **534 · announced, for {@link createAgent}'s reason exactly.** A display name is what every
   * surface in this app draws an identity BY — `agentName` is `profileLabel` plus this column — so
   * a rename moves the words in the rail, in every conversation header and on every work row.
   * ⛔ **The rule is *a display name moved*, not *a display name moved where somebody could not be
   * told*:** the window that pressed this re-reads anyway, and an exception carved out for the
   * caller this door happens to have today is the rule that produced `534`.
   */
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
