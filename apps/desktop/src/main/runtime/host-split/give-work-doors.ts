import type { Caller } from '../conversation-caller'
import type {
  AMoveToAConnection,
  GiveOutcome,
  AStallAGiveNames,
  WhatItRunsOn,
} from '../spawn-rails'
import {
  type PreparedSendFiles,
  keepTasklessSendFiles,
  type PreparedSendText,
  keepTasklessSendText,
  keepSendOverflow,
  textWithOverflowResource,
} from '../send-overflow'
import { INLINE_TEXT_CHARS } from '../../../shared/text-budgets'
import { refuseResource } from '../../resources/resources'
import { type SendFacts, sendReceipt } from '../send-receipt'
import type { ContextReading } from '@brobot2/runtime'
import { errorMessage } from '@brobot2/runtime/wire-values'
import { hasCompactionAfter } from '../kept-prompt-start'
import { compactionClearsContext } from './reopens'
import type { SendRecipientState } from '../../../shared/tool-outcome'
import { cannotRunOf } from '../session-unavailable'
import { whyItWasNotDelivered } from './deliveries'
import { aWakeThatDidNotHappen } from '../agent-tools'
import type { ItsProvider } from '../../../shared/agent-roster'
import type { Provider } from '@brobot2/shared'
import { composeWhatEachPieceIsWaitingOn } from '../../../shared/task-wait-vocabulary'
import type { ModelAndEffort } from '../../../shared/model-choice-contracts'
import { sameModel } from '../../../shared/model-choice'
import type { GiveWorkDoorsHost } from './give-work-doors-host'
import {
  STAYS_ON_ITS_MACHINE,
  staysOnItsMachine,
  theConnectionAConversationIsOn,
} from '../host-connections'

export class GiveWorkDoors {
  constructor(private readonly host: GiveWorkDoorsHost) {}

  giveWork(input: unknown, by: Caller): Promise<GiveOutcome> {
    return this.host.giveWorkRunner().give(input, by)
  }

  private taskForSendAttachment(sender: string, piece?: string): string | undefined {
    const held = this.host.heldBy(sender)
    return (
      held.find((one) => one.piece === piece)?.piece ??
      this.host.thePieceItIsOn(sender)?.piece ??
      held.find((one) => one.received)?.piece
    )
  }

  async prepareFilesForSend(
    sender: string,
    paths: readonly string[],
    piece?: string,
  ): Promise<PreparedSendFiles> {
    if (paths.length === 0) return { ok: true, files: [] }
    const task = this.taskForSendAttachment(sender, piece)
    if (task === undefined) {
      const offered = this.host.filesForKeeping(sender, paths)
      return offered.ok ? keepTasklessSendFiles(offered.root, offered.files) : offered
    }
    const kept = this.host.keepFilesForSend(sender, paths)
    if (!kept.ok) return kept
    const made = await this.host.writeTheRecord(sender, 'work_resource', () =>
      this.host.recordMadeFiles(task, kept.files, sender, this.host.now()),
    )
    return { ok: true, files: made.map(({ resource, name }) => ({ resource, name })) }
  }

  async prepareTextForSend(
    sender: string,
    field: string,
    text: string,
    piece?: string,
  ): Promise<PreparedSendText> {
    if (text.length <= INLINE_TEXT_CHARS) return { ok: true, text }
    const on = this.taskForSendAttachment(sender, piece)
    const root = this.host.deps().resourcesRoot?.()
    if (on === undefined) {
      return root === undefined
        ? { ok: false, refusal: refuseResource('resource-store-unavailable') }
        : keepTasklessSendText(root, field, text)
    }
    const kept = keepSendOverflow(root, field, text)
    if (!kept.ok) return kept
    const overflow = kept.overflow
    if (overflow === null) return { ok: true, text }
    const actual = await this.host.writeTheRecord(sender, 'work_resource', () =>
      this.host.keptFiles().keepOverflow(on, overflow, sender, this.host.now()),
    )
    return {
      ok: true,
      text: textWithOverflowResource(kept.inline, actual.resource),
      preview: kept.inline,
      overflow: { ...overflow, file: { ...overflow.file, resource: actual.resource } },
    }
  }

