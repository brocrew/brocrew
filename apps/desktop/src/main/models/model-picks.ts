import { theDefaultByName } from '@brobot2/runtime'
import { additionalConnectionId, type Provider } from '@brobot2/shared'
import { DEFAULT_PROFILE_ID } from '../../shared/runtime-ipc'
import type {
  ModelAndEffort,
  SelectedModel,
  SessionSettingsDisclosure,
  WhatAPickBecame,
} from '../../shared/model-choice-contracts'
import {
  judgeAgainstTheList,
  theEffortsOf,
  theEffortWhenNoneIsNamed,
  theListedRow,
  theListsSpelling,
} from '../../shared/model-choice'
import type { TheListAsked } from './model-rails'

/** What the picks read and write in the model catalogues. */
export interface PickCatalogues {
  pickedOn(provider: Provider, connectionId?: string): string
  theListFor(provider: Provider, profileId: string, connectionId?: string): Promise<TheListAsked>
  theProvidersDefaultIn(
    list: TheListAsked,
    provider: Provider,
    carried?: string,
    connectionId?: string,
  ): SelectedModel | null
  theEffortOfAModelNamedAlone(
    list: TheListAsked,
    provider: Provider,
    model: string,
    connectionId?: string,
  ): string | null | undefined
  readonly writes: {
    recordLastPick(connectionId: string, pair: ModelAndEffort, at: number): Promise<void>
  }
}

/** A person's change to a conversation's model or effort, as asked. */
export type PickAsked =
  | { kind: 'model'; model: string | undefined; effort?: string; connectionId?: string }
  | { kind: 'reasoningEffort'; effort: string | undefined }

/**
 * What that change names, as the conversation's row keeps it. An effort the person named is always
 * set, so a later press keeps its own pair; `aNewEffort` says it differs from the effort the
 * model picked alone would run at.
 */
export type PickNamed =
  | {
      kind: 'model'
      model: string
      effort?: string | null
      connectionId?: string
      aNewEffort?: true
    }
  | { kind: 'reasoningEffort'; effort: string | null }

/** A launch a window asked for, and what it started. */
export type ALaunch =
  | {
      readonly kind: 'conversation'
      readonly asked: { readonly model?: string; readonly passedOnBy?: string }
      readonly started: {
        readonly provider: Provider
        readonly profileId: string
        readonly connectionId?: string
        readonly settings: Pick<SessionSettingsDisclosure, 'model' | 'reasoningEffort'>
      }
    }
  | {
      readonly kind: 'agent'
      readonly asked: {
        readonly asAService?: true
        readonly connectionId?: string
        readonly model?: string
        readonly effort?: string
      }
      readonly started: { readonly provider: Provider | null }
    }

/** A pick a launch keeps as its connection's last pick. */
export interface LaunchPick {
  readonly provider: Provider
  readonly profileId: string
  readonly pair: ModelAndEffort
  readonly connectionId?: string
}

/**
 * A launch's pick is kept only when a person launched it and named the model: a new conversation,
 * or a new service with its connection. What the person's assistant starts is not their pick.
 */
export function whatALaunchKeeps(aPerson: boolean, launch: ALaunch): LaunchPick | null {
  if (!aPerson) return null
  if (launch.kind === 'conversation') {
    const { asked, started } = launch
    if (
      asked.passedOnBy !== undefined ||
      asked.model === undefined ||
      started.settings.model === null
    )
      return null
    return {
      provider: started.provider,
      profileId: started.profileId,
      pair: { model: started.settings.model, effort: started.settings.reasoningEffort },
      ...(started.connectionId === undefined ? {} : { connectionId: started.connectionId }),
    }
  }
  const { asked, started } = launch
  if (
    asked.asAService !== true ||
    started.provider === null ||
    asked.connectionId === undefined ||
    asked.model === undefined
  ) {
    return null
  }
  return {
    provider: started.provider,
    profileId: DEFAULT_PROFILE_ID,
    pair: { model: asked.model, effort: asked.effort ?? null },
    connectionId: asked.connectionId,
  }
}

