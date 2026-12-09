import { type Caller, aPersonIsAsking } from '../conversation-caller'
import {
  type ApprovalModeDisclosure,
  type ProviderConfigInfo,
  type RuntimeChangeMessage,
} from '../../../shared/runtime-ipc'
import {
  describeApprovalMode,
  approvalDisclosure,
  settingsDisclosure,
} from '../session-disclosures'
import type {
  SessionSettingChanged,
  ModelAndEffort,
  WhatAPickBecame,
  ReportedModel,
} from '../../../shared/model-choice-contracts'
import { resolveReasoningEffort, theDefaultByName } from '@brobot2/runtime'
import type { TheListAsked } from '../../models/model-rails'
import { DEFAULT_PROFILE_ID } from '../../profiles'
import { staysOnItsMachine } from '../host-connections'
import {
  theListedRow,
  theEffortsOf,
  theEffortWhenNoneIsNamed,
  judgeAgainstTheList,
  theListsSpelling,
} from '../../../shared/model-choice'
import { additionalConnectionId, type Provider } from '@brobot2/shared'
import type { RecordedSession, SessionStore } from '../../db/session-store'
import { whyNoSettingForItsNextStart } from './reopens'
import type { HostedSession } from './hosted-session'
import { onItsWayOut, type SessionSlot } from './session-slot'
import type { ModelCatalogues } from '../../models/catalogues'
import type { RuntimeHostDeps } from '../host-dependencies'
import type { SessionSettingRows } from '../../database/session-settings'

/** What SessionSettings reaches in RuntimeHost, each read only when called. */
interface SessionSettingsHost {
  slots(): ReadonlyMap<string, SessionSlot>
  modelCatalogues(): ModelCatalogues
  replacedBy(): ReadonlyMap<string, string>
  canFirstStartAsANormalConversation(row: RecordedSession): boolean
  now(): number
  publishStateIfChanged(session: HostedSession): void
  /** A save the quit started: the quit does not finish before it, and reports its failure. */
  theQuitWaitsFor(save: Promise<void>): void
  /** A setting's awaited write, failing as a record write fails. */
  recordCommand(session: HostedSession, command: () => Promise<void>, table?: string): Promise<void>
  settingRows(): SessionSettingRows
  require(sessionId: string, by: Caller): HostedSession
  stateMayHaveMoved(conversation: string): void
  theOneInItsPlace(sessionId: string): string
  thePairItRunsOn(conversation: string): ModelAndEffort | null
  theWorldMoved(what: RuntimeChangeMessage['what']): void
}

type SessionSettingsDeps = {
  readonly store: Pick<
    SessionStore,
    'connectionOf' | 'findLive' | 'modelChoiceOf' | 'recordedOne' | 'whatItRunsOn'
  >
} & Pick<RuntimeHostDeps, 'door' | 'readProviderConfig'>

type SettingChange =
  | { kind: 'model'; model: string | undefined; connectionId?: string }
  | { kind: 'reasoningEffort'; effort: string | undefined }
  | { kind: 'planMode'; on: boolean }

/** A model or effort a person picked that is not on its conversation's row yet. */
interface PendingPick {
  readonly sessionId: string
  /** What they picked; a part only a provider's list could name is left out. */
  readonly picked: {
    readonly model?: string
    readonly effort?: string
    readonly connectionId?: string
  }
  /** Set once the quit has saved it: its change then touches nothing more and answers this. */
  keptByTheQuit?: SessionSettingChanged
}

/** A conversation's mode, model, effort or plan mode, changed live or kept for its next start. */
export class SessionSettings {
  constructor(
    private readonly readDeps: () => SessionSettingsDeps,
    private readonly host: SessionSettingsHost,
  ) {}

  /** RuntimeHost's wrapped deps, read when used: the leaf is built before RuntimeHost wraps them. */
  private get deps(): SessionSettingsDeps {
    return this.readDeps()
  }

