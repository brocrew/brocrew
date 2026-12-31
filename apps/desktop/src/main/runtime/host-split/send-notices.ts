import { type SessionSlot, onItsWayOut } from './session-slot'
import { AStartAfterItsWordsWereKept, type IntoItsLedger, reasonSaid } from './deliveries'
import type { SessionStore } from '../../db/session-store'
import type { HostedSession } from './hosted-session'
import type { QueuedMessage } from '../queued-message'
import { type TurnOrigin, THE_PERSON_AT_A_WINDOW } from '../turn-origin'
import type { AgentMessageKind } from '../../../shared/task-contracts'
import {
  type Caller,
  THE_APP_ITSELF,
  aPersonTypedIt,
  sessionSpeakingAs,
  whoDidIt,
} from '../conversation-caller'
import { didIt } from '../../../shared/who-did-it'
import { aServerNotReached, mayHaveArrived } from '@brobot2/runtime/remote'
import { errorMessage } from '@brobot2/runtime/wire-values'
import { headAndItsFiles, type SentFileSuffix } from '../send-overflow'
import type { FactsAQueueCarries } from '../message-records'
import type { PieceEndings } from './piece-endings'

interface SendNoticesHost {
  readonly slots: ReadonlyMap<string, SessionSlot>
  writeIntoItsLedger(sessionId: string, row: IntoItsLedger, landed?: () => void): void
  headOf(text: string, limit: number): number
  readonly deps: { readonly store: Pick<SessionStore, 'identityOf'> }
  sessionFor(sessionId: string, gate: (slot: SessionSlot) => void): HostedSession
  readonly heldAtAStop: ReadonlyMap<string, readonly QueuedMessage[]>
  whatWaitsForItsStart(sessionId: string, messageId: string): QueuedMessage | undefined
  isAskedOfItsServer(sessionId: string): boolean
  takeBackInItsRecord: PieceEndings['takeBackInItsRecord']
  takeQueuedBack(session: HostedSession, queued: QueuedMessage): void
  publishStateIfChanged(session: HostedSession): void
  whatToCallTheConversation(conversation: string): string
  nameByItsWork(conversation: string): string
  holdANoticeForItsNextInput: PieceEndings['holdANoticeForItsNextInput']
  queueNotice(conversation: string, words: string, facts: FactsAQueueCarries): Promise<unknown>
  keepNotice(conversation: string, words: string, facts: FactsAQueueCarries): Promise<unknown>
}

export class SendNotices {
  constructor(private readonly host: SendNoticesHost) {}

  /** A notice that starts a turn there, or goes as its next. */
  async tellNow(conversation: string, words: string, facts: FactsAQueueCarries): Promise<void> {
    try {
      await this.host.queueNotice(conversation, words, facts)
    } catch (error) {
      // Kept already: it goes when its start is tried again. What may have arrived is not said
      // twice.
      if (error instanceof AStartAfterItsWordsWereKept || mayHaveArrived(error)) return
      if (aServerNotReached(error) === null) throw error
      // Held, it goes by itself once the server is met again.
      await this.keepNotice(conversation, words, facts)
    }
  }

  async keepNotice(conversation: string, words: string, facts: FactsAQueueCarries): Promise<void> {
    await this.host.keepNotice(conversation, words, facts)
  }

  /** Capture the sender's attribution now and publish once the delivery is known. */
  noteTheSending(
    // ⚠️ **`origin` and not `from`** — `messageWithHandedPaths` one method up takes `from:
    // TurnOrigin | null,` and `414 M21` anchors on that line ALONE, so a second identically spelled
    // parameter in this file would make its row unappliable. ⛔ A mutation table's anchor is a fact
    // about the source, and a new method that collides with one is the new method's to avoid.
    origin: TurnOrigin | null,
    target: Pick<HostedSession, 'id'>,
    kind: AgentMessageKind,
    about: { readonly piece: string; readonly label: string } | null,
    messageId: string | null,
    toProfile: string | null,
    words: string,
    receiver: {
      readonly messageAct?: string
      readonly addressedAs?: string
      readonly toLabel?: string
    },
    sentFileSuffix?: SentFileSuffix,
  ): ((delivery: 'sent' | 'queued') => void) | undefined {
    if (origin?.who !== 'a-caller-with-an-id') return
    const slot = this.host.slots.get(origin.caller)
    if (slot?.phase !== 'live') return
    const onBehalfOfAPerson = slot.ownerIsAPerson
    return (delivery) =>
      this.host.writeIntoItsLedger(origin.caller, {
        type: 'message_sent',
        ...receiver,
        to: target.id,
        toProfile,
        kind,
        delivery,
        ...(messageId === null ? {} : { messageId }),
        ...(about === null ? {} : { piece: about.piece, label: about.label }),
        onBehalfOfAPerson,
        ...headAndItsFiles(words, (text, limit) => this.host.headOf(text, limit), sentFileSuffix),
      })
  }

