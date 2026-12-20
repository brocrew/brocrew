import { ProviderConnectionUnavailable, type Provider } from '@brobot2/shared'
import { newWorkId } from '../ids'
import { aConversationTitle } from '../../shared/conversation-title'
import type { SessionStore } from '../db/session-store'
import type { GivenFolder } from '../../shared/work-folders'
import type { ItsProvider } from '../../shared/agent-roster'
import type { ModelAndEffort, WhereItCameFrom } from '../../shared/model-choice-contracts'
import type { CreatedSession, CwdVerdict, QueueOutcome } from '../../shared/runtime-ipc'
import { theListedRow } from '../../shared/model-choice'
import { judgeAnAgentsChoice, refuseModel, type TheListAsked } from '../models/model-rails'
import type { ModelCatalogues } from '../models/catalogues'
import type { OfferedFile, ResourceRefusal } from '../resources/resources'
import type { BytesToKeep } from './kept-files'
import { THE_APP_ITSELF, sessionSpeakingAs, type Caller } from './conversation-caller'
import { RecordWriteFailed } from './record-write'
import { AGiveThatGaveNothing } from './session-unavailable'
import { inputsWithOverflow, keepSendOverflow, type SendOverflow } from './send-overflow'
import type { Giving } from './message-records'
import type { SendRecipientState } from '../../shared/tool-outcome'
import {
  admitGive,
  giveRequestSchema,
  missingStartChoices,
  refuse,
  theProviderAStartRunsOn,
  type AdmittedSpawn,
  type AMoveToAConnection,
  type AStallAGiveNames,
  type GiveAdmission,
  type GiveFacts,
  type GiveOutcome,
  type GivingConversation,
  type HeldPiece,
  type ServiceAtAGive,
  type SpawnRefusalDetail,
  type WhatItRunsOn,
} from './spawn-rails'

/** How many of the giver's recent conversations a give that names none lists. */
const RECENT_CONVERSATIONS_LISTED = 5

/** What a give needs from the host: its conversations, deliveries and starts. */
export interface GiveWorkHost {
  readonly store: () => SessionStore
  readonly resourcesRoot: () => string | undefined
  readonly modelCatalogues: () => ModelCatalogues
  readonly runningAs: (sessionId: string) => GivingConversation | null
  readonly heldBy: (conversation: string) => readonly HeldPiece[]
  readonly theTurnDrives: (conversation: string) => string | null
  readonly theServiceAtAGive: (profile: string) => ServiceAtAGive
  readonly theServiceStartAGiveMeets: (input: unknown) => Promise<void> | null
  readonly itsProvider: (profileSlug: string) => ItsProvider
  readonly checkCwd: (path: string, connectionId?: string) => CwdVerdict
  readonly addressOf: (conversation: string) => string
  readonly resolveConversationAddress: (address: string) => string
  readonly isAConversation: (conversation: string) => boolean
  readonly profileOf: (conversation: string) => string | null
  readonly connectionNamed: NonNullable<GiveFacts['connectionNamed']>
  readonly launchChoices: () => Promise<
    Pick<SpawnRefusalDetail, 'connections' | 'models' | 'modelListProblems'>
  >
  readonly connectionOf: (conversation: string) => string | null
  readonly theProviderOfConversation: (conversation: string) => Provider | null
  readonly thePairItRunsOn: (conversation: string) => ModelAndEffort | null
  readonly theMoveOf: NonNullable<GiveFacts['theMoveOf']>
  /** Records the connection and pair a started conversation moves to, as the picker's move does. */
  readonly theConnectionMovedTo: (
    conversation: string,
    connectionId: string,
    pair: ModelAndEffort,
  ) => () => void
  readonly switchedFor: (conversation: string, choice: ModelAndEffort) => WhatItRunsOn['how']
  readonly switchedBack: (
    conversation: string,
    wrote: ModelAndEffort,
    was: ModelAndEffort | null,
  ) => void
  readonly keptFor: (
    conversation: string,
    spelled: readonly string[],
  ) =>
    | { readonly ok: true; readonly files: readonly (OfferedFile & { readonly title: string })[] }
    | { readonly ok: false; readonly refusal: ResourceRefusal }
  /** Hands the brief to the conversation, or the one that took its place. */
  readonly theBriefTo: (
    conversation: string,
    giving: Giving,
    by: Caller,
    onRecorded: (to: string) => void,
    deliver: (to: string, onAStop?: (to: string) => Promise<QueueOutcome>) => Promise<QueueOutcome>,
  ) => Promise<QueueOutcome>
  readonly queueTheBrief: (
    to: string,
    brief: string,
    by: Caller,
    giving: Giving,
    onAStop?: (to: string) => Promise<QueueOutcome>,
  ) => Promise<QueueOutcome>
  /** Records a give to the service, creating its conversation on the first give. */
  readonly giveToService: (
    profileId: string,
    conversation: string | null,
    provider: Provider | null,
    connectionId: string | undefined,
    giving: Giving,
    pairAsked: ModelAndEffort | null,
  ) => string | Promise<string>
  readonly afterTheModelLink: (conversation: string) => Promise<void> | null
  readonly whenItsActivePieceStalled: (service: string) => number | null
  readonly queuedAhead: (piece: string, owner: string) => number | null
  readonly stallsIn: (
    conversation: string,
    giver: string,
    stalledWhenRecorded?: readonly AStallAGiveNames[],
  ) => readonly AStallAGiveNames[]
  readonly whatAGrantReaches: (conversation: string) => 'writes' | 'reads' | 'already'
  readonly whatItRunsOnNow: (
    conversation: string,
    judged: Provider,
    how: WhatItRunsOn['how'],
    from: WhereItCameFrom | null,
    named: WhatItRunsOn['named'],
  ) => WhatItRunsOn
  /** Starts the conversation a give admitted, under the piece it hangs from. */
  readonly startFromAGive: (
    start: AdmittedSpawn,
    startsOn: ModelAndEffort | null,
    giving: Giving,
    connectionId?: string,
  ) => Promise<CreatedSession>
  readonly firstBriefWasDelivered: (to: string, piece: string) => Promise<boolean>
  readonly cannotRunAfterGive: (
    error: unknown,
  ) => Extract<SendRecipientState, { kind: 'cannot-run' }>
}

