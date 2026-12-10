import { theDefaultByName } from '@brobot2/runtime'
import { additionalConnectionId, compatibilityConnectionId, type Provider } from '@brobot2/shared'
import {
  agentName,
  DEFAULT_PROFILE_ID,
  PROVIDER_NAME,
  type AgentProviderSet,
} from '../../shared/runtime-ipc'
import type { ModelCatalogue, ModelList } from '../../shared/model-choice-contracts'
import { foldProfileName } from '../../shared/identity'
import type { SessionStore } from '../db/session-store'
import { theProviderOfAnAgent, type ItsProvider } from '../../shared/agent-roster'
import {
  STAND_IN_PROFILE,
  aChoiceIsInForce,
  judgeAgainstTheList,
  refuseModelChoice,
  theEffortWhenNoneIsNamed,
  theList,
  theListedRow,
  theListsSpelling,
} from '../../shared/model-choice'
import type {
  AgentModelChoice,
  ModelAndEffort,
  ModelChoiceSaved,
  SelectedModel,
} from '../../shared/model-choice-contracts'
import {
  judgeAnAgentsChoice,
  type ListsAsLastRead,
  type ModelRefusal,
  type TheListAsked,
} from './model-rails'
import { SessionUnavailable } from '../runtime/session-unavailable'
import type { CatalogueWrites } from '../database/catalogue-writes'
import { createCatalogueWrites } from '../database/sqlite/agents/catalogue-writes'

type CatalogueReads = Pick<
  SessionStore,
  | 'agentIdentities'
  | 'modelChoiceOf'
  | 'agentIdentityOf'
  | 'lastPicked'
  | 'handAddedModels'
  | 'providerOf'
  | 'startedOnOf'
>

interface CatalogueVersion {
  value?: string
  reading?: Promise<void>
}

/** Which connection an unnamed ask is on, and a number that moves when a connection changes. */
export interface CatalogueConnections {
  of(provider: Provider): string | undefined
  /**
   * The built-in connections, whose changes also move the list read with none resolved; the first
   * is the one whose list stands in before any such read.
   */
  builtIns(provider: Provider): readonly string[]
  /** Whether a connection judges a pick against its own list, as one on a saved key does. */
  keepsToItsOwnList(provider: Provider, connectionId: string | undefined): boolean
  /** With no connection resolved, that of the route a launch takes. */
  revision(provider: Provider, connectionId: string | undefined): number
}

/**
 * Agents' model defaults, last picks and hand-added models, over one shared catalogue cache per
 * provider connection.
 */
export class ModelCatalogues {
  /** Each connection's newest pick at a new conversation, so an older one is not recorded after it. */
  private readonly newestLastPick = new Map<string, object>()
  private readonly modelProbes = new Map<string, Promise<ModelCatalogue>>()
  private readonly settledModelProbes = new WeakSet<Promise<ModelCatalogue>>()
  private readonly modelsAnswered = new WeakMap<Promise<ModelCatalogue>, ModelCatalogue>()
  private readonly modelVersions = new Map<string, CatalogueVersion>()
  /** The revision its connection was at when each probe was asked. */
  private readonly askedAt = new WeakMap<Promise<ModelCatalogue>, number>()
  /** The connection an unnamed ask last resolved to, so a quit reads no record. */
  private readonly lastDefault = new Map<Provider, string>()
  /** Each identity's newest Save or Clear of its default, so an older one does not write after it. */
  private readonly newestModelChoice = new Map<string, object>()

  private readonly store: CatalogueReads
  readonly writes: CatalogueWrites

  constructor(
    store: CatalogueReads & Parameters<typeof createCatalogueWrites>[0],
    private readonly profiles: (provider?: Provider) => string[],
    private readonly askProviderForModels: (
      provider: Provider,
      profileId: string,
      connectionId?: string,
    ) => Promise<ModelCatalogue>,
    private readonly isClosing: () => boolean,
    private readonly theProviderOfConversation: (conversation: string) => Provider | null,
    private readonly now: () => number,
    private readonly agentsMoved: () => void,
    private readonly errorMessage: (error: unknown) => string,
    private readonly readVersionBeforeModels?: (
      provider: Provider,
      connectionId: string,
    ) => Promise<string | null>,
    private readonly connections?: CatalogueConnections,
  ) {
    this.store = store
    this.writes = createCatalogueWrites(store)
  }