  /**
   * Start (or stop) prompting for consequential actions, from this session's NEXT turn (034).
   *
   * The delay is the providers' — see `ApprovalModeSwitch` for the wire evidence — and it is
   * carried all the way out to the caller rather than smoothed over: the returned disclosure states
   * what the session is running under NOW, separately from what it will run under next.
   *
   * Recorded before it is reported, for the same reason the create-time choice is (078): a resumed
   * session must carry on with the mode the user last chose, not the one the conversation opened
   * with. A recording failure is surfaced, never swallowed — a mode that did not persist would
   * silently revert on resume, and the dangerous direction of that revert is the quiet one.
   */
  async setApprovalMode(
    sessionId: string,
    mode: 'ask' | 'auto',
    by: Caller,
  ): Promise<ApprovalModeDisclosure> {
    // ⚑ **D-017b · a conversation nothing runs takes the change on its row**, for its next start.
    const recorded = this.aSettingForItsNextStart(sessionId, by)
    if (recorded !== null) {
      await this.host.settingRows().setApprovalMode(sessionId, mode)
      return {
        approvalMode: mode,
        pendingApprovalMode: null,
        approvalNote: describeApprovalMode(recorded.provider, mode),
        blanketGrants: [],
      }
    }
    const session = this.host.require(sessionId, by)
    await session.handle.setApprovalMode(mode)
    await this.host.recordCommand(
      session,
      () => this.host.settingRows().setApprovalMode(sessionId, mode),
      'provider_session',
    )
    // Published as well as returned: a second window watching the same session has no command
    // result to learn this from, and the two must not disagree about what it is running.
    this.host.publishStateIfChanged(session)
    return approvalDisclosure(session)
  }

  /**
   * Change the model, the reasoning effort, or plan mode, mid-conversation (076).
   *
   * All three follow {@link setApprovalMode} exactly — handle, then row, then publish — and for the
   * same reason it does: a change that did not persist would silently revert on resume, and the user
   * would have no way to tell which of the two values they were looking at was true. Written as one
   * method with a discriminated argument rather than three near-identical ones, because the ordering
   * IS the contract and three copies of it is three chances to get the order wrong.
   *
   * ⚠️ **The handle goes first, and a rejection stops everything.** Each adapter refuses what it
   * cannot deliver — an effort Claude does not have, a plan-mode exit that belongs to a card — so
   * letting the row move first would persist a change the provider never accepted, and the next
   * resume would apply it. Nothing is written unless the session took it.
   *
   * 🔴 **D-042 · R1 — *the provider's default* is named, never an absence**: a model left blank is
   * the provider's own default model by name, an effort left blank the model's own default effort —
   * resolved before anything is touched ({@link theSettingNamed}). ⚑ **R2 — and a person's change
   * becomes its agent's DEFAULT and their last pick** ({@link aPersonPickedItFor}) — ⚠️ when the
   * list holds the pair: a model it does not hold, or any while the provider's list cannot be read,
   * is this conversation's alone. The agent's other open conversations keep their own. ⚑ **D-048 —
   * and the answer says which it became** ({@link SessionSettingChanged.thePick}), so a window
   * draws what happened rather than predicting it.
   */
  /**
   * Each conversation's newest model press and newest effort press while it is still on its way,
   * oldest press first. A press that is no longer here was replaced, and writes nothing.
   */
  private readonly newestSettingPress = new Map<string, PendingPick>()

  private quitHasBegun = false

  /**
   * The quit's first step: each pick still on its way is saved as it was picked, in the order the
   * picks were made. A pick made from now on is saved the same way, as it is made.
   */
  keepThePendingPicks(): void {
    this.quitHasBegun = true
    const pending = [...this.newestSettingPress.values()]
    this.newestSettingPress.clear()
    for (const pick of pending) this.keepAsPicked(pick)
  }

  /** Saved with no list asked; its change then writes nothing more and answers what the row holds. */
  private keepAsPicked(pick: PendingPick): SessionSettingChanged {
    const { sessionId, picked } = pick
    if (picked.model !== undefined || picked.effort !== undefined) {
      this.host.theQuitWaitsFor(
        this.host.settingRows().keepAPersonsChoice(sessionId, { ...picked, at: this.host.now() }),
      )
    }
    pick.keptByTheQuit = { settings: this.theRowsSettings(sessionId), thePick: null }
    return pick.keptByTheQuit
  }