/**
 * The new title a give to an existing conversation names, when it differs from the one it has: the
 * job has outgrown it. Whoever set the old title, it is replaced in the same write as the give.
 */
function retitled(named: unknown, current: string | undefined): { conversationTitle?: string } {
  const title = aConversationTitle(named)
  return title === null || title === current ? {} : { conversationTitle: title }
}

/** A give a caller made, judged and carried out: `give_work`'s behaviour. */
export class GiveWork {
  constructor(private readonly host: GiveWorkHost) {}

  async give(input: unknown, by: Caller): Promise<GiveOutcome> {
    const h = this.host
    const linking = this.afterTheModelLinkOfWhoItGoesTo(input)
    if (linking !== null) await linking
    const speaking = sessionSpeakingAs(by)
    // Read a named model or effort before admission when it can be used.
    const asking =
      by === THE_APP_ITSELF || speaking === null
        ? null
        : this.theListAGiveChoosesFrom(input, speaking)
    const choosing = asking === null ? null : await asking
    // A service starting is waited for before admission, so its row goes into a conversation
    // that has arrived. ⚑ Until it arrives (card 197): its start ends on its own progress window.
    // The same settling chain the bounded wait had, without its clock, so the admission still
    // runs in the turn it did relative to the service's handover.
    for (let waited = 0; waited < 3; waited += 1) {
      const starting = h.theServiceStartAGiveMeets(input)
      if (starting === null) break
      await new Promise<void>((resolve) => {
        void starting.then(
          () => resolve(),
          () => resolve(),
        )
      })
    }
    const giver = speaking === null ? null : h.runningAs(speaking)
    if (by === THE_APP_ITSELF || giver === null) {
      return { ok: false, refusal: refuse('no-piece-to-give-from') }
    }
    const admission = admitGive(
      input,
      by,
      this.facts(giver, choosing?.theNamedModels ?? null, choosing?.list.rows ?? []),
    )
    if (!admission.ok) {
      const { refusal } = admission
      if (refusal.rail !== 'name-the-connection-and-model') return admission
      return {
        ok: false,
        refusal: refuse(refusal.rail, { ...refusal.detail, ...(await h.launchChoices()) }),
      }
    }
    const { asked, under, goes } = admission
    const chosen = this.theChoiceOfAGive(asked, goes, choosing)
    if (chosen !== null && !chosen.ok) return { ok: false, refusal: chosen.refusal }
    // A model its connection's list does not hold is refused here, with the lists, and not left to
    // fail after the work is recorded. A list that could not be read judges nothing.
    const theRequest = giveRequestSchema.safeParse(input)
    const addressed = goes.to === 'a-new-conversation' ? null : goes.conversation
    // A move to another connection carries the pair it has, and the new list must hold it too.
    const carried =
      this.theMove(addressed, asked.connectionId) === 'allowed' && chosen?.ok === true
        ? chosen.chosen.model
        : undefined
    const namedModel = (theRequest.success ? theRequest.data.model : undefined) ?? carried
    if (
      choosing !== null &&
      namedModel !== undefined &&
      choosing.list.notAsked === null &&
      choosing.list.rows.length > 0 &&
      theListedRow(choosing.list.rows, namedModel) === undefined
    ) {
      return {
        ok: false,
        refusal: refuse('name-the-connection-and-model', {
          missing: ['model'],
          ...(goes.to === 'a-new-conversation' ? {} : { continuing: true as const }),
          ...(await h.launchChoices()),
        }),
      }
    }
    // The files it hands over are the last rail: kept before anything is written or sent, and kept
    // again with the give's rows.
    const kept = h.keptFor(admission.giver, [...(asked.resources ?? []), ...(asked.inputs ?? [])])
    if (!kept.ok) return { ok: false, refusal: kept.refusal }
    const brief = keepSendOverflow(h.resourcesRoot(), 'brief', asked.brief)
    if (!brief.ok) return brief
    const done = keepSendOverflow(h.resourcesRoot(), 'definition_of_done', asked.definition_of_done)
    if (!done.ok) return done
    const overflow = [brief.overflow, done.overflow].filter((one) => one !== null)
    const keptText = (one: SendOverflow | null, text: string): BytesToKeep[] =>
      one === null
        ? []
        : [{ name: one.file.name, sha256: one.file.sha256, bytes: Buffer.from(text, 'utf8') }]
    const inputBytes = [
      ...kept.files.map(({ name, sha256, bytes }) => ({ name, sha256, bytes })),
      ...keptText(brief.overflow, asked.brief),
      ...keptText(done.overflow, asked.definition_of_done),
    ]
    const hasOverflow = overflow.length === 0 ? {} : { overflow }
    const choice = chosen?.chosen ?? null
    const store = h.store()
    const continued = goes.to === 'a-new-conversation' ? null : goes.conversation
    let movedTo: string | null = null
    const connectionNotice = () =>
      movedTo === null
        ? {}
        : { connectionNotice: `The conversation moves to ${movedTo} from its next turn.` }
    const lastActiveAt =
      continued === null ? null : (store.recordedOne(continued)?.updatedAt ?? null)
    const number = store.numberUnder(under.piece)
    const giving: Giving = {
      piece: newWorkId(),
      parent: under.piece,
      number,
      label: `${under.label}.${String(number)}`,
      giver: admission.giver,
      title: asked.title,
      brief: brief.inline,
      definitionOfDone: done.inline,
      folder: asked.folder ?? null,
      givenFolder: this.theFolderItGave(asked.folder, goes),
      inputs: inputsWithOverflow(kept.files, overflow),
      inputBytes,
      ...(goes.to === 'a-new-conversation'
        ? { conversationTitle: goes.title }
        : goes.to === 'the-one-it-has'
          ? retitled(asked.conversation_title, store.conversationTitle(goes.conversation)?.title)
          : {}),
    }
    const inputs = giving.inputs.map(({ resource, name }) => ({ resource, name }))
    const gaveNothing = (error: unknown): never => {
      if (error instanceof RecordWriteFailed) throw error
      throw store.workById(giving.piece) === null
        ? new AGiveThatGaveNothing(giving.label, error)
        : error
    }
    let reached: string | null = null
    let undoTheMove: (() => void) | null = null
    const applied: { how: WhatItRunsOn['how'] } = { how: 'unchanged' }
    const named = { model: asked.model !== undefined, effort: asked.effort !== undefined }
    const chooseForDelivery = (to: string): ModelAndEffort | null | undefined => {
      reached = to
      if (goes.to !== 'the-one-it-has' || applied.how === 'switched') return undefined
      const requested = asked.connectionId
      const moving = requested !== undefined && this.theMove(to, requested) === 'allowed'
      const pair = choice ?? (moving ? h.thePairItRunsOn(to) : null)
      if (moving && pair !== null) {
        undoTheMove = h.theConnectionMovedTo(to, requested, pair)
        movedTo = requested
        applied.how = 'switched'
      } else if (choice !== null) {
        if (h.theProviderOfConversation(to) !== choosing?.provider) {
          applied.how = 'another-provider'
        } else if (this.needsStartChoice(to) && asked.connectionId !== undefined) {
          this.keepFirstChoice(to, choice, asked.connectionId)
          applied.how = 'switched'
        } else {
          const was = h.thePairItRunsOn(to)
          applied.how = h.switchedFor(to, choice)
          if (applied.how === 'switched') return was
        }
      }
      return undefined
    }
    const deliver = (
      to: string,
      onAStop?: (to: string) => Promise<QueueOutcome>,
    ): Promise<QueueOutcome> => {
      const switchedFrom = chooseForDelivery(to)
      const queued = h.queueTheBrief(to, giving.brief, by, giving, onAStop)
      const moveBack = undoTheMove
      const wrote = choice
      if (moveBack === null && (switchedFrom === undefined || wrote === null)) return queued
      return queued.catch((error: unknown) => {
        if (moveBack !== null) {
          moveBack()
          movedTo = null
        } else if (wrote !== null && switchedFrom !== undefined) {
          h.switchedBack(to, wrote, switchedFrom)
        }
        applied.how = 'unchanged'
        throw error
      })
    }
    if (goes.to === 'a-service') {
      let service: string
      try {
        const recorded = h.giveToService(
          goes.profileId,
          goes.conversation,
          goes.provider,
          asked.connectionId,
          giving,
          choice,
        )
        service = typeof recorded === 'string' ? recorded : await recorded
      } catch (error) {
        return gaveNothing(error)
      }
      const moveTo = asked.connectionId
      const pair = choice ?? h.thePairItRunsOn(service)
      if (
        moveTo !== undefined &&
        pair !== null &&
        this.theMove(goes.conversation, moveTo) === 'allowed'
      ) {
        h.theConnectionMovedTo(service, moveTo, pair)
        movedTo = moveTo
      }
      const queueStalledAt = h.whenItsActivePieceStalled(service)
      const judged = h.theProviderOfConversation(service) ?? giver.provider
      const behind = h.queuedAhead(giving.piece, service) ?? 0
      return {
        ok: true,
        piece: giving.piece,
        label: giving.label,
        owner: service,
        targetKind: goes.conversation === null ? 'new' : 'continued',
        ...(continued === null ? {} : { lastActiveAt }),
        recipientState: { kind: 'queued', behind },
        found: service,
        profile: asked.profile,
        delivery: 'held',
        runsOn: {
          ...h.whatItRunsOnNow(service, judged, 'unchanged', null, named),
          ...(choice === null
            ? {}
            : { model: choice.model, effort: choice.effort, effortReported: false }),
        },
        startedIn: null,
        givenFolder: giving.givenFolder,
        folderNotGranted: goes.notGranted,
        grantReach: null,
        inputs,
        ...hasOverflow,
        ...(continued === null ? {} : connectionNotice()),
        queuedBehind: behind,
        ...(queueStalledAt === null ? {} : { queueStalledAt }),
      }
    }
    if (goes.to === 'the-one-it-has') {
      let delivered: QueueOutcome | null = null
      let cannotRun: Extract<SendRecipientState, { kind: 'cannot-run' }> | undefined
      let stallsAtRecord: readonly AStallAGiveNames[] | undefined
      const onRecorded = (to: string): void => {
        // A new turn can wait on a person before the receipt is returned.
        stallsAtRecord = h.stallsIn(to, giving.giver)
        chooseForDelivery(to)
      }
      try {
        delivered = await h.theBriefTo(goes.conversation, giving, by, onRecorded, deliver)
      } catch (error) {
        if (store.workById(giving.piece) === null) return gaveNothing(error)
        cannotRun = h.cannotRunAfterGive(error)
      }
      const owner = store.workById(giving.piece)?.owner ?? reached ?? goes.conversation
      const judged = h.theProviderOfConversation(goes.conversation) ?? giver.provider
      const stalled = h
        .stallsIn(owner, giving.giver, stallsAtRecord)
        .filter((one) => one.label !== giving.label)
      const sent = delivered?.outcome === 'sent'
      return {
        ok: true,
        piece: giving.piece,
        label: giving.label,
        owner,
        targetKind: 'continued',
        lastActiveAt:
          cannotRun?.cause.code === 'could-not-start' && owner !== goes.conversation
            ? null
            : lastActiveAt,
        found: goes.conversation,
        profile: asked.profile,
        delivery: sent ? 'sent' : 'held',
        recipientState: cannotRun ?? this.briefState(store, owner, giving.piece, sent),
        runsOn: h.whatItRunsOnNow(owner, judged, applied.how, null, named),
        startedIn: null,
        givenFolder: giving.givenFolder,
        folderNotGranted: goes.notGranted,
        grantReach: goes.grant === null ? null : h.whatAGrantReaches(owner),
        inputs,
        ...hasOverflow,
        ...connectionNotice(),
        ...(stalled.length === 0 ? {} : { stalled }),
      }
    }
    const { start } = goes
    const connectionId = asked.connectionId
    // The model the give named goes through even when the provider's list could not be read.
    const startsOn: ModelAndEffort | null =
      choice ??
      (asked.model === undefined ? null : { model: asked.model, effort: asked.effort ?? null })
    const from: WhereItCameFrom = 'named'
    let sessionId: string
    let startedIn: string | null = null
    let cannotRun: Extract<SendRecipientState, { kind: 'cannot-run' }> | undefined
    try {
      ;({ sessionId, cwd: startedIn } = await h.startFromAGive(
        start,
        startsOn,
        giving,
        connectionId,
      ))
    } catch (error) {
      const recorded = store.workById(giving.piece)
      if (recorded === null) return gaveNothing(error)
      sessionId = recorded.owner
      cannotRun = h.cannotRunAfterGive(error)
    }
    const delivered =
      cannotRun === undefined && (await h.firstBriefWasDelivered(sessionId, giving.piece))
    return {
      ok: true,
      piece: giving.piece,
      label: giving.label,
      owner: sessionId,
      targetKind: 'new',
      found: sessionId,
      profile: asked.profile,
      delivery: delivered ? 'sent' : 'held',
      recipientState: cannotRun ?? this.briefState(store, sessionId, giving.piece, delivered),
      runsOn: h.whatItRunsOnNow(
        sessionId,
        start.provider,
        cannotRun === undefined ? 'started' : 'unchanged',
        from,
        named,
      ),
      startedIn,
      givenFolder: giving.givenFolder,
      folderNotGranted: null,
      grantReach: null,
      inputs,
      ...hasOverflow,
    }
  }