/**
 * What a pick keeps when it is saved with no list asked: a model left blank is the provider's
 * default where that has a name, and a part only a list could name is left out.
 */
export function whatAPickKeepsWithNoList(
  asked: PickAsked,
  provider: Provider | undefined,
  recordedConnection: string | null,
): { model?: string; effort?: string; connectionId?: string } {
  if (asked.kind === 'reasoningEffort') {
    return asked.effort === undefined ? {} : { effort: asked.effort }
  }
  const connectionId = asked.connectionId ?? recordedConnection
  const model =
    asked.model ??
    (provider && additionalConnectionId(provider, connectionId) === undefined
      ? theDefaultByName(provider)?.model
      : undefined)
  return model === undefined
    ? {}
    : {
        model,
        ...(asked.effort === undefined ? {} : { effort: asked.effort }),
        ...(asked.connectionId === undefined ? {} : { connectionId: asked.connectionId }),
      }
}

/**
 * The pair a conversation's next message runs on while a pick waits for it: a pick on another
 * connection, else the queued model and effort. A queued provider default has no name, so the
 * running model stands in for it.
 */
export function withTheNextPick(
  settings: Omit<SessionSettingsDisclosure, 'nextPick'>,
): SessionSettingsDisclosure {
  const { pendingModel, pendingReasoningEffort, nextConnection } = settings
  if (pendingModel === null && pendingReasoningEffort === null && nextConnection === undefined) {
    return settings
  }
  const model = nextConnection?.model ?? pendingModel?.value ?? settings.model
  if (model == null) return settings
  const effort =
    nextConnection !== undefined
      ? nextConnection.effort
      : pendingReasoningEffort === null
        ? settings.reasoningEffort
        : (pendingReasoningEffort.value ?? null)
  return {
    ...settings,
    nextPick: {
      model,
      effort,
      ...(nextConnection === undefined ? {} : { connectionId: nextConnection.connectionId }),
    },
  }
}

/**
 * The one owner of how a model and an effort are picked: what a person's pick names, and when a
 * pick becomes its connection's last pick, which new conversations start on.
 */
export class ModelPicks {
  /** Each connection's newest pick at a launch, so an older one is not recorded after it. */
  private readonly newestLaunchPick = new Map<string, object>()

  constructor(
    private readonly catalogues: PickCatalogues,
    private readonly now: () => number,
    /** The provider whose lists a kept pick moved. */
    private readonly modelsMoved: (provider: Provider) => void,
    private readonly errorMessage: (error: unknown) => string,
  ) {}

  /**
   * The model and effort a change names. A model left blank is the provider's default; the effort
   * is the one the person named, else the one it runs at where the model offers it, else the
   * model's own default.
   */
  whatAPickNames(
    asked: PickAsked,
    list: TheListAsked,
    provider: Provider,
    scope: [] | [string],
    runs: ModelAndEffort | null,
    requestedConnection: string | undefined,
  ): PickNamed {
    if (asked.kind === 'reasoningEffort' && asked.effort !== undefined) {
      return { kind: 'reasoningEffort', effort: asked.effort }
    }
    const said = (effort: string | null | undefined): string | null => {
      if (effort !== undefined) return effort
      throw new Error("Couldn't read the default. Choose an effort by name.")
    }
    const effortOf = (model: string): string | null =>
      said(this.catalogues.theEffortOfAModelNamedAlone(list, provider, model, ...scope))
    if (asked.kind === 'reasoningEffort') {
      return { kind: 'reasoningEffort', effort: runs === null ? null : effortOf(runs.model) }
    }
    const model =
      asked.model ??
      this.catalogues.theProvidersDefaultIn(list, provider, runs?.effort ?? undefined, ...scope)
        ?.model
    if (model === undefined) {
      throw new Error("Couldn't read the default. Choose a model by name.")
    }
    const connection =
      requestedConnection === undefined ? {} : { connectionId: requestedConnection }
    const effort = runs?.effort ?? null
    const itsRow = theListedRow(list.rows, model)
    // The effort the model runs at when picked alone: `undefined` where only a name could say.
    const alone =
      itsRow === undefined || (list.notAsked !== null && itsRow.addedBy === 'a-person')
        ? (effort ?? this.catalogues.theEffortOfAModelNamedAlone(list, provider, model, ...scope))
        : effort !== null && theEffortsOf(itsRow).includes(effort)
          ? effort
          : theEffortWhenNoneIsNamed(itsRow, list.rows)
    if (asked.effort !== undefined) {
      return {
        kind: 'model',
        model,
        effort: asked.effort,
        ...connection,
        ...(asked.effort === alone ? {} : { aNewEffort: true }),
      }
    }
    const follows = said(alone)
    return {
      kind: 'model',
      model,
      ...(follows === effort ? {} : { effort: follows }),
      ...connection,
    }
  }