  async setSessionSetting(
    sessionId: string,
    change: SettingChange,
    by: Caller,
  ): Promise<SessionSettingChanged> {
    sessionId = this.host.theOneInItsPlace(sessionId)
    const starting = this.host.slots().get(sessionId)
    if (starting?.session === null && !onItsWayOut(starting)) {
      await Promise.allSettled([starting.arrived])
      sessionId = this.host.theOneInItsPlace(sessionId)
    }
    // ⛔ **Gated before anything is asked**: a caller this door refuses costs no provider list (a
    // list is a launch, `070`). ⚑ Asked again below, after the naming's await.
    if (change.kind !== 'planMode' && this.aSettingForItsNextStart(sessionId, by) === null) {
      this.host.require(sessionId, by)
    }
    if (change.kind === 'planMode') return this.applyTheSetting(sessionId, change, by)
    const pressed = `${change.kind}:${sessionId}`
    const pick: PendingPick = { sessionId, picked: this.whatWasPicked(sessionId, change) }
    if (this.quitHasBegun) return this.keepAsPicked(pick)
    this.newestSettingPress.delete(pressed)
    this.newestSettingPress.set(pressed, pick)
    try {
      return await this.applyTheSetting(sessionId, change, by, { pressed, pick })
    } catch (error) {
      if (pick.keptByTheQuit !== undefined) return pick.keptByTheQuit
      throw error
    } finally {
      if (this.newestSettingPress.get(pressed) === pick) this.newestSettingPress.delete(pressed)
    }
  }

  /** The settings a conversation's row holds, as its next start will run them. */
  private theRowsSettings(sessionId: string): SessionSettingChanged['settings'] {
    const row = this.deps.store.findLive(sessionId)
    return {
      model: row?.model ?? null,
      pendingModel: null,
      reasoningEffort: resolveReasoningEffort(row ?? undefined) ?? null,
      pendingReasoningEffort: null,
      planMode: false,
      pendingPlanMode: null,
      ...this.whatWasReported(sessionId),
    }
  }

  /** A model left blank is the provider's default where it has one by name, with no list asked. */
  private whatWasPicked(
    sessionId: string,
    change: Exclude<SettingChange, { kind: 'planMode' }>,
  ): PendingPick['picked'] {
    if (change.kind === 'reasoningEffort') {
      return change.effort === undefined ? {} : { effort: change.effort }
    }
    const provider =
      this.host.slots().get(sessionId)?.session?.provider ??
      this.deps.store.recordedOne(sessionId)?.provider
    const connectionId = change.connectionId ?? this.deps.store.connectionOf(sessionId)
    const model =
      change.model ??
      (provider && additionalConnectionId(provider, connectionId) === undefined
        ? theDefaultByName(provider)?.model
        : undefined)
    return model === undefined
      ? {}
      : {
          model,
          ...(change.connectionId === undefined ? {} : { connectionId: change.connectionId }),
        }
  }

  /** What a person's change names, as the row keeps it: the model with its connection, and the effort. */
  private theChoiceNamed(
    named:
      | { kind: 'model'; model: string; effort?: string | null; connectionId?: string }
      | { kind: 'reasoningEffort'; effort: string | null },
    requestedConnection: string | undefined,
  ) {
    return {
      ...(named.kind === 'model'
        ? {
            model: named.model,
            ...(requestedConnection === undefined ? {} : { connectionId: requestedConnection }),
          }
        : {}),
      ...(named.kind === 'reasoningEffort' || named.effort !== undefined
        ? { effort: named.effort ?? null }
        : {}),
      at: this.host.now(),
    }
  }