  private briefState(
    store: SessionStore,
    owner: string,
    piece: string,
    sent: boolean,
  ): SendRecipientState {
    if (sent) return { kind: 'started' }
    const behind = store.messagesWaitingIn(owner).findIndex((one) => one.piece === piece)
    return { kind: 'queued', behind: Math.max(0, behind) }
  }

  /** The model list a give that names a model or an effort is judged against, and its provider. */
  private theListAGiveChoosesFrom(
    input: unknown,
    speaking: string,
  ): Promise<{
    readonly provider: Provider
    readonly list: TheListAsked
    readonly theNamedModels: Provider | null
  } | null> | null {
    const h = this.host
    const giving = h.runningAs(speaking)
    const parsed = giveRequestSchema.safeParse(input)
    if (giving === null || !parsed.success) return null
    const asked = parsed.data
    const service = h.theServiceAtAGive(asked.profile)
    const fixed = service.is === 'service' ? service.provider : null
    const serviceConflict =
      asked.provider !== undefined && fixed !== null && asked.provider !== fixed
    // An addressed conversation keeps its provider; its model list is that provider's.
    const addressed =
      service.is === 'service' || asked.to === undefined || asked.to === 'new'
        ? null
        : this.conversationAt(asked.to)
    const existing = service.is === 'service' ? service.conversation : addressed?.conversation
    const moving = this.theMove(existing, asked.connectionId) === 'allowed'
    if (asked.model === undefined && asked.effort === undefined && !serviceConflict && !moving) {
      return null
    }
    const needsPair =
      (service.is === 'service' ? existing === null : asked.to === 'new') ||
      (existing != null && this.needsStartChoice(existing))
    if (needsPair && missingStartChoices(asked).length > 0) return null
    const known = h.store().agentIdentityOf(asked.profile) !== null
    const startsOn = (theNamedModels: Provider | null) =>
      fixed ??
      addressed?.provider ??
      theProviderAStartRunsOn(asked, known, giving, this.whatAStartsProviderReads, theNamedModels)
    const home =
      service.is === 'service' && service.conversation !== null
        ? (h.profileOf(service.conversation) ?? asked.profile)
        : addressed !== null
          ? addressed.profileId
          : asked.profile
    const readList = (provider: Provider, connectionId: string) =>
      h.modelCatalogues().theListFor(provider, home, connectionId)
    const listFor = (provider: Provider) => {
      if (existing == null) return null
      if (asked.connectionId !== undefined) {
        try {
          const named = h.connectionNamed(asked.connectionId, provider, provider).id
          if (this.needsStartChoice(existing) || h.theMoveOf(existing, named) === 'allowed') {
            return readList(provider, named)
          }
        } catch (error) {
          if (!(error instanceof ProviderConnectionUnavailable)) throw error
          return null
        }
      }
      const connectionId = h.connectionOf(existing)
      return connectionId === null ? null : readList(provider, connectionId)
    }
    const preferred = startsOn(null)
    return (async () => {
      if (existing == null && asked.connectionId !== undefined) {
        const requested = asked.connectionId
        const connectionFor = (named: Provider | null) => {
          try {
            return h.connectionNamed(requested, named, preferred)
          } catch (error) {
            if (!(error instanceof ProviderConnectionUnavailable)) throw error
            return null
          }
        }
        const connection =
          connectionFor(asked.provider ?? null) ?? (serviceConflict ? connectionFor(fixed) : null)
        if (connection === null) return null
        const { provider, id } = connection
        return { provider, list: await readList(provider, id), theNamedModels: null }
      }
      const first = preferred === null ? null : await listFor(preferred)
      if (
        asked.provider !== undefined ||
        asked.connectionId !== undefined ||
        asked.model === undefined ||
        (first !== null && theListedRow(first.rows, asked.model) !== undefined)
      ) {
        return preferred === null || first === null
          ? null
          : { provider: preferred, list: first, theNamedModels: null }
      }
      const theNamedModels = await h.modelCatalogues().theProviderWhoseListAloneHolds(asked.model)
      const provider = startsOn(theNamedModels) ?? preferred
      if (provider === null) return null
      const list = provider === preferred && first !== null ? first : await listFor(provider)
      return list === null ? null : { provider, list, theNamedModels }
    })()
  }