  /**
   * 🔴 **Who is asking, as the two facts the ledger holds about them** (414) — see
   * {@link TurnOrigin}.
   *
   * ## ⛔ One derivation, two destinations, and that is the point
   *
   * ⚠️ **`379` computed this pair inline** for the `task_assigned` row (until D-016); `414` needed
   * the same pair for the string the PROVIDER receives. ⛔ Two spellings of *who
   * is asking* are free to disagree the day either changes — 149's shape — and the disagreement
   * would put one conversation on a board row and a different one in the words a model reads.
   * ⚑ So the row and the turn now come out of one call.
   *
   * ## 🔴 Every `null` is a POSITIVE test, and the open set falls the other way
   *
   * ⛔ **The tempting spelling is *"an origin when {@link sessionSpeakingAs} names one, otherwise
   * none"*, and it is `413`'s defect one layer down.** That reads *not an agent, therefore a
   * person*, and {@link THE_APP_ITSELF}'s own docblock names the caller it would be wrong about:
   * *"tomorrow the MCP tool a PM would spawn agents through … gets its own prefix from whatever
   * registers it."* ⚠️ **Such a caller is not a window and not an `agent:` id, so it would reach
   * a model's provider with no frame at all — read as the person's, which is the whole of
   * `410` F2.**
   *
   * ⚑ So there are THREE answers and each is asked ON ITS OWN TERMS — 🔴 **607 split the second
   * one out; it used to share the first one's `null`:**
   *
   *  - ⛔ **{@link THE_APP_ITSELF} · `null`** — BroBot's own composed sentences already name the
   *    conversation they are about ({@link replyText}, {@link questionText},
   *    {@link undrivenWorkText}); a frame would be BroBot introducing itself.
   *  - ⛔ **A WINDOW · {@link THE_PERSON_AT_A_WINDOW}** — a person typed it, and since 607 the
   *    turn SAYS so (`HO-088` §4) instead of leaving a receiver to infer it from the absence of
   *    the other two — ⚠️ except a person's published command, which since `708` (`R42`) goes as
   *    typed; the decision is {@link handToProvider}'s, from this same answer. ⚑ Asked as {@link aPersonTypedIt}, the same call `whoDidIt` makes for the
   *    ledger's `a-person`, so the row and the line cannot drift.
   *  - ⛔ **Anything else · an id** — framed with `ownerId` when it is not a conversation. An
   *    opaque id is worth more than silence.
   *
   * ⚠️ **What `414`'s version of this bullet said** — *"a person typed it, and `414`'s §1 pins
   * that their words reach the provider exactly as typed"* — ⛔ **is false from this commit** (607;
   * ⚑ `708`'s `R42` made it true again for a person's published COMMAND, and only that), and
   * it is written out here rather than deleted because the TEST that pinned it is still in the
   * tree under a corrected name. ⚑ Its second half survives and is now literal: the person's arm
   * and the ledger's word come out of one function.
   *
   * ⚑ **One query, and only for a conversation.** ⛔ **607 kept that**: a window's turn is still
   * decided before the store is asked, and {@link THE_PERSON_AT_A_WINDOW} is a constant rather
   * than anything derived — so the only thing that changed is that the answer has a word in it.
   */
  readonly profileOf = (conversation: string): string | null =>
    this.host.deps.store.identityOf(conversation)?.profileSlug ?? null