  receiptForSend(facts: SendFacts): ReturnType<typeof sendReceipt> {
    const service = this.host.theServiceOf(facts.to) !== null
    if (!('profile' in facts)) {
      const delivery = { ...facts, heldBehindTurn: this.host.heldBehindATurn(facts.recorded.id) }
      return sendReceipt(delivery, this.host.deps().store, service)
    }
    let context: ContextReading | null = null
    if (facts.state.kind === 'cannot-run' && facts.state.cause.code === 'could-not-start') {
      context = this.host.slots().get(facts.to)?.session?.latestContext ?? null
    } else {
      try {
        context = this.contextOfConversation(facts.to)
      } catch (error) {
        console.warn(`give_work: could not read context for ${facts.to}: ${errorMessage(error)}`)
      }
    }
    return sendReceipt(
      { ...facts, context, readAt: this.host.now() },
      this.host.deps().store,
      service,
    )
  }

  contextOfConversation(
    sessionId: string,
    live = this.host.slots().get(sessionId)?.session ?? null,
  ): ContextReading | null {
    if (live !== null) return live.latestContext
    const store = this.host.deps().store
    const reading = store.newestOfType?.(sessionId, 'context_reading')
    if (reading?.event.type !== 'context_reading') return null
    return hasCompactionAfter(store, sessionId, reading.ordinal, compactionClearsContext)
      ? { kind: 'unknown' }
      : reading.event.reading
  }

  stateOfARecordedMessage(owner: string, id: string): SendRecipientState {
    const behind = this.host
      .deps()
      .store.messagesWaitingIn(owner)
      .findIndex((one) => one.messageId === id)
    return behind === -1 ? { kind: 'started' } : { kind: 'queued', behind }
  }

  sendFailedAfterRecording(error: unknown): Extract<SendRecipientState, { kind: 'cannot-run' }> {
    const cause = cannotRunOf(error, whyItWasNotDelivered(error))
    const problem = aWakeThatDidNotHappen(error)?.what
    const needsPerson =
      cause.code === 'could-not-start' &&
      (problem === 'sign-in' ||
        problem === 'no-sign-in-to-copy' ||
        problem === 'settings' ||
        problem === 'program' ||
        problem === 'folder' ||
        problem === 'gone-folder')
    return { kind: 'cannot-run', cause, ...(needsPerson ? { needsPerson: true } : {}) }
  }

  itsProvider(profileSlug: string): ItsProvider {
    return this.host.modelCatalogues().itsProvider(profileSlug)
  }

  async saveItsProvider(profileSlug: string, starting: Provider): Promise<void> {
    try {
      const its = this.itsProvider(profileSlug)
      if (its.from === 'saved' || its.from === 'its-conversations-differ') return
      await this.host.creationBook().keepItsFirstProvider(profileSlug, its.provider ?? starting)
    } catch (error) {
      console.warn(`runtime host could not keep ${profileSlug}'s provider: ${errorMessage(error)}`)
    }
  }

  theProviderOfConversation(conversation: string): Provider | null {
    return (
      this.host.slots().get(conversation)?.session?.provider ??
      this.host.slots().get(conversation)?.provider ??
      this.host.deps().store.recordedOne(conversation)?.provider ??
      null
    )
  }

  stallsIn(
    conversation: string,
    giver: string,
    stalledWhenRecorded: readonly AStallAGiveNames[] = [],
  ): readonly AStallAGiveNames[] {
    const fromIt = new Set<string | null>(this.host.theIdsItStandsFor(giver))
    const readWaits = this.host.oneWaitReadPerAnswer()
    const pieces = this.host.deps().store.openPiecesOf(conversation)
    return pieces.flatMap((piece) => {
      if (!fromIt.has(piece.giver) || piece.state !== 'stalled' || piece.stalledBecause === null) {
        return []
      }
      const waits = readWaits(conversation)
      const stalledBeforeStart = stalledWhenRecorded.some(
        (one) => one.label === piece.label && one.cause === piece.stalledBecause,
      )
      const [current] = composeWhatEachPieceIsWaitingOn([piece], () =>
        stalledBeforeStart && waits.aPerson ? { ...waits, aPerson: false } : waits,
      )
      return current?.state === 'stalled'
        ? [{ label: piece.label, cause: piece.stalledBecause }]
        : []
    })
  }