  /**
   * Sets the provider this identity's next conversations start on (`null` hands it back to the
   * fallback); conversations already running keep theirs. Returns `null` when there is no identity
   * row, and reports a default model the change cleared.
   */
  async setAgentProvider(
    profileSlug: string,
    provider: Provider | null,
  ): Promise<AgentProviderSet | null> {
    const result = await this.writes.setAgentProvider(profileSlug, provider)
    if (result === null) return null
    this.agentsMoved()
    const { identity, modelChoiceCleared } = result
    return identity === null ? null : { ...identity, modelChoiceCleared }
  }

  /**
   * Existence is checked before any list read so a typo never spawns a provider child. A clear is
   * not validated, so it works while the provider is unreachable. The saved default is also
   * recorded as its connection's last pick, in the same write.
   */
  async setAgentModelAndEffort(
    profileSlug: string,
    choice: AgentModelChoice | null,
  ): Promise<ModelChoiceSaved> {
    const said = { profileId: profileSlug }
    if (this.store.agentIdentityOf(profileSlug) === null) {
      return refuseModelChoice('no-such-agent', said)
    }
    const thisChoice = {}
    this.newestModelChoice.set(profileSlug, thisChoice)
    if (choice === null) {
      if (
        (await this.writes.saveModelChoice(profileSlug, null, this.now(), null)).kind !== 'saved'
      ) {
        return refuseModelChoice('no-such-agent', said)
      }
      this.agentsMoved()
      return { ok: true, choice: null }
    }
    const about = {
      ...said,
      provider: choice.provider,
      model: choice.model,
      ...(choice.effort === null ? {} : { effort: choice.effort }),
    }
    const itsProvider = this.itsProvider(profileSlug).provider
    if (!aChoiceIsInForce(choice, itsProvider)) {
      return refuseModelChoice('not-its-provider', {
        ...about,
        ...(itsProvider === null ? {} : { itsProvider }),
        named: agentName(profileSlug, this.store.agentIdentities()),
      })
    }
    const list = await this.theListFor(choice.provider, profileSlug, choice.connectionId)
    // A Save or Clear made while the list was read is the later one, and stands.
    if (this.newestModelChoice.get(profileSlug) !== thisChoice) {
      return { ok: true, choice: this.store.modelChoiceOf(profileSlug) }
    }
    const row = theListedRow(list.rows, choice.model)
    const pair = {
      model: row === undefined ? choice.model : theListsSpelling(row, choice.model),
      effort: choice.effort ?? theEffortWhenNoneIsNamed(row, list.rows) ?? null,
    }
    // The pick goes where the saved default sits: the one named, else its own, else the default's.
    const held = this.store.modelChoiceOf(profileSlug)
    const pickedOn = this.pickedOn(
      choice.provider,
      choice.connectionId ??
        (held?.provider === choice.provider ? held.connectionId : undefined) ??
        this.lastDefault.get(choice.provider),
    )
    const result = await this.writes.saveModelChoice(
      profileSlug,
      {
        provider: choice.provider,
        ...pair,
        ...(choice.connectionId === undefined ? {} : { connectionId: choice.connectionId }),
      },
      this.now(),
      pickedOn,
    )
    if (result.kind === 'not-its-provider') {
      return refuseModelChoice('not-its-provider', {
        ...about,
        ...(result.provider === null ? {} : { itsProvider: result.provider }),
        named: agentName(profileSlug, this.store.agentIdentities()),
      })
    }
    if (result.kind === 'no-such-agent') return refuseModelChoice('no-such-agent', said)
    this.agentsMoved()
    return { ok: true, choice: result.choice }
  }

  agentModelAndEffort(profileSlug: string): AgentModelChoice | null {
    return this.store.modelChoiceOf(profileSlug)
  }

  async modelList(
    provider: Provider,
    profileId: string = DEFAULT_PROFILE_ID,
    connectionId?: string,
  ): Promise<ModelList> {
    const list = await this.theListFor(provider, profileId, connectionId)
    // The list's read has just recorded the default an unnamed ask is on.
    const asked = connectionId ?? this.lastDefault.get(provider)
    const lastPicked = this.lastPickOn(provider, asked)
    return {
      provider,
      notAsked: list.notAsked,
      standIn: list.standIn,
      models: list.rows,
      // A pick whose effort this connection changes is not offered back, so no form sends the old one.
      lastPicked:
        lastPicked !== null && this.onItsList(list, provider, asked, lastPicked) !== lastPicked
          ? null
          : lastPicked,
      startsOn:
        this.theSelectedPairIn(list, provider, profileId, connectionId) ??
        this.theProvidersDefaultIn(list, provider, undefined, connectionId),
    }
  }