  private readonly whatAStartsProviderReads: Pick<GiveFacts, 'itsProvider'> = {
    itsProvider: (profileSlug) => this.host.itsProvider(profileSlug),
  }

  /** The conversation an address names, read for a give; `null` when none answers to it. */
  private conversationAt(
    address: string,
  ): { conversation: string; profileId: string; provider: Provider | null } | null {
    const h = this.host
    const conversation = h.resolveConversationAddress(address)
    if (!h.isAConversation(conversation)) return null
    const profileId = h.profileOf(conversation)
    if (profileId === null) return null
    return { conversation, profileId, provider: h.theProviderOfConversation(conversation) }
  }

  /** What a give to an existing conversation waits for while the startup model link may name it. */
  private afterTheModelLinkOfWhoItGoesTo(input: unknown): Promise<void> | null {
    const parsed = giveRequestSchema.safeParse(input)
    if (!parsed.success) return null
    const h = this.host
    const service = h.theServiceAtAGive(parsed.data.profile)
    const to = parsed.data.to
    const conversation =
      service.is === 'service'
        ? service.conversation
        : to === undefined || to === 'new'
          ? null
          : h.resolveConversationAddress(to)
    return conversation === null ? null : h.afterTheModelLink(conversation)
  }

  /** What naming `connectionId` does for a conversation that has started: the picker's move, or none. */
  private theMove(
    conversation: string | null | undefined,
    connectionId: string | undefined,
  ): AMoveToAConnection {
    if (conversation == null || connectionId === undefined || this.needsStartChoice(conversation)) {
      return 'none'
    }
    const h = this.host
    const provider = h.theProviderOfConversation(conversation)
    try {
      return h.theMoveOf(conversation, h.connectionNamed(connectionId, provider, provider).id)
    } catch (error) {
      if (!(error instanceof ProviderConnectionUnavailable)) throw error
      return 'none'
    }
  }