  thePairItRunsOn(conversation: string): ModelAndEffort | null {
    const running = this.host.slots().get(conversation)?.session ?? null
    if (running !== null) {
      const { model, reasoningEffort } = running.handle.settings
      return model.requested === undefined
        ? null
        : { model: model.requested, effort: reasoningEffort.requested ?? null }
    }
    const row = this.host.deps().store.findLive(conversation)
    return row?.model == null ? null : { model: row.model, effort: row.reasoningEffort }
  }

  /** What a give naming `connectionId` does for the conversation: what the person's picker would do. */
  theMoveOf(conversation: string, connectionId: string): AMoveToAConnection {
    const provider = this.theProviderOfConversation(conversation)
    const recorded = this.host.deps().store.connectionOf(conversation)
    if (provider === null || connectionId === recorded) return 'none'
    const door = this.host.deps().door
    const current = theConnectionAConversationIsOn(
      door,
      provider,
      recorded,
      this.host.slots().get(conversation)?.session?.connection,
    )
    return staysOnItsMachine(current, door.chosen(provider, connectionId))
      ? 'allowed'
      : { refused: STAYS_ON_ITS_MACHINE }
  }

  /**
   * The person's picker's move: the connection and pair are recorded, and the next turn runs on
   * them. It returns the way back, for a give whose brief then could not be queued.
   */
  theConnectionMovedTo(
    conversation: string,
    connectionId: string,
    pair: ModelAndEffort,
  ): () => void {
    const store = this.host.deps().store
    const running = this.host.slots().get(conversation)?.session ?? null
    const was = {
      connectionId: store.connectionOf(conversation),
      pair: this.thePairItRunsOn(conversation),
    }
    const write = (to: string | null, next: ModelAndEffort | null): void => {
      if (next === null) return
      store.setModel(conversation, next.model, to ?? undefined)
      store.setReasoningEffort(conversation, next.effort)
    }
    const record = (change: () => void): void => {
      if (running === null) change()
      else this.host.record(running, change, 'provider_session')
    }
    record(() => write(connectionId, pair))
    return () => {
      if (store.connectionOf(conversation) !== connectionId) return
      record(() => write(was.connectionId, was.pair))
    }
  }

  switchedFor(conversation: string, choice: ModelAndEffort): WhatItRunsOn['how'] {
    const now = this.thePairItRunsOn(conversation)
    if (now !== null && sameModel(now.model, choice.model) && now.effort === choice.effort) {
      return 'unchanged'
    }
    this.thePairSetOn(conversation, choice)
    return 'switched'
  }

  switchedBack(conversation: string, wrote: ModelAndEffort, was: ModelAndEffort | null): void {
    const now = this.thePairItRunsOn(conversation)
    if (now === null || now.model !== wrote.model || now.effort !== wrote.effort) return
    this.thePairSetOn(conversation, was)
  }

  thePairSetOn(conversation: string, pair: ModelAndEffort | null): void {
    const running = this.host.slots().get(conversation)?.session ?? null
    if (running === null) {
      this.host.deps().store.setModel(conversation, pair?.model ?? null)
      this.host.deps().store.setReasoningEffort(conversation, pair?.effort ?? null)
      return
    }
    if (pair === null) return
    void running.handle.setModel(pair.model).catch((error: unknown) => {
      console.warn(`give_work: ${conversation} did not take the model: ${errorMessage(error)}`)
    })
    void running.handle.setReasoningEffort(pair.effort ?? undefined).catch((error: unknown) => {
      console.warn(`give_work: ${conversation} did not take the effort: ${errorMessage(error)}`)
    })
    this.host.record(
      running,
      () => this.host.deps().store.setModel(conversation, pair.model),
      'provider_session',
    )
    this.host.record(
      running,
      () => this.host.deps().store.setReasoningEffort(conversation, pair.effort),
      'provider_session',
    )
  }
}