  /**
   * A person's pick in a conversation becomes its connection's last pick only when the list holds
   * the pair; otherwise it stays that conversation's alone, and the answer says why.
   */
  async aPersonPickedInAConversation(
    provider: Provider,
    connectionId: string | undefined,
    pair: ModelAndEffort | null,
    list: TheListAsked,
  ): Promise<WhatAPickBecame> {
    const alone = (
      because: Extract<WhatAPickBecame, { theLastPick: false }>['because'],
    ): WhatAPickBecame => ({ theLastPick: false, because })
    if (pair === null) return alone('no-model-is-named')
    if (list.notAsked !== null) return alone('the-list-could-not-be-read')
    const listed = this.asTheListSpellsIt(list, pair)
    if (listed === null) return alone('the-list-does-not-hold-it')
    await this.keep(this.catalogues.pickedOn(provider, connectionId), listed, provider)
    return { theLastPick: true }
  }

  /** Keeps a launch's pick under {@link whatALaunchKeeps}'s rule. Never rejects. */
  async afterALaunch(aPerson: boolean, launch: ALaunch): Promise<void> {
    const kept = whatALaunchKeeps(aPerson, launch)
    if (kept !== null) {
      await this.aPersonLaunchedOn(kept.provider, kept.profileId, kept.pair, kept.connectionId)
    }
  }

  /**
   * A launch's pair becomes the last pick only when the list holds it, so a typed model the list
   * lacks stays that conversation's alone. Never rejects.
   */
  async aPersonLaunchedOn(
    provider: Provider,
    profileId: string,
    pair: ModelAndEffort,
    connectionId?: string,
  ): Promise<void> {
    const on = this.catalogues.pickedOn(provider, connectionId)
    const thisPick = {}
    this.newestLaunchPick.set(on, thisPick)
    try {
      const list = await this.catalogues.theListFor(provider, profileId, connectionId)
      // A pick made while the list was read is the later one, and stands.
      if (this.newestLaunchPick.get(on) !== thisPick || list.notAsked !== null) return
      const listed = this.asTheListSpellsIt(list, pair)
      if (listed !== null) await this.keep(on, listed, provider)
    } catch (error) {
      console.warn(`the last pick on ${provider} was not recorded: ${this.errorMessage(error)}`)
    }
  }

  /** The pair in the list's own spelling, or `null` where the list does not hold it. */
  private asTheListSpellsIt(list: TheListAsked, pair: ModelAndEffort): ModelAndEffort | null {
    const row = theListedRow(list.rows, pair.model)
    if (row === undefined || judgeAgainstTheList(list.rows, pair) !== null) return null
    return { ...pair, model: theListsSpelling(row, pair.model) }
  }

  private async keep(on: string, pair: ModelAndEffort, provider: Provider): Promise<void> {
    await this.catalogues.writes.recordLastPick(on, pair, this.now())
    this.modelsMoved(provider)
  }
}