  private async applyTheSetting(
    sessionId: string,
    change: SettingChange,
    by: Caller,
    press?: { readonly pressed: string; readonly pick: PendingPick },
  ): Promise<SessionSettingChanged> {
    const { named, list, provider } =
      change.kind === 'planMode'
        ? { named: change, list: null, provider: undefined }
        : await this.theSettingNamed(sessionId, change)
    sessionId = this.host.theOneInItsPlace(sessionId)
    if (press?.pick.keptByTheQuit !== undefined) return press.pick.keptByTheQuit
    // A press of the same setting made while this one's list was read is the later one, and stands:
    // this one writes nothing and answers the settings as they are.
    const overtaken =
      press !== undefined && this.newestSettingPress.get(press.pressed) !== press.pick
    const currentProvider =
      this.host.slots().get(sessionId)?.session?.provider ??
      this.deps.store.recordedOne(sessionId)?.provider
    if (!overtaken && provider !== undefined && currentProvider !== provider) {
      throw new Error('Provider changed. Pick again.')
    }
    const requestedConnection = named.kind === 'model' ? named.connectionId : undefined
    // ⚑ **D-017b · a conversation nothing runs takes the model or the effort on its row**, for its
    // next start — ⛔ never plan mode: a start leaves planning (R99), so a plan asked for now would
    // be taken away by the start that carries it.
    const recorded = this.aSettingForItsNextStart(sessionId, by)
    if (recorded !== null) {
      if (named.kind === 'planMode') {
        throw new Error('planning is chosen once this conversation has taken its next message')
      }
      // ⚑ A new model's effort, when the one it ran at is not one the model offers. 🔴 **682 ·
      // `R31c` — a PERSON set this conversation's model or effort**, as the live arms do.
      if (!overtaken) {
        await this.host
          .settingRows()
          .keepAPersonsChoice(sessionId, this.theChoiceNamed(named, requestedConnection))
      }
      const row = this.deps.store.findLive(sessionId)
      const connectionId = this.deps.store.connectionOf(sessionId)
      const pair = row?.model == null ? null : { model: row.model, effort: row.reasoningEffort }
      const settings = this.theRowsSettings(sessionId)
      return {
        settings:
          connectionId === null
            ? settings
            : {
                ...settings,
                nextConnection: {
                  connectionId,
                  model: row?.model ?? null,
                  effort: settings.reasoningEffort,
                },
              },
        thePick:
          list === null || overtaken
            ? null
            : await this.aPersonPickedItFor(
                sessionId,
                recorded.provider,
                recorded.profileId,
                pair,
                list,
              ),
      }
    }
    const session = this.host.require(sessionId, by)
    if (overtaken) return { settings: settingsDisclosure(session), thePick: null }
    const nextConnection = requestedConnection ?? this.deps.store.connectionOf(sessionId)
    if (
      named.kind !== 'planMode' &&
      nextConnection != null &&
      nextConnection !== session.connection?.id
    ) {
      await this.host.recordCommand(
        session,
        () =>
          this.host
            .settingRows()
            .keepAPersonsChoice(sessionId, this.theChoiceNamed(named, requestedConnection)),
        'provider_session',
      )
      const row = this.deps.store.whatItRunsOn(sessionId)
      const thePick =
        list === null
          ? null
          : await this.aPersonPickedItFor(
              sessionId,
              session.provider,
              session.profileId,
              row?.model == null ? null : { model: row.model, effort: row.reasoningEffort },
              list,
            )
      this.host.publishStateIfChanged(session)
      return { settings: settingsDisclosure(session), thePick }
    }
    switch (named.kind) {
      case 'model':
        await session.handle.setModel(named.model)
        // ⚑ A new model's effort, when the one it ran at is not one the model offers.
        if (named.effort !== undefined) {
          await session.handle.setReasoningEffort(named.effort ?? undefined)
        }
        if (press?.pick.keptByTheQuit !== undefined) return press.pick.keptByTheQuit
        await this.host.recordCommand(
          session,
          () => {
            const { model, reasoningEffort } = session.handle.settings
            return this.host.settingRows().keepAPersonsChoice(sessionId, {
              effort: reasoningEffort.requested ?? null,
              model: model.requested ?? null,
              ...(requestedConnection === undefined ? {} : { connectionId: requestedConnection }),
              at: this.host.now(),
            })
          },
          'provider_session',
        )
        break
      case 'reasoningEffort':
        await session.handle.setReasoningEffort(named.effort ?? undefined)
        if (press?.pick.keptByTheQuit !== undefined) return press.pick.keptByTheQuit
        // 🔴 **682 · `R31c`**, as the model arm above.
        await this.host.recordCommand(
          session,
          () =>
            this.host
              .settingRows()
              .keepAPersonsChoice(sessionId, { effort: named.effort, at: this.host.now() }),
          'provider_session',
        )
        break
      case 'planMode':
        // ⚠️ **The refusal comes BEFORE the handle call, and that ordering is the point.** Only the
        // ON direction is reachable here: turning plan mode OFF is the go-ahead, and it goes through
        // `endPlanMode`, which composes the release with a message (the 076 ruling — one gesture, one
        // command). Refusing after the handle had already moved would leave a session that has
        // stopped planning, was never persisted as such, and never said anything — the half-gesture
        // that ruling exists to prevent. Nothing has moved at this line.
        if (!named.on) {
          throw new Error('To end planning, send a message.')
        }
        await session.handle.setPlanMode(true)
        await this.host.recordCommand(
          session,
          () => this.host.settingRows().startPlanMode(sessionId, this.host.now()),
          'provider_session',
        )
        // ⚑ 740 · what the ledger now holds — {@link recordPlanPhase} compares against it.
        session.planAsRecorded = true
        // ⚑ **D-018 · planning**: its idle countdown goes ({@link idleEnoughToStop}).
        this.host.stateMayHaveMoved(sessionId)
        break
    }
    // ⚑ **D-042 · R2** — the conversation's pair from its next message is the agent's default now,
    // and the person's last pick, where the list holds it ({@link aPersonPickedItFor}).
    const { model, reasoningEffort } = session.handle.settings
    const thePick =
      list === null
        ? null
        : await this.aPersonPickedItFor(
            sessionId,
            session.provider,
            session.profileId,
            model.requested === undefined
              ? null
              : { model: model.requested, effort: reasoningEffort.requested ?? null },
            list,
          )
    this.host.publishStateIfChanged(session)
    return { settings: settingsDisclosure(session), thePick }
  }

