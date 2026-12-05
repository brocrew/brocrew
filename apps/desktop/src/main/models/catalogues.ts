import {
  // ⚑ **D-042 · R1 — a provider's own default, by name**, where no list need be read to know it.
  theDefaultByName,
} from '@brobot2/runtime'
import { additionalConnectionId, type Provider } from '@brobot2/shared'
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

/** The existing model choices and the one per-host catalogue cache. */
export class ModelCatalogues {
  /** Each provider's newest pick at a new conversation, so an older one is not recorded after it. */
  private readonly newestLastPick = new Map<Provider, object>()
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
   * 🔴 **Say which provider this identity's NEXT conversation starts on** (433, HO-024 §2.1/§2.2),
   * or hand it back to the app's fallback with `null`.
   *
   * ## ⛔ The name, which two rulings and one census all have a claim on
   *
   * ⚑ **`setAgentProvider` is HO-024 §2.2's own word for this verb**, and `433` relay 1 uses it
   * again, so the code and the rulings name one thing. ⛔ **Not `setProvider`**: `417` shipped the
   * sentence a person reads — *"the provider you cannot change once a conversation has started"* —
   * and `a-front-door-that-asks-nothing.test.ts` §1 greps all of `src/main` for
   * `setProvider|changeProvider|switchProvider|swapProvider` to keep it true. A verb by one of
   * those names would take that census red **for a reason it does not mean** (`423` F5.1 found the
   * trap), and — the sharper half — it would be NAMED for the thing it must not do.
   *
   * ⚠️ **`Agent` here means the IDENTITY, as it does in {@link createAgent} and `agentIdentities`
   * beside it — and NOT what `list_agents` means by the word.** On a toolset an *agent* is a live
   * conversation; on this wire it is the durable thing a conversation runs as. ⛔ The collision is
   * named rather than left for a reader: this verb takes a profile slug, it has no session
   * parameter, and there is no toolset it appears on.
   *
   * ## ⚠️ Nothing running moves, and nothing recorded moves either
   *
   * A conversation takes its provider at launch (`417`) and the column is read there (`427`); no
   * `UPDATE provider_session` anywhere in this app sets it. ⛔ **That is the restored ruling rather
   * than a limitation** — HO-024 §2.1 reverts HO-023 §3 to HO-022 §3 precisely so *the same
   * identity on Codex in one project and Claude in another* is expressible, and a write here that
   * reached a live session would delete that case.
   *
   * 🔴 **And the app SAYS so rather than leaving it to be discovered** (HO-025, through `433` relay
   * 1): *"changing it means a new conversation, and the app should SAY that rather than offer a
   * control that silently relaunches."* ⚑ The sentence is `providerTakesEffectNextTime` in
   * `renderer/src/lib/front-door-words.ts`, it is rendered beside the control, and
   * `a-provider-a-person-can-change.test.ts` §4 is what stops it drifting away from this method.
   *
   * ⚠️ **It was written here as `{@link PROVIDER_TAKES_EFFECT_NEXT_TIME}` until `470`, and no such
   * symbol has ever existed** — it is a function, not a constant, and a dispatch grepping for the
   * name this docblock used would have found nothing and concluded the sentence was unwritten.
   * ⛔ A `@link` across the main/renderer boundary cannot be resolved by the compiler either way,
   * which is why it is now a path a reader can open.
   *
   * ⚑ **Read back rather than echoed**, which is 339's rule: the
   * store's own fold decides what the column now says, so a word this app cannot read comes back as
   * *nobody has said* instead of as the thing that was asked for.
   *
   * ⛔ **`null` when there was no row** — the store's refusal to create one, turned into the wire's
   * *there is nothing here to configure*. Criterion 12, through the second configuration door.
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
   * 🔴 **Set this identity's DEFAULT model and effort — what its new conversations start on — or
   * clear it with `null`** (677; D-042 · R2).
   *
   * ## ⛔ The order, and why each question is where it is
   *
   *  1. **Existence first** — `agentIdentityOf`, criterion 12's reader. ⛔ Asked before the provider
   *     is, because a probe is a LAUNCH (`070`): a typo must not cost a provider child.
   *  2. **A clear is not validated** — there is nothing to check a default of nothing against, and a
   *     person must be able to take one back while the provider cannot be reached.
   *  2b. 🔴 **682 · the identity's OWN provider** — `not-its-provider` (`R31b`): a default is always
   *     for the provider the identity runs on, and one with no provider of its own takes either.
   *  3. **The list** ({@link theListFor}) — the provider's own rows and the person's own — asked in
   *     the identity's home, or {@link STAND_IN_PROFILE}'s for an identity with no folder. ⚑ An
   *     effort left `null` takes the model's own default effort when the list names it.
   *  4. **The write**, read back rather than echoed — and ⚑ **R2 · it is the person's last pick on
   *     that provider too**.
   *
   * ⚠️ **Announced on `agents`**, as `setAgentProvider` is: a second window
   * showing this sheet would otherwise go on drawing a default its new conversations no longer start
   * on. ⛔ **A conversation already open keeps its own** (`whatAModelChoiceReaches` says so).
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
      if ((await this.writes.saveModelChoice(profileSlug, null, this.now())).kind !== 'saved') {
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
    // 🔴 **682 · `R31b` — a default is always for the identity's own provider.**
    const itsProvider = this.itsProvider(profileSlug).provider
    if (!aChoiceIsInForce(choice, itsProvider)) {
      return refuseModelChoice('not-its-provider', {
        ...about,
        ...(itsProvider === null ? {} : { itsProvider }),
        // 🔴 **707 · R41** — the identity by the roster's name, never its slug in quotes.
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
    const result = await this.writes.saveModelChoice(
      profileSlug,
      {
        provider: choice.provider,
        ...pair,
        ...(choice.connectionId === undefined ? {} : { connectionId: choice.connectionId }),
      },
      this.now(),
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

  /** ⚑ **The default {@link setAgentModelAndEffort} wrote, or `null`** (677) — the sheet's read. */
  agentModelAndEffort(profileSlug: string): AgentModelChoice | null {
    return this.store.modelChoiceOf(profileSlug)
  }

  /**
   * 🔴 **D-042 · R3 — the ONE list a person picks from**, for one provider and one agent
   * ({@link ModelList}): the provider's rows (with what an alias points at, each model's efforts and
   * the provider's default) and the person's own, the last pick, and what a new conversation of this
   * agent starts on when nothing is named — R1's order.
   *
   * ⚑ Asked as {@link providerModels} asks: an agent with no folder in {@link STAND_IN_PROFILE}'s
   * home, a failure already cached asked once more, and nothing creates a folder.
   */
  async modelList(
    provider: Provider,
    profileId: string = DEFAULT_PROFILE_ID,
    connectionId?: string,
  ): Promise<ModelList> {
    const list = await this.theListFor(provider, profileId, connectionId)
    // The list's read has just recorded the default an unnamed ask is on.
    const asked = connectionId ?? this.lastDefault.get(provider)
    const lastPicked = this.store.lastPicked(provider)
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
   * 🔴 **D-042 · R3 — a person adds a model to a provider's list by hand**, answering the hand-added
   * models after it. ⛔ **Never checked** (R3: no test call, nothing spent): a provider that refuses
   * it says so in its own words at the call that names it (D-039). ⚑ Announced on `agents`.
   */
  async addHandAddedModel(provider: Provider, model: string): Promise<readonly string[]> {
    const added = await this.writes.addHandAddedModel(provider, model.trim(), this.now())
    this.agentsMoved()
    return added
  }

  /**
   * ⚑ **D-042 · R2 — a person picked this pair on this provider**, at a door only the window reaches
   * (a new conversation they started naming a model). ⚑ Announced on `agents`.
   *
   * ⛔ **Only a pair the list holds** — {@link aPersonPickedItFor}'s rule, for its reason: the box
   * takes anything, and a model it took that the list does not hold is that conversation's alone —
   * never what every later start naming nothing runs. ⚑ Asked of the list the launch's own home
   * reads, memoized; ⚠️ never rejects — a pick not recorded is a later start resolving otherwise,
   * and the conversation it was made for has started either way.
   */
  async aPersonPicked(
    provider: Provider,
    profileId: string,
    pair: ModelAndEffort,
    connectionId?: string,
  ): Promise<void> {
    const thisPick = {}
    this.newestLastPick.set(provider, thisPick)
    try {
      const list = await this.theListFor(provider, profileId, connectionId)
      // A pick made while the list was read is the later one, and stands.
      if (this.newestLastPick.get(provider) !== thisPick) return
      const row = theListedRow(list.rows, pair.model)
      if (
        list.notAsked !== null ||
        row === undefined ||
        judgeAgainstTheList(list.rows, pair) !== null
      ) {
        return
      }
      // ⚑ Kept as the list spells the model, however it was typed.
      await this.writes.recordLastPick(
        provider,
        { ...pair, model: theListsSpelling(row, pair.model) },
        this.now(),
      )
      this.agentsMoved()
    } catch (error) {
      console.warn(`the last pick on ${provider} was not recorded: ${this.errorMessage(error)}`)
    }
  }

  /**
   * ⚑ **D-042 · R3 — a person takes a model they added off the list.** ⚠️ A provider's own model is
   * never stored, so it cannot be deleted: it comes back at the provider's next answer.
   */
  async deleteHandAddedModel(provider: Provider, model: string): Promise<readonly string[]> {
    const left = await this.writes.deleteHandAddedModel(provider, model, this.now())
    this.agentsMoved()
    return left
  }

  /**
   * 🔴 **D-042 · R4 — the default `create_agent` names for the agent it makes, judged by the one seam**
   * (`model-rails.ts`: the list, then the model's efforts), against the list in
   * {@link STAND_IN_PROFILE}'s home — the new agent has no folder to ask in. ⚑ For the provider it
   * names, else the provider whose list alone holds the model, else the caller's own: a default
   * holds its provider (`R31a`).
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
    // ⛔ **Unreachable while a tool call is made**: the caller is mid-call, so it runs.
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
   * 🔴 **682 · an AGENT that has never run — an identity row, and no folder under any spelling** —
   * whose list is asked in {@link STAND_IN_PROFILE}'s home. ⚑ Folded both ways, the model door's own
   * comparison, so an identity whose folder was made in another case has run. With a provider,
   * only that provider's homes count.
   */
  private hasNeverRun(profileSlug: string, provider?: Provider): boolean {
    if (this.store.agentIdentityOf(profileSlug) === null) return false
    const folded = foldProfileName(profileSlug)
    return !this.profiles(provider).some((named) => foldProfileName(named) === folded)
  }

  /**
   * ⚑ **One provider's list in one home, with a FAILURE already cached asked once more** — the model
   * door's rule (`677`'s review), which `682` gave a launch and `689` gives
   * {@link providerModels} (`685` H1). ⚑ **One rule for every door that asks.**
   *
   * ⛔ **Why at all**: {@link probeModelsFor} memoizes the promise for the life of the app, failures
   * included, and only a sign-in forgets it — so one network blip left an agent's menus reading
   * *"could not be asked"*, and refused every later Save, until a restart. ⚑ Every caller is a
   * person's gesture or a launch that is paying for children anyway: a Save, a press on *Choose…*,
   * a window asking what a profile can run. ⚠️ **Not the memo**: `probeModelsFor` stays the one
   * cache, and a success stays a value — asking again costs a child only while it keeps failing.
   *
   * ⚠️ **Only a failure that was ALREADY cached** (`677`'s review, round two): one this ask just
   * produced is fresh, and asking again at once would spend a second child — up to twice the probe's
   * bound — on an answer a moment old. ⚑ **689 · *already* means SETTLED when this ask looked**
   * (`689`'s review): a probe another ask started and is still waiting on is fresh too, so two asks
   * in one tick share its answer rather than spending a child each.
   *
   * ⛔ **And ONE re-ask for every caller that met the same failure** (`689`'s review): each forgets
   * only the promise it awaited, so a second caller finding a newer probe in its place joins that
   * one — instead of deleting a probe still running and starting another child.
   *
   * 🔴 **Never during a quit** (`689`'s review): asking again runs `prepareProviderHome` before the
   * launch registry can refuse the child, and a quit hands back what it has (070, from 068 finding 7).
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
            if (state.reading === reading) delete state.reading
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

  /**
   * 🔴 **D-042 · R3 — one provider's list in the home of a profile a launch prepared**: the provider's rows, then
   * the models a person added by hand ({@link theList}). ⚑ Asked through
   * {@link modelsAskedAgainIfTheyFailed}, the one memo every door shares, so a launch after a window
   * read costs no second child.
   */
  private async theListIn(provider: Provider, connectionId?: string): Promise<TheListAsked> {
    const catalogue = await this.modelsAskedAgainIfTheyFailed(provider, connectionId)
    return this.theListOf(provider, catalogue)
  }

  /**
   * ⚑ **D-042 · R3 — one provider's list for an agent, asked as the window asks it**
   * ({@link providerModels}: an agent with no folder is answered in {@link STAND_IN_PROFILE}'s home,
   * and nothing creates a folder). ⚠️ During a quit with nothing cached, the provider's rows are
   * missing for `closing`, and a person's own models still list.
   *
   * ⚠️ **Asked under the folder's OWN spelling**, the key its list was memoized under (`187`: a
   * directory keeps the case it was made with; an identity's slug is folded, and a give names an
   * agent as it likes). ⛔ Asked under any other, {@link providerModels}' exact test answers
   * `no-profile` for an agent that has a folder — every door here would call that an outage.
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

  /** ⚑ **D-042 · a catalogue and a person's own models, as one list.** */
  private theListOf(provider: Provider, catalogue: ModelCatalogue): TheListAsked {
    return {
      rows: theList(catalogue.ok ? catalogue.models : [], this.store.handAddedModels(provider)),
      notAsked: catalogue.ok ? null : catalogue,
    }
  }

  /**
   * 🔴 **D-042 · R1 — the pair a conversation starts on when nothing named one for it, where no
   * list need be asked**: its agent's default (in force, and for this provider), else the last pair
   * a person picked on this provider, else the provider's own default where it has one by name
   * (Claude's). ⚑ `null` is *read the provider's list* — Codex's default is a row of it.
   *
   * ⚑ **Synchronous**, so a give can ask it inside its stretch (D-016 · R2).
   */
  theSelectedPairIfNamed(provider: Provider, profileSlug: string | null): SelectedModel | null {
    const itsDefault = profileSlug === null ? null : this.store.modelChoiceOf(profileSlug)
    if (
      profileSlug !== null &&
      itsDefault !== null &&
      itsDefault.provider === provider &&
      aChoiceIsInForce(itsDefault, this.itsProvider(profileSlug).provider)
    ) {
      return { model: itsDefault.model, effort: itsDefault.effort, from: 'its-default' }
    }
    const lastPicked = this.store.lastPicked(provider)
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
    const selected = this.theSelectedPairIfNamed(provider, profileSlug)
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
   * ⚑ **D-042 · R1 — the provider's own default, BY NAME** — Claude's without asking, else the row
   * its list marks `isDefault`, at that row's own default effort ({@link theEffortWhenNoneIsNamed}).
   * ⚑ **A row that names none of its efforts its default is completed by `carried`** — the effort
   * its caller already holds (one named alone, or the one a conversation runs at) — where the row
   * names no default effort. ⛔ `null` when the list was not given, marks none, or marks a row that offers efforts
   * and nothing names one of them: never an unnamed default.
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
   * ⚑ **D-042 · R1 — the effort a model named without one runs at**: a row of the PROVIDER's runs
   * at its own default, else at the provider's default row's where it offers that one
   * ({@link theEffortWhenNoneIsNamed}) — `null` only for a row that offers none. A model a person
   * added, or one the list does not hold, runs at its row's default where the list gave it one,
   * else at the provider's default effort — `null` where the provider's default offers none. ⛔
   * **`undefined` when nothing can name it** — a provider's row that offers efforts, none of them
   * named its default, or a list that could not be read or names no default effort — which is
   * never *"it offers none"*: a caller says so rather than send an absence.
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
   * 🔴 **D-042 · R1 — every call names its model and effort: the one resolution every launch asks**
   * (a person's start, a give's start, a wake, a replacement), in the ruling's order — what was
   * NAMED for this conversation; else its agent's default; else the last pair a person picked on
   * this provider; else the provider's own default, BY NAME.
   *
   * ⚑ **Asked after the launch's home is prepared**, so a list it needs is read in that home — the
   * one the conversation runs under. ⚠️ A list is read only when a model is named without an
   * effort, an effort is named without a model, or the provider's default is a row of its list
   * (Codex).
   *
   * A named model can launch without an explicit effort when discovery cannot suggest one.
   * An explicitly named effort reaches the provider. If neither the caller nor the defaults name
   * a model, the launch still reports `nothing-names-a-model`.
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
    let selected = this.theSelectedPairIfNamed(provider, profileSlug)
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

  /** Read the shared catalogue without creating a home for a profile that does not exist. */
  providerModels(
    profileId: string,
    provider: Provider,
    connectionId?: string,
  ): Promise<ModelCatalogue> {
    // ⚠️ **Refused once a quit has started, and only when nothing is cached** (070, from 068
    // finding 7). A probe answered earlier is a value, not a process, and handing it back during a
    // shutdown costs nothing. Starting a NEW one does: a give, a Save or an agent's tool asking for
    // a list as the person hits ⌘Q is exactly the shape 068 described.
    //
    // A rejection rather than a catalogue, deliberately — and ⚠️ **its ORIGINAL argument expired
    // with 310**: {@link ModelCatalogue} can say *"we did not ask, because the app is closing"* in
    // as many words. It stays for 070/068 finding 7: the guard exists to stop a provider child being
    // spawned during a quit, and a value here would still have to be produced without spawning one.
    // ⚑ No window reaches it during a quit: its list door is refused at `DURING_A_QUIT`.
    //
    // 🔴 **689 · FIRST, and it hands back what is cached AS IT IS** (`689`'s review). ⛔ It used to
    // sit after the stand-in question below, which READS THE DATABASE — so a read still asking
    // after the connection closed was told the connection was closed. ⚑ Asked of the profile's OWN home only: a never-run agent's
    // stand-in list is refused during a quit rather than decided from a store that may be gone, and
    // a failure is handed back rather than asked again ({@link modelsAskedAgainIfTheyFailed}).
    if (this.isClosing()) {
      const answered = this.modelProbes.get(this.catalogueKey(provider, connectionId))
      return (
        answered ??
        Promise.reject(
          new Error('BroCrew is shutting down, so the providers were not asked for their models'),
        )
      )
    }
    // 🔴 **682 · an AGENT that has never run is answered from {@link STAND_IN_PROFILE}'s home** (`R31d`),
    // and its list says so (`standIn`). ⚑ Its own folder would be created by asking in it, which the
    // guard below exists to prevent; the stand-in's is the product's own, which this read already
    // asks in for BroBot's launcher. ⛔ **A name with no identity row still answers `no-profile`** —
    // somebody typing a new profile's name is not an agent that exists.
    const standIn = this.hasNeverRun(profileId, provider) ? STAND_IN_PROFILE : null
    const askIn = standIn ?? profileId
    // 🔴 **A profile that does not exist yet is not probed, and this guard is what makes taking a
    // `profileId` safe at all** (257 §2, holding 190 H2 / 197 §2's rule). `prepareProviderHome` —
    // the first thing a probe does — CREATES the home, and for Codex copies the machine credential
    // into it. So without this line, merely rendering a launcher for a name somebody was still
    // typing would bring a profile into existence and provision a credential for it: exactly the
    // *"asking a question wrote a credential to disk"* defect `098`'s review found on the auth path,
    // reintroduced through the menu. `createProviderAuthOps` puts the same rule on its own door.
    //
    // Return `no-profile` explicitly while keeping the launcher's free-text field. A profile created by launch cannot yet supply a catalogue; that differs from a provider refusing to list models.
    if (!this.profiles().includes(askIn)) {
      return Promise.resolve({ ok: false, reason: 'no-profile' })
    }
    // ⚑ **689 · a failure already cached is asked once more** (`685` H1) — the Save door's rule;
    // see {@link modelsAskedAgainIfTheyFailed}.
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
   * The provider whose list alone holds this model — its own rows, an alias's target, or one a person
   * added — else `null`: neither list holds it, or both do. ⚑ Asked only where nothing names an
   * agent's provider yet or a give names a model without a provider. ⛔ In
   * {@link STAND_IN_PROFILE}'s home, as a new agent's default is judged: an agent's own home is
   * prepared only for the provider it runs on.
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