  /**
   * Not checked with the provider; a provider that refuses the model says so at the call that names
   * it.
   */
  async addHandAddedModel(provider: Provider, model: string): Promise<readonly string[]> {
    const added = await this.writes.addHandAddedModel(provider, model.trim(), this.now())
    this.agentsMoved()
    return added
  }

  /**
   * Records the pick only when the list holds the pair, so a typed model the list lacks stays that
   * conversation's alone. Never rejects, since the conversation has started either way.
   */
  async aPersonPicked(
    provider: Provider,
    profileId: string,
    pair: ModelAndEffort,
    connectionId?: string,
  ): Promise<void> {
    const on = this.pickedOn(provider, connectionId)
    const thisPick = {}
    this.newestLastPick.set(on, thisPick)
    try {
      const list = await this.theListFor(provider, profileId, connectionId)
      // A pick made while the list was read is the later one, and stands.
      if (this.newestLastPick.get(on) !== thisPick) return
      const row = theListedRow(list.rows, pair.model)
      if (
        list.notAsked !== null ||
        row === undefined ||
        judgeAgainstTheList(list.rows, pair) !== null
      ) {
        return
      }
      await this.writes.recordLastPick(
        on,
        { ...pair, model: theListsSpelling(row, pair.model) },
        this.now(),
      )
      this.agentsMoved()
    } catch (error) {
      console.warn(`the last pick on ${provider} was not recorded: ${this.errorMessage(error)}`)
    }
  }

  /** Only hand-added models are stored; a provider's own model comes back at its next answer. */
  async deleteHandAddedModel(provider: Provider, model: string): Promise<readonly string[]> {
    const left = await this.writes.deleteHandAddedModel(provider, model, this.now())
    this.agentsMoved()
    return left
  }

  /**
   * Judged against the list asked as STAND_IN_PROFILE because the new agent has no folder; the
   * provider is the one named, else the one whose list alone holds the model, else the caller's.
   */
  async judgeTheDefaultItNames(
    me: string,
    named: Provider | null,
    asked: { readonly model?: string; readonly effort?: string; readonly connectionId?: string },
  ): Promise<
    | { readonly ok: true; readonly chosen: AgentModelChoice }
    | { readonly ok: false; readonly refusal: ModelRefusal }
  > {
    const provider =
      named ??
      (asked.model === undefined ? null : await this.theProviderWhoseListAloneHolds(asked.model)) ??
      this.theProviderOfConversation(me)
    // Unreachable from a tool call: the calling conversation is running, so it has a provider.
    if (provider === null) throw new Error(`create_agent: ${me} runs on no provider`)
    const list =
      asked.connectionId === undefined
        ? await this.theListFor(provider, STAND_IN_PROFILE)
        : await this.theListFor(provider, STAND_IN_PROFILE, asked.connectionId)
    const defaultModel =
      asked.model === undefined && asked.effort !== undefined
        ? (this.theSelectedPairIn(list, provider, null, asked.connectionId)?.model ??
          list.rows.find((one) => one.isDefault === true && one.addedBy === 'the-provider')?.id)
        : undefined
    const choice = defaultModel === undefined ? asked : { ...asked, model: defaultModel }
    const otherwise =
      asked.connectionId !== undefined && asked.model === undefined && asked.effort === undefined
        ? (this.theSelectedPairIn(list, provider, null, asked.connectionId) ??
          this.theProvidersDefaultIn(list, provider, undefined, asked.connectionId))
        : null
    const verdict = judgeAnAgentsChoice(choice, provider, list, otherwise, 'create')
    return verdict.ok ? { ok: true, chosen: { provider, ...verdict.chosen } } : verdict
  }

  /**
   * An identity row with no folder under any case spelling; with a provider, only that provider's
   * homes count.
   */
  private hasNeverRun(profileSlug: string, provider?: Provider): boolean {
    if (this.store.agentIdentityOf(profileSlug) === null) return false
    const folded = foldProfileName(profileSlug)
    return !this.profiles(provider).some((named) => foldProfileName(named) === folded)
  }