  /**
   * 🔴 **D-042 · R1 — a person's setting, NAMED**: a model left blank is the provider's own default
   * model, by name (a default row that names no effort of its own, where it offers the one the
   * conversation runs at — {@link theProvidersDefaultIn}); an effort left blank is the
   * conversation's model's own default effort ({@link theEffortOfAModelNamedAlone} — `null` for a
   * model that offers none). ⚑ **And a new model brings its effort along**: the effort the
   * conversation runs at is kept when that model offers it, else it becomes the model's own default
   * — so the pair stays one the list holds. ⚑ Read from the list a window reads
   * ({@link theListFor}), so nothing here creates a folder — and handed back with the setting, for
   * {@link aPersonPickedItFor}'s question. ⚠️ **A model or an effort nobody can name is said, never
   * sent as an absence** — by its cause: the provider's list could not be read, or it names no
   * default (a model and effort, or an effort the model offers).
   */
  private async theSettingNamed(
    sessionId: string,
    change:
      | { kind: 'model'; model: string | undefined; connectionId?: string }
      | { kind: 'reasoningEffort'; effort: string | undefined },
  ): Promise<{
    readonly named:
      | { kind: 'model'; model: string; effort?: string | null; connectionId?: string }
      | { kind: 'reasoningEffort'; effort: string | null }
    readonly list: TheListAsked
    readonly provider: Provider
  }> {
    const live = this.host.slots().get(sessionId)?.session ?? null
    const row = live === null ? this.deps.store.recordedOne(sessionId) : null
    const provider = live?.provider ?? row?.provider
    if (provider === undefined) throw new Error('there is no record of this conversation here')
    const requested =
      change.kind === 'model' && change.connectionId !== undefined
        ? this.deps.door.chosen(provider, change.connectionId)
        : undefined
    const recorded = this.deps.store.connectionOf(sessionId)
    if (requested !== undefined) {
      const current =
        live?.connection ??
        this.deps.door.recorded().find((one) => one.id === recorded) ??
        (recorded === null ? undefined : this.deps.door.removed(provider, recorded))
      if (!staysOnItsMachine(current, requested)) {
        throw new Error('That conversation stays on its machine.')
      }
    }
    const requestedConnection = requested?.id
    const connectionId = requestedConnection ?? recorded
    const scope: [] | [string] = connectionId == null ? [] : [connectionId]
    const list = await this.host
      .modelCatalogues()
      .theListFor(provider, live?.profileId ?? row?.profileId ?? DEFAULT_PROFILE_ID, ...scope)
    if (change.kind === 'reasoningEffort' && change.effort !== undefined) {
      return { named: { kind: 'reasoningEffort', effort: change.effort }, list, provider }
    }
    const said = (effort: string | null | undefined): string | null => {
      if (effort !== undefined) return effort
      throw new Error("Couldn't read the default. Choose an effort by name.")
    }
    const effortOf = (model: string): string | null =>
      said(this.host.modelCatalogues().theEffortOfAModelNamedAlone(list, provider, model, ...scope))
    const next = live?.nextConnectionPick()
    const runs =
      next === undefined
        ? this.host.thePairItRunsOn(sessionId)
        : next.model === null
          ? null
          : { model: next.model, effort: next.effort }
    if (change.kind === 'reasoningEffort') {
      return {
        named: { kind: 'reasoningEffort', effort: runs === null ? null : effortOf(runs.model) },
        list,
        provider,
      }
    }
    const model =
      change.model ??
      this.host
        .modelCatalogues()
        .theProvidersDefaultIn(list, provider, runs?.effort ?? undefined, ...scope)?.model
    if (model === undefined) {
      throw new Error("Couldn't read the default. Choose a model by name.")
    }
    const itsRow = theListedRow(list.rows, model)
    const effort = runs?.effort ?? null
    // ⚑ A model of no row keeps the effort it runs at, as a model of no row offers the whole ladder
    // (`model-rails.ts`) — else it is named one. ⚠️ So does a model a person added while the list
    // could not be read: its row offers efforts nobody knows, not none — the sheet's reading
    // ({@link setAgentModelAndEffort}).
    const follows =
      itsRow === undefined || (list.notAsked !== null && itsRow.addedBy === 'a-person')
        ? (effort ?? effortOf(model))
        : effort !== null && theEffortsOf(itsRow).includes(effort)
          ? effort
          : said(theEffortWhenNoneIsNamed(itsRow, list.rows))
    return {
      named: {
        kind: 'model',
        model,
        ...(follows === effort ? {} : { effort: follows }),
        ...(requestedConnection === undefined ? {} : { connectionId: requestedConnection }),
      },
      list,
      provider,
    }
  }

