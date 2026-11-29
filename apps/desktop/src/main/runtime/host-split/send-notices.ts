import { type SessionSlot, onItsWayOut } from './session-slot'
import { type IntoItsLedger, reasonSaid } from './deliveries'
import type { SessionStore } from '../../db/session-store'
import type { HostedSession } from './hosted-session'
import type { QueuedMessage } from '../queued-message'
import type { FactsAQueueCarries, Told } from '../message-records'
import { type TurnOrigin, THE_PERSON_AT_A_WINDOW } from '../turn-origin'
import type { AgentMessageKind } from '../../../shared/task-contracts'
import { REPLY_SUMMARY_LIMIT } from '../reply-rails'
import {
  type Caller,
  THE_APP_ITSELF,
  aPersonTypedIt,
  sessionSpeakingAs,
  whoDidIt,
} from '../conversation-caller'
import { didIt } from '../../../shared/who-did-it'
import { errorMessage } from '../session-disclosures'

/** Live state and operations used to record sending and notify a sender of cancellation. */
interface SendNoticesHost {
  readonly slots: ReadonlyMap<string, SessionSlot>
  writeIntoItsLedger(sessionId: string, row: IntoItsLedger, landed?: () => void): void
  headOf(text: string, limit: number): number
  readonly deps: { readonly store: Pick<SessionStore, 'identityOf'> }
  sessionFor(sessionId: string, gate: (slot: SessionSlot) => void): HostedSession
  readonly heldAtAStop: ReadonlyMap<string, readonly QueuedMessage[]>
  whatWaitsForItsStart(sessionId: string, messageId: string): QueuedMessage | undefined
  takeQueuedBack(session: HostedSession, queued: QueuedMessage): void
  publishStateIfChanged(session: HostedSession): void
  whatToCallTheConversation(conversation: string): string
  nameByItsWork(conversation: string): string
  holdANoticeForItsNextInput(
    conversation: string,
    text: string,
    facts: FactsAQueueCarries,
  ): Promise<Told>
}

export class SendNotices {
  constructor(private readonly host: SendNoticesHost) {}