  /**
   * A failed probe stays cached, so a failure already settled before this ask is asked once more. A
   * fresh or still-running probe is shared, only the caller that finds its own failed probe still
   * in place replaces it, and nothing is re-asked during a quit.
   */
  private async modelsAskedAgainIfTheyFailed(
    provider: Provider,
    connectionId?: string,
  ): Promise<ModelCatalogue> {
    const asked = this.connectionAsked(provider, connectionId)
    const key = this.catalogueKey(provider, asked)
    const own = additionalConnectionId(provider, connectionId)
    if (own !== undefined && this.readVersionBeforeModels !== undefined) {
      if (this.isClosing()) return this.modelProbes.get(key) ?? { ok: false, reason: 'closing' }
      const state: CatalogueVersion = this.modelVersions.get(key) ?? {}
      this.modelVersions.set(key, state)
      if (state.reading === undefined) {
        const reading = this.readVersionBeforeModels(provider, own)
          .then((version) => this.setProviderVersion(provider, version, own))
          .finally(() => {
            delete state.reading
          })
        state.reading = reading
      }
      await state.reading
      if (this.isClosing()) return this.modelProbes.get(key) ?? { ok: false, reason: 'closing' }
    }
    const cached = this.currentProbe(provider, asked)
    const stale = cached !== undefined && this.settledModelProbes.has(cached)
    const catalogue = await this.probeModelsFor(provider, asked)
    if (catalogue.ok || !stale || this.isClosing()) return catalogue
    if (this.modelProbes.get(key) === cached) this.modelProbes.delete(key)
    return this.probeModelsFor(provider, asked)
  }

  /** Uses the same memo as window reads, so a launch after one costs no second probe. */
  private async theListIn(provider: Provider, connectionId?: string): Promise<TheListAsked> {
    const catalogue = await this.modelsAskedAgainIfTheyFailed(provider, connectionId)
    return this.theListOf(provider, catalogue)
  }

  /**
   * Looks the profile up under its folder's own case spelling because providerModels checks the
   * name exactly and would otherwise answer `no-profile`. A failed read (such as a quit with
   * nothing cached) still lists hand-added models.
   */
  async theListFor(
    provider: Provider,
    profileId: string,
    connectionId?: string,
  ): Promise<TheListAsked & { readonly standIn: string | null }> {
    const folded = foldProfileName(profileId)
    const own = this.profiles().find((named) => foldProfileName(named) === folded) ?? profileId
    const catalogue = await this.providerModels(own, provider, connectionId).catch(
      (): ModelCatalogue => ({
        ok: false,
        reason: 'closing',
      }),
    )
    return {
      ...this.theListOf(provider, catalogue),
      standIn: catalogue.ok ? (catalogue.standIn ?? null) : null,
    }
  }

  /** Each provider's last-read rows, with hand-added models, without starting another read. */
  theListsAsLastRead(selectedProvider?: Provider, connectionId?: string): ListsAsLastRead {
    const answered = (probe: Promise<ModelCatalogue> | undefined): ModelCatalogue | undefined => {
      const catalogue = probe === undefined ? undefined : this.modelsAnswered.get(probe)
      return catalogue?.ok === true ? catalogue : undefined
    }
    const lists: ListsAsLastRead = {}
    for (const provider of Object.keys(PROVIDER_NAME) as Provider[]) {
      // Nothing is resolved here: an unnamed list is the one the default was last read on, and
      // before any unnamed read, the one Connections says stands in.
      const asked =
        (provider === selectedProvider ? connectionId : undefined) ?? this.lastDefault.get(provider)
      const read =
        answered(this.probeAt(provider, asked)) ??
        (asked === undefined
          ? answered(this.probeAt(provider, this.connections?.builtIns(provider)[0]))
          : undefined)
      if (read !== undefined) lists[provider] = this.theListOf(provider, read).rows
    }
    return lists
  }

  private theListOf(provider: Provider, catalogue: ModelCatalogue): TheListAsked {
    return {
      rows: theList(catalogue.ok ? catalogue.models : [], this.store.handAddedModels(provider)),
      notAsked: catalogue.ok ? null : catalogue,
    }
  }