  /**
   * 🔴 **D-042 · R2 — what a person picked for one conversation becomes its agent's DEFAULT, and
   * their last pick on that provider.** ⚑ The default only for the agent's own provider — a default
   * is always for it (`R31b`, D-042 F9) — and only for an identity there is a row for; announced on
   * `agents`, which every surface drawing a default or a list re-reads.
   *
   * ⛔ **Only a pair the list holds** — the sheet's rule ({@link setAgentModelAndEffort}): a model a
   * person typed that the list does not hold, or an effort its row does not offer, is that
   * conversation's alone. ⚠️ Promoted, it would be every later start's that names nothing — the
   * agent's, and every agent's on that provider through the last pick — each one refused by the
   * provider. ⚑ A model added to the list by hand is in it — ⛔ once the provider's list was read:
   * while it cannot be, the sheet saves nothing (`models-unavailable`), and every pair is the
   * conversation's alone.
   *
   * ⚑ **D-048 — answers what it became**, and why not the agent's default when it did not: the
   * default is said from the write itself, so an agent with no row of its own is never told it.
   */
  private async aPersonPickedItFor(
    conversation: string,
    provider: Provider,
    profileSlug: string | null,
    pair: ModelAndEffort | null,
    list: TheListAsked,
  ): Promise<WhatAPickBecame> {
    const alone = (
      because: Extract<WhatAPickBecame, { itsAgentsDefault: false }>['because'],
    ): WhatAPickBecame => ({ itsAgentsDefault: false, theLastPick: false, because })
    if (pair === null) return alone('no-model-is-named')
    if (list.notAsked !== null) return alone('the-list-could-not-be-read')
    const row = theListedRow(list.rows, pair.model)
    if (row === undefined || judgeAgainstTheList(list.rows, pair) !== null) {
      return alone('the-list-does-not-hold-it')
    }
    // ⚑ Kept as the list spells the model, however it was typed.
    const listed = { ...pair, model: theListsSpelling(row, pair.model) }
    const { writes } = this.host.modelCatalogues()
    const saved =
      profileSlug === null
        ? null
        : await writes.saveModelChoice(
            profileSlug,
            { provider, ...listed, ...this.inPlaceOfARemovedDefault(conversation, profileSlug) },
            this.host.now(),
          )
    if (saved?.kind !== 'saved') await writes.recordLastPick(provider, listed, this.host.now())
    this.host.theWorldMoved('agents')
    if (saved?.kind === 'saved') return { itsAgentsDefault: true, theLastPick: true }
    return {
      itsAgentsDefault: false,
      theLastPick: true,
      because:
        saved?.kind === 'not-its-provider'
          ? 'its-agent-runs-on-another-provider'
          : 'it-names-no-agent',
    }
  }