  originOf(by: Caller): TurnOrigin | null {
    if (by === THE_APP_ITSELF) return null
    // 🔴 **607 · a VALUE where there used to be a second `null`** — see
    // {@link THE_PERSON_AT_A_WINDOW}. ⛔ **Asked as {@link aPersonTypedIt} and no longer as
    // {@link aWindowIsAsking} directly**: the two were equivalent here, because the app symbol is
    // already gone one line up — ⚑ but `414`'s docblock claimed *"the same positive test the
    // ledger uses, so the two answers cannot drift"* about two different functions sharing a
    // decoder. ⚠️ **They are one function now**, so the claim is enforced rather than asserted,
    // and `whoDidIt`'s `a-person` and this arm cannot come to disagree.
    if (aPersonTypedIt(by)) return THE_PERSON_AT_A_WINDOW
    const conversation = sessionSpeakingAs(by)
    if (conversation === null)
      return {
        who: 'a-caller-with-an-id',
        caller: by.ownerId,
        profile: null,
        aPersonIsBehindIt: false,
      }
    return {
      who: 'a-caller-with-an-id',
      caller: conversation,
      knownAtSend: true,
      profile: this.host.deps.store.identityOf(conversation)?.profileSlug ?? null,
      aPersonIsBehindIt: this.host.slots.get(conversation)?.ownerIsAPerson ?? false,
    }
  }

  async cancelQueuedMessage(sessionId: string, messageId: string, by: Caller): Promise<void> {
    let slot = this.host.slots.get(sessionId)
    // Its own start is under way: what waits goes in with it, or is taken back once it is here.
    if (slot?.session === null && !this.host.isAskedOfItsServer(sessionId)) {
      await slot.arrived
      slot = this.host.slots.get(sessionId)
    }
    // Nothing runs it here, as after a restart while its server is away: its record holds the words.
    if (slot === undefined || (slot.session === null && this.host.isAskedOfItsServer(sessionId))) {
      const waiting = this.host.whatWaitsForItsStart(sessionId, messageId)
      if (waiting !== undefined) {
        this.host.takeBackInItsRecord(sessionId, waiting)
        this.tellAnAgentItWasCancelled(waiting, sessionId, by)
        return
      }
    }
    const session = this.host.sessionFor(sessionId, () => {})
    const handedOn =
      slot !== undefined && onItsWayOut(slot) ? (this.host.heldAtAStop.get(sessionId) ?? []) : []
    const holding = [...session.mailbox, ...handedOn]
    const queued = holding.find((one) => one.id === messageId)
    if (queued === undefined && holding.length > 0) {
      throw new Error(
        `that is not a message this conversation is holding — it is holding ${holding
          .map((one) => one.id)
          .join(', ')}`,
      )
    }
    const inTheMailbox = queued !== undefined && session.mailbox.includes(queued)
    if (
      (session.flushing && (queued === undefined || inTheMailbox)) ||
      queued?.cancelBeforeSend?.() === false
    ) {
      throw new Error('too late to cancel: that message is already being sent')
    }
    if (!queued) throw new Error('there is no queued message to cancel')
    if (!inTheMailbox) this.host.whatWaitsForItsStart(sessionId, queued.id)
    this.host.takeQueuedBack(session, queued)
    this.host.publishStateIfChanged(session)
    this.tellAnAgentItWasCancelled(queued, sessionId, by)
  }

  private tellAnAgentItWasCancelled(
    { origin }: QueuedMessage,
    recipient: string,
    by: Caller,
  ): void {
    if (origin?.who === 'a-caller-with-an-id' && origin.knownAtSend === true) {
      void this.tellSenderTheirMessageWasCancelled(origin.caller, recipient, by)
    }
  }

  private async tellSenderTheirMessageWasCancelled(
    sender: string,
    recipient: string,
    by: Caller,
  ): Promise<void> {
    try {
      const actor = whoDidIt(by)
      const who =
        actor.who === 'an-agent'
          ? `${this.host.whatToCallTheConversation(actor.agent)}, ${this.host.nameByItsWork(actor.agent)},`
          : actor.who === 'a-person'
            ? 'A person'
            : didIt(actor)
      const text = `${who} cancelled your queued message to ${this.host.whatToCallTheConversation(recipient)}. ${reasonSaid(undefined)}`
      await this.host.holdANoticeForItsNextInput(sender, text, {
        appNotice: 'a-queued-message-was-cancelled',
      })
    } catch (error) {
      console.warn(
        `runtime host could not tell ${sender} about its cancelled message: ${errorMessage(error)}`,
      )
    }
  }
}
