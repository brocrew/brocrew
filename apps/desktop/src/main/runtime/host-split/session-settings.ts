import { type Caller, aPersonIsAsking } from '../conversation-caller'
import { type ApprovalModeDisclosure, type ProviderConfigInfo } from '../../../shared/runtime-ipc'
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
import { resolveReasoningEffort } from '@brobot2/runtime'
import type { TheListAsked } from '../../models/model-rails'
import { DEFAULT_PROFILE_ID } from '../../profiles'
import {
  STAYS_ON_ITS_MACHINE,
  staysOnItsMachine,
  theConnectionAConversationIsOn,
} from '../host-connections'
import { type Provider } from '@brobot2/shared'
import type { RecordedSession, SessionStore } from '../../db/session-store'
import type { SessionSettingRows } from '../../database/index'
import type { PickOnItsWay } from '../../../shared/agent-state-contracts'
import type { PressStamp } from '../../../shared/mailbox'
import { errorMessage } from '@brobot2/runtime/wire-values'
import { tellTheHandle } from './tell-the-handle'
import { whyNoSettingForItsNextStart } from './reopens'
import type { HostedSession } from './hosted-session'
import { onItsWayOut, type SessionSlot } from './session-slot'
import type { ModelCatalogues } from '../../models/catalogues'
import {
  whatAPickKeepsWithNoList,
  withTheNextPick,
  type PickAsked,
  type PickNamed,
} from '../../models/model-picks'
import type { RuntimeHostDeps } from '../host-dependencies'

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
  /** A model or effort a person chose is no longer one that withdrawn work takes back. */
  aPersonChose(conversation: string): void
  /** Where a press stands among a person's messages to that conversation. */
  stampAPress(conversation: string): PressStamp
  /** What a refused pick held: a person's words sent after it end unsent, and it is said. */
  aPickWasRefused(
    session: HostedSession,
    pick: { readonly of: PickOnItsWay; readonly pressed: PressStamp },
    why: string,
  ): void
  /** What a pick on its way held may go. */
  letWhatAPickHeldGo(session: HostedSession): void
  thePairItRunsOn(conversation: string): ModelAndEffort | null
  noteUserCommand(
    sessionId: string,
    command: 'changed_model' | 'changed_effort' | 'entered_plan_mode',
    by: Caller,
    target?: string,
  ): void
}

type SessionSettingsDeps = {
  readonly store: Pick<SessionStore, 'connectionOf' | 'findLive' | 'recordedOne' | 'whatItRunsOn'>
} & Pick<RuntimeHostDeps, 'door' | 'readProviderConfig'>

type SettingChange = PickAsked | { kind: 'planMode'; on: boolean }

/** What a model press set alongside its model, for its breadcrumb. */
interface SetAlongside {
  effort?: string
}

interface Wait {
  readonly over: Promise<void>
  readonly end: () => void
}
function aWait(): Wait {
  let end = (): void => {}
  const over = new Promise<void>((resolve) => (end = resolve))
  return { over, end }
}

/** A model or effort a person picked that is not on its conversation's row yet: no turn starts. */
interface PendingPick {
  readonly sessionId: string
  readonly of: PickOnItsWay
  readonly pressed: PressStamp
  /** Open until the pick is answered, refused or replaced: an answer may never come. */
  wait: Wait
  /** What they picked; a part only a provider's list could name is left out. */
  readonly picked: {
    readonly model?: string
    readonly effort?: string
    readonly connectionId?: string
  }
  /** Set once its press has been answered. */
  answered?: true
  /** Set once the quit has saved it: its change then touches nothing more and answers this. */
  keptByTheQuit?: SessionSettingChanged
}