  /**
   * A default on a removed connection can start nothing, so a pick takes its conversation's
   * connection with it; a live default keeps its own.
   */
  private inPlaceOfARemovedDefault(
    conversation: string,
    profileSlug: string,
  ): { readonly connectionId?: string } {
    const held = this.deps.store.modelChoiceOf(profileSlug)
    if (held?.connectionId === undefined) return {}
    if (this.deps.door.removed(held.provider, held.connectionId) === undefined) return {}
    const connectionId = this.deps.store.connectionOf(conversation)
    return connectionId === null ? {} : { connectionId }
  }

  /**
   * ⚑ **D-042 · R5 — what a conversation's provider last reported running, for a window's read** —
   * `{}` until it has said.
   */
  whatWasReported(sessionId: string): { reported?: ReportedModel } {
    const runs = this.deps.store.whatItRunsOn(sessionId)
    return runs?.reportedModel == null
      ? {}
      : {
          reported: {
            model: runs.reportedModel,
            ...(runs.reportedEffort === null ? {} : { effort: runs.reportedEffort }),
          },
        }
  }

  /**
   * ⚑ **D-017b · a person changing how a conversation nothing runs will start** — the row a setting
   * is written to, or `null` when the live door decides (a slot: the setting goes to the running
   * provider, or is refused as it always was).
   *
   * ⚑ **The send's own premise**: a row whose next start is its own — {@link whyNoSettingForItsNextStart},
   * the predicate the recorded view's `settingsFixed` reads, so a control that view offers is one
   * this takes. ⛔ **A person's window only** ({@link aPersonIsAsking}): an agent changes nothing
   * about how another conversation runs. ⚠️ Refused in words otherwise, so a control pressed on a
   * stale view says why nothing moved.
   */
  private aSettingForItsNextStart(sessionId: string, by: Caller): RecordedSession | null {
    const slot = this.host.slots().get(sessionId)
    if (slot !== undefined && !onItsWayOut(slot)) return null
    const row = this.deps.store.recordedOne(sessionId)
    if (row === null) throw new Error('there is no record of this conversation here')
    if (!aPersonIsAsking(by)) {
      throw new Error('only a person changes how another conversation will start')
    }
    const refused = whyNoSettingForItsNextStart(
      row,
      this.host.replacedBy(),
      this.host.canFirstStartAsANormalConversation(row),
    )
    if (refused !== null) throw new Error(refused)
    return row
  }

  /**
   * Re-read the session's provider home. The snapshot taken at creation is only true
   * for that instant — a provider writes state as it runs, and the user may add a
   * config file mid-session — so the UI needs a way to ask again rather than keep
   * showing something that has stopped being true.
   */
  refreshConfig(sessionId: string, by: Caller): ProviderConfigInfo {
    const session = this.host.require(sessionId, by)
    // A conversation on a server answers with what that machine last read, never this Mac's disk.
    return (
      session.configNow?.() ?? this.deps.readProviderConfig(session.provider, session.providerHome)
    )
  }
}
