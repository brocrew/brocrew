import type { Caller } from '../conversation-caller'
import type { GiveOutcome, AStallAGiveNames, WhatItRunsOn } from '../spawn-rails'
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

  /**
   * ⚑ An agent keeps the provider a give first starts it on: saved as the start is reserved, when
   * nothing was saved for it — its conversations' provider, or this start's when it has none. ⛔ Not
   * when its conversations ran on both: that is a person's to choose. ⛔ Never for a person's own
   * launch, which runs where they chose and records no choice of theirs for the agent.
   *
   * ⚠️ Best-effort: a save that fails leaves the start to go on, and says so. ⚠️ Not announced: the
   * start's registration announces the roster ({@link register}), and a start that fails leaves it to
   * the next read.
   */
  async saveItsProvider(profileSlug: string, starting: Provider): Promise<void> {
    try {
      const its = this.itsProvider(profileSlug)
      if (its.from === 'saved' || its.from === 'its-conversations-differ') return
      await this.host.creationBook().keepItsFirstProvider(profileSlug, its.provider ?? starting)
    } catch (error) {
      console.warn(`runtime host could not keep ${profileSlug}'s provider: ${errorMessage(error)}`)
    }
  }

  /**
   * ⚑ **D-042 · the provider a conversation runs on** — its running session's, reservation's,
   * else its row's; `null` when none is known.
   */
  theProviderOfConversation(conversation: string): Provider | null {
    return (
      this.host.slots().get(conversation)?.session?.provider ??
      this.host.slots().get(conversation)?.provider ??
      this.host.deps().store.recordedOne(conversation)?.provider ??
      null
    )
  }

  /**
   * ⚑ **The pieces that stalled in a conversation, each with its cause**, given by `giver`
   * or by a conversation it took the place of, so what is named is what it holds from them.
   * Composed with the waits, so a piece waiting on an answer, a person or a child it gave is not
   * stalled. ⚑ A stop changes nothing: a piece stalled before its holder stopped is named
   * all the same.
   */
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

  /**
   * ⚑ **D-042 · the pair a conversation runs on now** — what its next turn asks for when it runs,
   * else its row's — or `null` when nothing is selected for it yet.
   */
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

  /**
   * 🔴 **D-042 · R4 — a give's choice, applied to the conversation the brief is handed to** — as it
   * is handed over, so it holds from this piece on: the running handle asks for it from its next
   * turn, and the row records it for every later start. ⚑ **A pair it already runs is `unchanged`**,
   * asked first. The choice was judged against the list of the provider the brief was meant for.
   */
  switchedFor(conversation: string, choice: ModelAndEffort): WhatItRunsOn['how'] {
    const now = this.thePairItRunsOn(conversation)
    if (now !== null && sameModel(now.model, choice.model) && now.effort === choice.effort) {
      return 'unchanged'
    }
    this.thePairSetOn(conversation, choice)
    return 'switched'
  }

  /**
   * ⚑ **D-042 · R4 — a give's switch taken back**: its brief did not arrive. ⛔ **Only while the pair
   * is still the one the give wrote** — a person's change, or a later give's, made since is theirs.
   */
  switchedBack(conversation: string, wrote: ModelAndEffort, was: ModelAndEffort | null): void {
    const now = this.thePairItRunsOn(conversation)
    if (now === null || now.model !== wrote.model || now.effort !== wrote.effort) return
    this.thePairSetOn(conversation, was)
  }

  /**
   * ⚑ **D-042 · a pair set on a conversation by a give** — the running handle asks for it from its
   * next turn, and the row records it for every later start; a stopped one's row alone. ⚠️ `null`
   * is a row that named none, put back — a running handle always names one, so it is never asked
   * to stop.
   */
  thePairSetOn(conversation: string, pair: ModelAndEffort | null): void {
    const running = this.host.slots().get(conversation)?.session ?? null
    if (running === null) {
      this.host.deps().store.setModel(conversation, pair?.model ?? null)
      this.host.deps().store.setReasoningEffort(conversation, pair?.effort ?? null)
      return
    }
    if (pair === null) return
    // ⚑ Both record synchronously, and are adopted at the turn boundary the brief's turn starts.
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