  /**
   * The agent's default (in force, for this provider), else the connection's last pick, else the
   * provider's by-name default; `null` means the default must come from the provider's list.
   * Synchronous because give-work and service conversations call it without awaiting.
   */
  theSelectedPairIfNamed(
    provider: Provider,
    profileSlug: string | null,
    connectionId?: string,
  ): SelectedModel | null {
    const itsDefault = profileSlug === null ? null : this.store.modelChoiceOf(profileSlug)
    if (
      profileSlug !== null &&
      itsDefault !== null &&
      itsDefault.provider === provider &&
      aChoiceIsInForce(itsDefault, this.itsProvider(profileSlug).provider)
    ) {
      return { model: itsDefault.model, effort: itsDefault.effort, from: 'its-default' }
    }
    const lastPicked = this.lastPickOn(provider, connectionId)
    if (lastPicked !== null) return { ...lastPicked, from: 'the-last-pick' }
    const byName = theDefaultByName(provider)
    return byName === null ? null : { ...byName, from: 'the-providers-default' }
  }

  /** The inherited pick as a launch on this connection runs it, or `null` where nothing names one. */
  theSelectedPairIn(
    list: TheListAsked,
    provider: Provider,
    profileSlug: string | null,
    connectionId?: string,
  ): SelectedModel | null {
    const selected = this.theSelectedPairIfNamed(provider, profileSlug, connectionId)
    if (selected === null) return null
    const asked = connectionId ?? this.lastDefault.get(provider)
    // The by-name default is nobody's choice: an added connection whose list lacks it names its own.
    return selected.from === 'the-providers-default' &&
      list.notAsked === null &&
      this.keepsToItsOwnList(provider, asked) &&
      theListedRow(list.rows, selected.model) === undefined
      ? null
      : this.onItsList(list, provider, asked, selected)
  }

  /**
   * A key connection, built-in or added, judges an inherited effort against its own list; the
   * sign-in keeps picks as saved. With no connection named, it is asked of the default a launch
   * would run on.
   */
  keepsToItsOwnList(provider: Provider, connectionId: string | undefined): boolean {
    const asked = this.connectionAsked(provider, connectionId)
    return this.connections?.keepsToItsOwnList(provider, asked) === true
  }

  /**
   * An inherited model is never replaced: a provider can answer a failed read with its built-in
   * list. Only a listed model's effort that the list does not offer falls to that model's default.
   */
  private onItsList<Pick extends ModelAndEffort>(
    list: TheListAsked,
    provider: Provider,
    connectionId: string | undefined,
    pick: Pick,
  ): Pick {
    if (list.notAsked !== null || !this.keepsToItsOwnList(provider, connectionId)) return pick
    // Nothing says which efforts a hand-added model takes, so none of them unlists it.
    if (theListedRow(list.rows, pick.model)?.addedBy === 'a-person') return pick
    const verdict = judgeAgainstTheList(list.rows, pick)
    if (verdict === null || verdict === 'model-not-offered') return pick
    const row = theListedRow(list.rows, pick.model)
    return { ...pick, effort: theEffortWhenNoneIsNamed(row, list.rows) ?? null }
  }

  /**
   * The by-name default on a built-in connection, else the provider row marked default at its own
   * default effort, or at `carried` when the row names none; `null` when no row qualifies.
   */
  theProvidersDefaultIn(
    list: TheListAsked,
    provider: Provider,
    carried?: string,
    connectionId?: string,
  ): SelectedModel | null {
    const byName =
      additionalConnectionId(provider, connectionId) === undefined
        ? theDefaultByName(provider)
        : null
    if (byName !== null) return { ...byName, from: 'the-providers-default' }
    const row = list.rows.find((one) => one.isDefault === true && one.addedBy === 'the-provider')
    const itsOwn = theEffortWhenNoneIsNamed(row, list.rows)
    const effort = itsOwn === undefined ? carried : itsOwn
    return row === undefined || effort === undefined
      ? null
      : { model: row.id, effort, from: 'the-providers-default' }
  }

  /**
   * A provider's row runs at its own default effort; a hand-added or unlisted model at its row's
   * default, else the provider default's effort. `undefined` means nothing names an effort (not
   * "offers none"), so callers must say so rather than send none.
   */
  theEffortOfAModelNamedAlone(
    list: TheListAsked,
    provider: Provider,
    model: string,
    connectionId?: string,
  ): string | null | undefined {
    const row = theListedRow(list.rows, model)
    const itsDefault = theEffortWhenNoneIsNamed(row, list.rows)
    if (row?.addedBy === 'the-provider') return itsDefault
    if (itsDefault !== null && itsDefault !== undefined) return itsDefault
    const theProviders = this.theProvidersDefaultIn(list, provider, undefined, connectionId)
    return theProviders === null ? undefined : theProviders.effort
  }

