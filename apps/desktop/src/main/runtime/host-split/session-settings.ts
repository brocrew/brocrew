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
import { resolveReasoningEffort } from '@brobot2/runtime'
import type { TheListAsked } from '../../models/model-rails'
import { DEFAULT_PROFILE_ID } from '../../profiles'
import { staysOnItsMachine } from '../host-connections'
import { type Provider } from '@brobot2/shared'
import type { RecordedSession, SessionStore } from '../../db/session-store'
import type { SessionSettingRows } from '../../database/index'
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
  thePairItRunsOn(conversation: string): ModelAndEffort | null
  theWorldMoved(what: RuntimeChangeMessage['what']): void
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
    sessionId = this.host.theOneInItsPlace(sessionId)
    const starting = this.host.slots().get(sessionId)
    if (starting?.session === null && !onItsWayOut(starting)) {
      await Promise.allSettled([starting.arrived])
      sessionId = this.host.theOneInItsPlace(sessionId)
    }
    // Gate before asking any provider list, then check again after the await.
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
      return await this.applyTheSetting(sessionId, change, by, { pressed, pick, alongside })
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
    const { named, list, provider } =
      change.kind === 'planMode'
        ? { named: change, list: null, provider: undefined }
        : await this.theSettingNamed(sessionId, change)
    sessionId = this.host.theOneInItsPlace(sessionId)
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
          (press === undefined || this.newestSettingPress.get(press.pressed) === press.pick)
        ) {
          await session.handle.setReasoningEffort(named.effort ?? undefined)
          this.setAlongside(named, press)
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
    return { settings: settingsDisclosure(session), thePick }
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