/** Why a pick was not made: work given after it replaced it, and that work reached nobody. */
const NOT_MADE = 'Work given meanwhile named another, and was not delivered. Pick again.'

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

  async setApprovalMode(
    sessionId: string,
    mode: 'ask' | 'auto',
    by: Caller,
  ): Promise<ApprovalModeDisclosure> {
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

  private readonly newestSettingPress = new Map<string, PendingPick>()

  private quitHasBegun = false

  /** The picks stay on their way, so nothing they hold goes out while the app closes. */
  keepThePendingPicks(): void {
    this.quitHasBegun = true
    for (const pick of this.newestSettingPress.values()) this.keepAsPicked(pick)
  }

  /** The picks still being applied there, by what was pressed; each kept under the id it was made on. */
  private picksOnTheirWay(sessionId: string): [string, PendingPick][] {
    const itself = this.host.theOneInItsPlace(sessionId)
    return [...this.newestSettingPress].filter(
      ([, pick]) => this.host.theOneInItsPlace(pick.sessionId) === itself,
    )
  }

  /** What the next turn waits for: a model pick still being applied, else an effort's, else none. */
  thePickOnItsWay(sessionId: string): PickOnItsWay | null {
    const kinds = this.picksOnTheirWay(sessionId).map(([, pick]) => pick.of)
    return kinds.includes('model') ? 'model' : (kinds[0] ?? null)
  }

  /** For a turn with no words to hold: waits until no pick is on its way. */
  async noPickIsOnItsWay(sessionId: string): Promise<void> {
    for (;;) {
      const picks = this.picksOnTheirWay(sessionId)
      if (picks.length === 0) return
      // A quit leaves its picks on their way, so what waits for them never goes in this run.
      if (this.quitHasBegun) throw new Error('BroCrew is closing.')
      await Promise.all(picks.map(([, pick]) => pick.wait.over))
    }
  }

  /**
   * A give named a model or an effort after these picks: they write nothing, and hold nothing.
   * Answers how to put them back where that give then reached nobody.
   */
  aGiveNamed(
    sessionId: string,
    named: { readonly model: boolean; readonly effort: boolean },
  ): () => void {
    const replaced = this.picksOnTheirWay(sessionId).filter(
      ([, pick]) => named.model || (named.effort && pick.of === 'effort'),
    )
    for (const [pressed, pick] of replaced) {
      this.newestSettingPress.delete(pressed)
      pick.wait.end()
    }
    if (replaced.length > 0) this.letGo(sessionId)
    return () => {
      for (const [pressed, pick] of replaced) {
        if (this.newestSettingPress.has(pressed)) continue
        if (pick.answered !== true) {
          pick.wait = aWait()
          this.newestSettingPress.set(pressed, pick)
        } else {
          const session = this.host.slots().get(this.host.theOneInItsPlace(sessionId))?.session
          if (session != null) this.host.aPickWasRefused(session, pick, NOT_MADE)
        }
      }
    }
  }

  private letGo(sessionId: string): void {
    if (this.thePickOnItsWay(sessionId) !== null) return
    const session = this.host.slots().get(this.host.theOneInItsPlace(sessionId))?.session ?? null
    this.host.stateMayHaveMoved(sessionId)
    if (session !== null) this.host.letWhatAPickHeldGo(session)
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

  /**
   * A person's press, and its breadcrumbs once it is accepted: the change asked for, then an effort
   * set with a model where it differs from the one it ran at.
   */
  async setSessionSetting(
    sessionId: string,
    change: SettingChange,
    by: Caller,
  ): Promise<SessionSettingChanged> {
    const alongside: SetAlongside = {}
    const changed = await this.aPress(sessionId, change, by, alongside)
    // An absent value records a reset to the provider's default.
    if (change.kind === 'planMode') this.host.noteUserCommand(sessionId, 'entered_plan_mode', by)
    else if (change.kind === 'model') {
      this.host.noteUserCommand(sessionId, 'changed_model', by, change.model)
    } else this.host.noteUserCommand(sessionId, 'changed_effort', by, change.effort)
    if (alongside.effort !== undefined) {
      this.host.noteUserCommand(sessionId, 'changed_effort', by, alongside.effort)
    }
    return changed
  }

  private async aPress(
    sessionId: string,
    change: SettingChange,
    by: Caller,
    alongside: SetAlongside,
  ): Promise<SessionSettingChanged> {
    if (change.kind === 'planMode') {
      return this.onceStarted(sessionId, (now) => this.applyTheSetting(now, change, by))
    }
    sessionId = this.host.theOneInItsPlace(sessionId)
    const pressed = `${change.kind}:${sessionId}`
    // An effort picked after a model is set after it, so the model's own effort never replaces it.
    const modelFirst =
      change.kind === 'reasoningEffort'
        ? this.newestSettingPress.get(`model:${sessionId}`)?.wait.over
        : undefined
    const pick: PendingPick = {
      sessionId,
      of: change.kind === 'model' ? 'model' : 'effort',
      pressed: this.host.stampAPress(sessionId),
      wait: aWait(),
      picked: this.whatWasPicked(sessionId, change),
    }
    this.newestSettingPress.get(pressed)?.wait.end()
    this.newestSettingPress.delete(pressed)
    this.newestSettingPress.set(pressed, pick)
    this.host.stateMayHaveMoved(sessionId)
    if (this.quitHasBegun) return this.keepAsPicked(pick)
    const stands = (): boolean => this.newestSettingPress.get(pressed) === pick
    try {
      // Gate before asking any provider list, then check again after the await.
      sessionId = await this.onceStarted(sessionId, (now) => {
        if (this.aSettingForItsNextStart(now, by) === null) this.host.require(now, by)
        return now
      })
      await modelFirst
      const applied = await this.applyTheSetting(sessionId, change, by, {
        pressed,
        pick,
        alongside,
      })
      if (stands()) this.host.aPersonChose(sessionId)
      return applied
    } catch (error) {
      if (pick.keptByTheQuit !== undefined) return pick.keptByTheQuit
      if (stands()) {
        // Words sent after it were meant for what it picked; a start under way holds them till then.
        await this.onceStarted(sessionId, (now) => {
          const session = this.host.slots().get(now)?.session ?? null
          if (session !== null && stands()) {
            this.host.aPickWasRefused(session, pick, errorMessage(error))
          }
        })
      }
      throw error
    } finally {
      pick.answered = true
      if (stands() && pick.keptByTheQuit === undefined) {
        this.newestSettingPress.delete(pressed)
        this.letGo(sessionId)
      }
      pick.wait.end()
    }
  }

  /** Runs `then` on the conversation there now, in the same step as finding no start under way. */
  private async onceStarted<T>(
    sessionId: string,
    then: (sessionId: string) => T | Promise<T>,
  ): Promise<T> {
    let waitedFor: SessionSlot | undefined
    for (;;) {
      const now = this.host.theOneInItsPlace(sessionId)
      const slot = this.host.slots().get(now)
      if (slot?.session !== null || slot === waitedFor || onItsWayOut(slot)) return then(now)
      waitedFor = slot
      await Promise.allSettled([slot.arrived])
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

  /** What a pick keeps when a quit saves it, with no list asked. */
  private whatWasPicked(sessionId: string, change: PickAsked): PendingPick['picked'] {
    const provider =
      this.host.slots().get(sessionId)?.session?.provider ??
      this.deps.store.recordedOne(sessionId)?.provider
    return whatAPickKeepsWithNoList(change, provider, this.deps.store.connectionOf(sessionId))
  }

  /** What a person's change names, as the row keeps it: the model with its connection, and the effort. */
  private theChoiceNamed(named: PickNamed, requestedConnection: string | undefined) {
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
    press?: { readonly pressed: string; readonly pick: PendingPick; alongside: SetAlongside },
  ): Promise<SessionSettingChanged> {
    if (change.kind === 'planMode') {
      return this.applyWhatItNames(sessionId, { named: change, list: null }, by)
    }
    const named = await this.theSettingNamed(sessionId, change)
    // A message can have begun a start while the list was read.
    return this.onceStarted(sessionId, (now) => this.applyWhatItNames(now, named, by, press))
  }

  private async applyWhatItNames(
    sessionId: string,
    {
      named,
      list,
      provider,
    }: {
      readonly named: PickNamed | Extract<SettingChange, { kind: 'planMode' }>
      readonly list: TheListAsked | null
      readonly provider?: Provider
    },
    by: Caller,
    press?: { readonly pressed: string; readonly pick: PendingPick; alongside: SetAlongside },
  ): Promise<SessionSettingChanged> {
    if (press?.pick.keptByTheQuit !== undefined) return press.pick.keptByTheQuit
    const overtaken =
      press !== undefined && this.newestSettingPress.get(press.pressed) !== press.pick
    const currentProvider =
      this.host.slots().get(sessionId)?.session?.provider ??
      this.deps.store.recordedOne(sessionId)?.provider
    if (!overtaken && provider !== undefined && currentProvider !== provider) {
      throw new Error('Provider changed. Pick again.')
    }
    const requestedConnection = named.kind === 'model' ? named.connectionId : undefined
    const recorded = this.aSettingForItsNextStart(sessionId, by)
    if (recorded !== null) {
      if (named.kind === 'planMode') {
        throw new Error('planning is chosen once this conversation has taken its next message')
      }
      if (!overtaken) {
        await this.host
          .settingRows()
          .keepAPersonsChoice(sessionId, this.theChoiceNamed(named, requestedConnection))
        this.setAlongside(named, press)
        // A start that read the row before that write runs what it read until it is told.
        const slot = this.host.slots().get(sessionId)
        if (slot !== undefined && slot.session !== null && !onItsWayOut(slot)) {
          tellTheHandle(slot.session.handle, sessionId, {
            ...(named.kind === 'model' ? { model: named.model } : {}),
            ...(named.effort === undefined ? {} : { effort: { value: named.effort ?? undefined } }),
          })
        }
      }
      const row = this.deps.store.findLive(sessionId)
      const connectionId = this.deps.store.connectionOf(sessionId)
      const pair = row?.model == null ? null : { model: row.model, effort: row.reasoningEffort }
      const settings = this.theRowsSettings(sessionId)
      return {
        settings: withTheNextPick(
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
        ),
        thePick:
          list === null || overtaken
            ? null
            : await this.aPersonPickedItFor(sessionId, recorded.provider, pair, list),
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
      this.setAlongside(named, press)
      const row = this.deps.store.whatItRunsOn(sessionId)
      return this.theLiveSettingsChanged(
        sessionId,
        session,
        row?.model == null ? null : { model: row.model, effort: row.reasoningEffort },
        list,
      )
    }
    switch (named.kind) {
      case 'model':
        await session.handle.setModel(named.model)
        // A later press, made while the model was set, sets its own effort.
        if (
          named.effort !== undefined &&
          press?.pick.keptByTheQuit === undefined &&
          (press === undefined || this.newestSettingPress.get(press.pressed) === press.pick)
        ) {
          await session.handle.setReasoningEffort(named.effort ?? undefined)
          this.setAlongside(named, press)
        }
        if (press?.pick.keptByTheQuit !== undefined) return press.pick.keptByTheQuit
        if (this.aGiveReplaced(press)) {
          return { settings: settingsDisclosure(session), thePick: null }
        }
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
        if (this.aGiveReplaced(press)) {
          return { settings: settingsDisclosure(session), thePick: null }
        }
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
        if (!named.on) {
          throw new Error('To end planning, send a message.')
        }
        await session.handle.setPlanMode(true)
        await this.host.recordCommand(
          session,
          () => this.host.settingRows().startPlanMode(sessionId, this.host.now()),
          'provider_session',
        )
        session.planAsRecorded = true
        this.host.stateMayHaveMoved(sessionId)
        break
    }
    const { model, reasoningEffort } = session.handle.settings
    return this.theLiveSettingsChanged(
      sessionId,
      session,
      model.requested === undefined
        ? null
        : { model: model.requested, effort: reasoningEffort.requested ?? null },
      list,
    )
  }

  /**
   * A live conversation's change, once kept: what the picked pair became against the list the
   * person picked from (none without a list), then its state published, then its settings.
   */
  private async theLiveSettingsChanged(
    sessionId: string,
    session: HostedSession,
    pair: ModelAndEffort | null,
    list: TheListAsked | null,
  ): Promise<SessionSettingChanged> {
    const thePick =
      list === null ? null : await this.aPersonPickedItFor(sessionId, session.provider, pair, list)
    this.host.publishStateIfChanged(session)
    delete session.refusedUnsent
    return { settings: settingsDisclosure(session), thePick }
  }

  /** Whether a give took this press's place while the provider was told: the give wrote its own. */
  private aGiveReplaced(press: { readonly pressed: string } | undefined): boolean {
    return press !== undefined && !this.newestSettingPress.has(press.pressed)
  }

  /** An effort the person named with a model, once set, where it is not the one it ran at. */
  private setAlongside(named: PickNamed, press: { alongside: SetAlongside } | undefined): void {
    if (named.kind === 'model' && named.aNewEffort === true && named.effort != null && press) {
      press.alongside.effort = named.effort
    }
  }

  private async theSettingNamed(
    sessionId: string,
    change: PickAsked,
  ): Promise<{
    readonly named: PickNamed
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
      const current = theConnectionAConversationIsOn(
        this.deps.door,
        provider,
        recorded,
        live?.connection,
      )
      if (!staysOnItsMachine(current, requested)) throw new Error(STAYS_ON_ITS_MACHINE)
    }
    const requestedConnection = requested?.id
    const connectionId = requestedConnection ?? recorded
    const scope: [] | [string] = connectionId == null ? [] : [connectionId]
    const list = await this.host
      .modelCatalogues()
      .theListFor(provider, live?.profileId ?? row?.profileId ?? DEFAULT_PROFILE_ID, ...scope)
    const next = live?.nextConnectionPick()
    const runs =
      next === undefined
        ? this.host.thePairItRunsOn(sessionId)
        : next.model === null
          ? null
          : { model: next.model, effort: next.effort }
    const named = this.host
      .modelCatalogues()
      .picks.whatAPickNames(change, list, provider, scope, runs, requestedConnection)
    return { named, list, provider }
  }

  private aPersonPickedItFor(
    conversation: string,
    provider: Provider,
    pair: ModelAndEffort | null,
    list: TheListAsked,
  ): Promise<WhatAPickBecame> {
    return this.host
      .modelCatalogues()
      .picks.aPersonPickedInAConversation(
        provider,
        this.deps.store.connectionOf(conversation) ?? undefined,
        pair,
        list,
      )
  }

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

  refreshConfig(sessionId: string, by: Caller): ProviderConfigInfo {
    const session = this.host.require(sessionId, by)
    // A conversation on a server answers with what that machine last read, never this Mac's disk.
    return (
      session.configNow?.() ?? this.deps.readProviderConfig(session.provider, session.providerHome)
    )
  }
}