  /**
   * Resolves every launch: the named pair, else the agent's default, else the last pick, else the
   * provider's default. The list is read only when needed, and when nothing names a model it throws
   * `nothing-names-a-model`.
   */
  async theSelectedModel(
    provider: Provider,
    /** The identity whose default is asked — `null` for a conversation no identity holds. */
    profileSlug: string | null,
    named: { readonly model?: string; readonly effort?: string },
    connectionId?: string,
  ): Promise<SelectedModel> {
    const unnamed = (list: TheListAsked): SessionUnavailable => {
      const why =
        list.notAsked === null
          ? null
          : list.notAsked.reason === 'refused'
            ? list.notAsked.detail
            : list.notAsked.reason
      return new SessionUnavailable(
        'nothing-names-a-model',
        `${provider}: no model is named, and its list names no default model and effort (${why ?? 'answered'})`,
        { listUnread: { provider, why, model: null } },
      )
    }
    let scoped: Promise<TheListAsked> | undefined
    const readList = (): Promise<TheListAsked> =>
      (scoped ??= this.theListIn(provider, connectionId))
    if (named.model !== undefined) {
      if (named.effort !== undefined) {
        return { model: named.model, effort: named.effort, from: 'named' }
      }
      const list = await readList()
      const effort = this.theEffortOfAModelNamedAlone(list, provider, named.model, connectionId)
      return { model: named.model, effort: effort ?? null, from: 'named' }
    }
    let selected = this.theSelectedPairIfNamed(provider, profileSlug, connectionId)
    // Only a key connection needs its list read, for the effort of an inherited pick.
    if (selected !== null && this.keepsToItsOwnList(provider, connectionId)) {
      selected = this.theSelectedPairIn(await readList(), provider, profileSlug, connectionId)
    }
    if (selected === null) {
      const list = await readList()
      selected = this.theProvidersDefaultIn(list, provider, named.effort, connectionId)
      if (selected === null) throw unnamed(list)
    }
    return named.effort === undefined ? selected : { ...selected, effort: named.effort }
  }

  /**
   * The shared catalogue for a profile; a name with no folder answers `no-profile` and a never-run
   * agent is answered as the stand-in.
   */
  providerModels(
    profileId: string,
    provider: Provider,
    connectionId?: string,
  ): Promise<ModelCatalogue> {
    // During a quit, only hand back a cached probe and never start one; checked first because the
    // stand-in check below reads the database.
    if (this.isClosing()) {
      const answered = this.modelProbes.get(this.catalogueKey(provider, connectionId))
      return (
        answered ??
        Promise.reject(
          new Error('BroCrew is shutting down, so the providers were not asked for their models'),
        )
      )
    }
    // A never-run agent is answered as STAND_IN_PROFILE, and the list says so in `standIn`.
    const standIn = this.hasNeverRun(profileId, provider) ? STAND_IN_PROFILE : null
    const askIn = standIn ?? profileId
    // A name with no folder, such as one still being typed in the launcher, answers `no-profile`
    // rather than a provider refusal.
    if (!this.profiles().includes(askIn)) {
      return Promise.resolve({ ok: false, reason: 'no-profile' })
    }
    return this.modelsAskedAgainIfTheyFailed(provider, connectionId).then((one) =>
      standIn !== null && one.ok ? { ...one, standIn } : one,
    )
  }

  /** Forget one connection's catalogue; with none named, those of both built-in connections. */
  forgetModels(provider: Provider, connectionId?: string): void {
    for (const key of this.keysOf(provider, connectionId)) this.modelProbes.delete(key)
  }

  /** With no connection named, the version is the bundled program's, which both built-ins run. */
  setProviderVersion(provider: Provider, version: string | null, connectionId?: string): void {
    if (version === null) return
    let hadModels = false
    for (const key of this.keysOf(provider, connectionId)) {
      const state: CatalogueVersion = this.modelVersions.get(key) ?? {}
      if (state.value === version) continue
      state.value = version
      this.modelVersions.set(key, state)
      hadModels = this.modelProbes.delete(key) || hadModels
    }
    if (hadModels) this.agentsMoved()
  }

  /** A built-in's change also moves the list read where no connection was resolved. */
  private keysOf(provider: Provider, connectionId?: string): string[] {
    if (connectionId !== undefined) {
      const own = this.catalogueKey(provider, connectionId)
      return additionalConnectionId(provider, connectionId) === undefined ? [provider, own] : [own]
    }
    const builtIns = this.connections?.builtIns(provider) ?? []
    return [provider, ...builtIns.map((id) => this.catalogueKey(provider, id))]
  }