  private needsStartChoice(conversation: string): boolean {
    return this.host.store().findLive(conversation)?.model === null
  }

  private keepFirstChoice(
    conversation: string,
    choice: ModelAndEffort,
    connectionId: string,
  ): void {
    const store = this.host.store()
    store.atomically(() => {
      store.setModel(conversation, choice.model, connectionId)
      store.setReasoningEffort(conversation, choice.effort)
    })
  }

  private facts(
    giving: GivingConversation,
    theNamedModels: Provider | null,
    models: readonly { readonly id: string }[],
  ): GiveFacts {
    const h = this.host
    return {
      giver: () => giving,
      held: (giver) => h.heldBy(giver),
      drivenByTheTurn: () => h.theTurnDrives(giving.sessionId),
      agentExists: (profileSlug) => h.store().agentIdentityOf(profileSlug) !== null,
      conversationAt: (address) => this.conversationAt(address),
      needsStartChoice: (conversation) => this.needsStartChoice(conversation),
      connectionNamed: h.connectionNamed,
      theMoveOf: h.theMoveOf,
      recentWith: (profileSlug) => {
        const recent = h
          .store()
          .recentConversationsGivenFrom(giving.sessionId, profileSlug, RECENT_CONVERSATIONS_LISTED)
        return {
          rows: recent.rows.map((one) => ({
            address: h.addressOf(one.conversation),
            title: h.store().conversationTitle(one.conversation)?.title ?? one.title,
          })),
          more: recent.more,
        }
      },
      serviceAt: h.theServiceAtAGive,
      itsProvider: (profileSlug) => h.itsProvider(profileSlug),
      theNamedModelsProvider: () => theNamedModels,
      serviceModels: () => models.map(({ id }) => id),
      checkFolder: (path, connectionId) => h.checkCwd(path, connectionId),
    }
  }