  /** Capture the sender's attribution now and publish once the delivery is known. */
  noteTheSending(
    // ⚠️ **`origin` and not `from`** — `messageWithHandedPaths` one method up takes `from:
    // TurnOrigin | null,` and `414 M21` anchors on that line ALONE, so a second identically spelled
    // parameter in this file would make its row unappliable. ⛔ A mutation table's anchor is a fact
    // about the source, and a new method that collides with one is the new method's to avoid.
    origin: TurnOrigin | null,
    target: Pick<HostedSession, 'id'>,
    kind: AgentMessageKind,
    /**
     * ⚑ **D-016 · the piece the message named, with its label** — see
     * {@link MessageSentEvent.piece}. ⛔ `null` when it named none.
     */
    about: { readonly piece: string; readonly label: string } | null,
    messageId: string | null,
    /**
     * 🔴 **657 · read by the caller, BEFORE the handover** — `queueMessage` reads it above its
     * branch so no identity read runs after the words have left (`650` F5). ⛔ `null` for any
     * origin this method returns early for, which is the only case the caller does not read it.
     */
    toProfile: string | null,
    /**
     * 🔴 **671 · the words the caller gave, as it gave them** — the receipt carries their head, see
     * {@link MessageSentEvent.text}. ⛔ Not the provider's copy: {@link handToProvider} composes a
     * string that names the sender, and that is `216`'s *one string for the model and another in the
     * ledger*.
     */
    words: string,
    receiver: {
      readonly messageAct?: string
      readonly addressedAs?: string
      readonly toLabel?: string
    },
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
        text: words.slice(0, this.host.headOf(words, REPLY_SUMMARY_LIMIT)),
        ...(words.length > REPLY_SUMMARY_LIMIT ? { clipped: true as const } : {}),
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
  /**
   * 🔴 **One conversation, one identity** (545) — `agent_identity.slug`, folded, or `null` when
   * this app holds no identity for that conversation.
   *
   * ⛔ **It is the expression {@link originOf} already runs**, given a name so that
   * {@link whoseWordsTheseAre} can be handed the question instead of the store. ⚑ **Not a second
   * reading**: both go through {@link SessionStore.identityOf}, so the string a model reads in
   * *"Sent by Sam (`x`)"* (D-011) and the string a person reads above a relayed bubble cannot come to
   * disagree — which is `169` §1's rule, and the reason this is a method rather than a lambda
   * spelled at four call sites.
   *
   * ⚠️ **`null` is three facts sharing one value** — no identity, no such conversation, and a
   * caller that is not a conversation at all — exactly as {@link ACallerWithAnId.profile} says. ⛔ None
   * of them is worth refusing a turn over, and the surface says *another agent* for all three.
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
    // ⛔ **A caller that is not a conversation has no slot to read, so no person is claimed**
    // (439). ⚠️ `false` here is *this app did not see one*, which is the only safe reading: the
    // caller {@link THE_APP_ITSELF}'s note predicts — an MCP tool with its own prefix — would
    // otherwise inherit a person by default, which is `413` §3's *"the dangerous default"* exactly.
    // 🔴 **607 · and the reading it would inherit has CHANGED**: since the person has a word of
    // their own, an unframed fall-through would now read as the APP's sentence rather than as the
    // person's. ⚑ A different wrong answer, not a smaller one, and this branch still refuses it.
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
      // 🔴 **439 · off the SLOT** — see {@link ACallerWithAnId.aPersonIsBehindIt}. ⛔ A sending
      // conversation this process is not running has no slot, and `false` is right there too: the
      // surface a person would be at is gone.
      aPersonIsBehindIt: this.host.slots.get(conversation)?.ownerIsAPerson ?? false,
    }
  }

  /**
   * Take a queued message back before it goes (077) — **by name** (354).
   *
   * ## 🔴 Why the id and not the session
   *
   * ⛔ **A cancel that named only the session took back whatever was held when it arrived, which is
   * not necessarily what the person was looking at.** The window between a queued banner rendering
   * and its Cancel being pressed is a window in which the held message can go — the running turn
   * ends, `flushQueued` sends it — and another can be queued behind the turn that message just
   * started. Nothing in the old shape could tell those two apart, so the press took back a message
   * nobody had been offered a cancel for. ⚑ Naming it makes that a refusal instead.
   *
   * ⚠️ **The answers are asked in this order, and the order is what keeps each of them true:**
   *
   * ⚑ **624 · this said *three* and there are four** — the count is gone rather than corrected
   * (`a-number-can-survive-the-death-of-its-derivation`), and the fourth is placed LAST for the
   * same reason the first is placed first: it reads a property of the held message, so it can
   * only be asked once this method knows which message it has.
   *
   *  1. **not one of the held ones** — asked FIRST, while the mailbox still says what this session
   *     is holding. Asked after the flush check it would have answered *"too late: that message is
   *     already being sent"* about a message that was never held at all, which is `340`'s finding (a
   *     reason answering with another reason's sentence) in a new place.
   *  2. **too late** — a flush already in flight cannot be cancelled, and saying otherwise would be
   *     a lie in the ledger (077, review). Taking the message out here does NOT stop {@link
   *     runFlush}: it captured the text into a local before it suspended on `handle.send`, and when
   *     that resolves it publishes `sent` regardless. Unguarded, the outcome was a transcript
   *     holding BOTH `cancelled` and `sent` for one message, and a turn row opened for a message the
   *     user had just taken back, with the provider already answering it.
   *  3. **nothing to cancel** — reached only when this session holds nothing, which is unchanged.
   *  4. **this app put it there** (624, `HO-095` §6.2) — a `'notice'` is the app's delivery of a
   *     fact and a person may not take one back. ⛔ Asked LAST because it is the only one of the
   *     four that is about the MESSAGE rather than about whether there is one.
   *
   * ⚠️ **One window is still answered *"too late"* for any id**: between `runFlush` taking what it
   * sent out and its `finally` clearing `flushing`, a cancel for that id has nothing left to compare
   * against. That is the same answer the verb gave before this dispatch, it is true of the message
   * that was held, and it is the one instant in which the session genuinely is mid-send.
   *
   * ## ⚑ What `394` changed, and what it deliberately did not
   *
   * ⛔ **The refusal names the whole mailbox now rather than the one held message**, because there
   * can be several and telling a caller about only one would send it to cancel something it was
   * not asking about. ⚠️ **`flushing` still refuses EVERY id, including ones the flush did not take**
   * — a coarser answer than the mailbox could give, kept because the alternative is a second rule
   * about which message a flush owns, and {@link holdsQueued} is already that rule. It is stated
   * rather than discovered: a person cancelling a message held behind a command (D-027: the flush
   * takes everything up to one) during the one instant a turn is on the wire is told *too late*
   * about a message that is not going anywhere, and the press costs them the typing nothing because
   * the composer keeps the text.
   */
  async cancelQueuedMessage(sessionId: string, messageId: string, by: Caller): Promise<void> {
    const session = this.host.sessionFor(sessionId, () => {})
    // ⚑ **D-017 · R3 — a conversation on its way out has handed what it held on** to its next start
    // ({@link heldAtAStop}); a message is taken back from there too, so that start never sends it.
    const slot = this.host.slots.get(sessionId)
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
    // ⚠️ Only a message in the mailbox can be in a flush; one handed on is in none.
    const inTheMailbox = queued !== undefined && session.mailbox.includes(queued)
    if (session.flushing && (queued === undefined || inTheMailbox)) {
      throw new Error('too late to cancel: that message is already being sent')
    }
    if (!queued) throw new Error('there is no queued message to cancel')
    // 🔴 **624 · a person may not cancel the app's delivery of a FACT** (`HO-095` §6.2).
    //
    // ## ⛔ What the press would have done, measured on the run rather than imagined
    //
    // An app notice reports a durable fact, such as an approved project already created. Refusing cancellation keeps the only queued explanation of that fact available to the model.
    //
    // ## 🔴 The rail is HERE and not in the template, and `HO-095` §6.2 asked for exactly that
    //
    // ⛔ **A hidden button is not a removed capability**
    // (`a-conditional-override-is-not-a-bound`). ⚠️ `QueuedMessage.vue` has hidden these controls
    // on a report and on a relay since `406`/`413` and the host never refused one: until `688` the
    // renderer's Cancel named the HEAD of the mailbox whatever kind it was, so a person with a
    // notice at the head could take it back from a row that was not even drawn for it. ⚑ Since
    // `688` a press names its own row (700 swept this sentence) — and the rail still stands here,
    // because any caller of the wire can name a notice's id.
    //
    // ## ⚠️ `'notice'` is the population and it is WIDER than {@link TurnFacts.appNotice}
    //
    // ⛔ **All three producers are the app delivering something it observed** — a decision
    // (`615`), an answer (`591`), and work nothing is driving (`400`) — and the third one's
    // cancel was already known to be harmful: `SessionStore.workReportedTo` withdraws `404`'s
    // receipt on `abandoned` and never on `cancelled`, so a cancelled stall notice leaves the
    // next launch inheriting a claim that this conversation was told something it never heard.
    // ⚑ **The subject vocabulary answers a different question** — which ENTRY draws the row —
    // and two of the three notices have no subject at all, so keying this on it would have left
    // the stall notice cancellable.
    //
    // ⛔ **A take-back and a close do not meet this and do not need to**: they find a held message
    // by {@link QueuedMessage.piece}, which only a brief or a new brief carries, so a notice is
    // unreachable from those doors by construction rather than by a second copy of this rule.
    if (queued.kind === 'notice') {
      throw new Error(
        'that is not a message to cancel: this app put it there to report something that ' +
          'happened, and taking it back would leave this conversation never told',
      )
    }
    // ⚑ **429 · the body moved to {@link takeQueuedBack}, and the three answers above did not.**
    // A second caller needed the same writer and none of its rails, which is the split this file
    // already makes between a gate and the thing it gates.
    if (!inTheMailbox) this.host.whatWaitsForItsStart(sessionId, queued.id)
    this.host.takeQueuedBack(session, queued)
    this.host.publishStateIfChanged(session)
    const sender = queued.origin
    if (sender?.who === 'a-caller-with-an-id' && sender.knownAtSend === true) {
      void this.tellSenderTheirMessageWasCancelled(sender.caller, sessionId, by)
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