  private connectionAsked(provider: Provider, connectionId?: string): string | undefined {
    if (connectionId !== undefined) return connectionId
    if (this.isClosing()) return this.lastDefault.get(provider)
    const byDefault = this.connections?.of(provider)
    if (byDefault !== undefined) this.lastDefault.set(provider, byDefault)
    return byDefault
  }

  /** The connection a pick is remembered on: the one named, else the one a launch takes. */
  pickedOn(provider: Provider, connectionId?: string): string {
    return (
      this.connectionAsked(provider, connectionId) ?? compatibilityConnectionId(provider, 'sign-in')
    )
  }

  private lastPickOn(provider: Provider, connectionId?: string): ModelAndEffort | null {
    return this.store.lastPicked(provider, this.pickedOn(provider, connectionId))
  }

  private catalogueKey(provider: Provider, connectionId?: string): string {
    return this.keyOf(provider, this.connectionAsked(provider, connectionId))
  }

  private keyOf(provider: Provider, asked: string | undefined): string {
    return asked === undefined ? provider : JSON.stringify([provider, asked])
  }

  private revisionOf(provider: Provider, connectionId: string | undefined): number {
    return this.connections?.revision(provider, connectionId) ?? 0
  }

  private currentProbe(
    provider: Provider,
    connectionId?: string,
  ): Promise<ModelCatalogue> | undefined {
    return this.probeAt(provider, this.connectionAsked(provider, connectionId))
  }

  /** The cached probe, unless its connection's key or sign-in changed since it was asked. */
  private probeAt(
    provider: Provider,
    asked: string | undefined,
  ): Promise<ModelCatalogue> | undefined {
    const probe = this.modelProbes.get(this.keyOf(provider, asked))
    return probe !== undefined && this.askedAt.get(probe) === this.revisionOf(provider, asked)
      ? probe
      : undefined
  }

  /** One catalogue per connection; profiles keep choices rather than copies of its rows. */
  private probeModelsFor(provider: Provider, connectionId?: string): Promise<ModelCatalogue> {
    const known = this.currentProbe(provider, connectionId)
    if (known) return known
    if (this.isClosing()) return Promise.resolve({ ok: false, reason: 'closing' })
    const revision = this.revisionOf(provider, connectionId)
    const answer =
      connectionId === undefined
        ? this.askProviderForModels(provider, DEFAULT_PROFILE_ID)
        : this.askProviderForModels(provider, DEFAULT_PROFILE_ID, connectionId)
    const probe: Promise<ModelCatalogue> = answer.then((catalogue) =>
      this.currentProbe(provider, connectionId) === probe
        ? catalogue
        : this.probeModelsFor(provider, connectionId),
    )
    const settled = (): void => {
      this.settledModelProbes.add(probe)
    }
    void probe.then(settled, settled)
    void probe.then(
      (catalogue) => this.modelsAnswered.set(probe, catalogue),
      () => undefined,
    )
    this.askedAt.set(probe, revision)
    this.modelProbes.set(this.catalogueKey(provider, connectionId), probe)
    return probe
  }

  /**
   * The provider whose list alone holds the model (its own row, an alias target or a hand-added
   * one), else `null` when neither or both do.
   */
  async theProviderWhoseListAloneHolds(model: string): Promise<Provider | null> {
    const providers = Object.keys(PROVIDER_NAME) as Provider[]
    const lists = await Promise.all(
      providers.map((provider) => this.theListFor(provider, STAND_IN_PROFILE)),
    )
    const holders = providers.filter(
      (_, at) => theListedRow(lists[at]?.rows ?? [], model) !== undefined,
    )
    return holders.length === 1 ? (holders[0] ?? null) : null
  }

  /**
   * The provider an agent runs on, and what says so — {@link theProviderOfAnAgent}, the one rule the
   * window reads too, over the provider saved for it and its started conversations.
   */
  itsProvider(profileSlug: string): ItsProvider {
    return theProviderOfAnAgent(
      this.store.providerOf(profileSlug),
      this.store.startedOnOf(profileSlug),
    )
  }

  forgetProviderModels(provider: Provider, connectionId?: string): void {
    this.forgetModels(provider, connectionId)
  }
}