  /** The model and effort a give chose, judged against the list of the conversation it reaches. */
  private theChoiceOfAGive(
    asked: Extract<GiveAdmission, { ok: true }>['asked'],
    goes: Extract<GiveAdmission, { ok: true }>['goes'],
    choosing: { readonly provider: Provider; readonly list: TheListAsked } | null,
  ): ReturnType<typeof judgeAnAgentsChoice> | null {
    if (choosing === null) return null
    const h = this.host
    const at:
      | { readonly made: { readonly provider: Provider; readonly profile: string } }
      | { readonly existing: string } =
      goes.to === 'a-new-conversation'
        ? { made: { provider: goes.start.provider, profile: goes.start.profileId } }
        : goes.to === 'a-service' && goes.conversation === null
          ? { made: { provider: goes.provider ?? choosing.provider, profile: goes.profileId } }
          : { existing: goes.conversation ?? '' }
    const provider =
      'made' in at
        ? at.made.provider
        : (h.theProviderOfConversation(at.existing) ?? choosing.provider)
    if (provider !== choosing.provider) {
      return {
        ok: false,
        refusal: refuseModel('the-provider-moved-meanwhile', { door: 'give', provider }),
      }
    }
    const otherwise = 'existing' in at ? h.thePairItRunsOn(at.existing) : null
    return judgeAnAgentsChoice(
      {
        ...(asked.model === undefined ? {} : { model: asked.model }),
        ...(asked.effort === undefined ? {} : { effort: asked.effort }),
      },
      provider,
      choosing.list,
      otherwise === null ? null : { model: otherwise.model, effort: otherwise.effort },
      'give',
    )
  }

  /** The folder a give named, as this app used it. */
  private theFolderItGave(
    asked: string | undefined,
    goes: Extract<GiveAdmission, { ok: true }>['goes'],
  ): GivenFolder | null {
    if (asked === undefined || asked.trim() === '') return null
    const given =
      goes.to !== 'a-new-conversation'
        ? goes.grant === null
          ? null
          : { folder: goes.grant, use: 'grant' as const }
        : goes.start.cwd === null
          ? null
          : { folder: goes.start.cwd, use: 'working-folder' as const }
    return given
  }
}
