import type { HostedSession, ProviderHandover, WhoseTurnItIs } from './hosted-session'
import { type Caller, aPersonIsAsking, sessionSpeakingAs } from '../conversation-caller'
import type { UserTurnEvent, LeadInFront } from '../../../shared/human-answer-contracts'
import { TURN_ATTRIBUTION_KEYS, type RuntimeEventMessage } from '../../../shared/runtime-ipc'
import type { HandedPath } from '../../../shared/attachment-contracts'
import type { ThePieceATurnCarries, OneMessageOfATurn } from '../message-records'
import {
  type TurnOrigin,
  type AStopAskedFor,
  messageNamingItsSender,
  aTurnThatHasSaidNothing,
  aTurnOfSeveral,
  theStampOfSeveral,
  type ACallerWithAnId,
  type WhatThisTurnHasSaid,
  type WhereTheSenderStands,
} from '../turn-origin'
import type { WhatTheGateDecided } from './whose-words'
import { aPersonsOwnWords } from '../../../shared/a-persons-own-words'
import { thePiecesTheTurnNames } from '../../../shared/piece-fold'
import {
  aPersonsCompaction,
  aPersonsCommand,
  ACommandTakesNoAttachments,
} from '../a-command-goes-as-typed'
import { A_PERSON_ASKED, noticesThatRideThisInput } from './deliveries'
import {
  PROVIDER_COMMAND_PREFIX,
  type TurnProvenance,
  StoppedBeforeSend,
  type CompactResult,
} from '@brobot2/runtime'
import { messageNamingThePiece } from '../reply-rails'
import { messageWithHandedPaths } from '../handed-path'
import type { MoveOrigin } from '../../../shared/move-contracts'
import { pieceLine, type WorkThatNamesIt } from '../../../shared/piece-called'
import { errorMessage } from '@brobot2/runtime/wire-values'
import { movedHereLine } from '../../../shared/move-request'
import { conversationLink } from '../../../shared/links'
import { type Provider, providerDescriptor } from '@brobot2/shared'
import { whatTheThreadHolds, leadRowsFrom, theLeadOwed } from '../codex-lead'
import type { WhatALaunchGave } from '../../../shared/what-this-agent-was-given'
import type { ThreadLeadRow, SessionStore } from '../../db/session-store'
import type { QueuedMessage } from '../queued-message'
import type { SessionSlot } from './session-slot'
import type { CompactionRequest } from '../compact-conversation'
import type { AgentMessageKind } from '../../../shared/task-contracts'
import type { RowsUnread } from '../../db/rows-unread'

/** Card 103 · a turn's words as both provider doors hand them over, with what rode in front. */
interface AnOrdinaryInput {
  readonly words: string
  /** The lead this life owed as the words were composed, put back if they are refused unsent. */
  readonly lead: string | null
  readonly is: LeadInFront['is']
  readonly heldNotices: readonly QueuedMessage[]
}

/** What TurnHandover reaches in RuntimeHost, each read only when called. */
interface TurnHandoverHost {
  slots(): ReadonlyMap<string, SessionSlot>
  now(): number
  aTurnIsHandedOver(
    session: HostedSession,
    whose: WhoseTurnItIs,
    askedForTheStop: boolean,
    nothingRuns?: boolean,
  ): WhoseTurnItIs
  closeOffersWhenReplyIsRecorded(handoff: object, by: Caller): void
  emit(session: HostedSession, message: RuntimeEventMessage): void
  noteHeldNoticesSent(session: HostedSession, notices: readonly QueuedMessage[]): void
  readThreadLeads(
    sessionId: string,
    before: number,
    signal?: AbortSignal,
  ): Promise<readonly ThreadLeadRow[] | null>
  requestNativeCompaction(
    session: HostedSession,
    requestedBy: CompactionRequest,
    run: () => Promise<CompactResult>,
    typedHandover?: { whose: WhoseTurnItIs; askedForTheStop: boolean },
  ): Promise<CompactResult>
  stampFor(origin: TurnOrigin | null, handed: readonly HandedPath[]): TurnProvenance | undefined
  theWorkFoldersFor(session: HostedSession, carrying: readonly ThePieceATurnCarries[]): string[]
  whereTheSenderStands(
    sender: ACallerWithAnId,
    receiver: string,
    handing: ThePieceATurnCarries | null,
    drives: string | null,
    names: string | null,
    says: AgentMessageKind | undefined,
  ): WhereTheSenderStands
  withWhatThisLifeOwes(
    session: HostedSession,
    said: string,
    currentPiece: string | null,
    heldNotices: readonly QueuedMessage[],
  ): string
  workThatNames(conversation: string, unread?: RowsUnread): WorkThatNamesIt | null
}

type TurnHandoverDeps = { readonly store: Pick<SessionStore, 'threadLeadRows'> }

/** Handing a turn's words to the provider: alone or together, stamped, and the leads a reopen owes. */
export class TurnHandover {
  constructor(
    private readonly readDeps: () => TurnHandoverDeps,
    private readonly host: TurnHandoverHost,
  ) {}

  /** RuntimeHost's wrapped deps, read when used: the leaf is built before RuntimeHost wraps them. */
  private get deps(): TurnHandoverDeps {
    return this.readDeps()
  }

  sendTheAppsWords(session: HostedSession, text: string): Promise<void> {
    return session.handle.send(text, this.host.stampFor(null, []))
  }

  beginImmediateMoveHandoff(session: HostedSession, by: Caller, turn: UserTurnEvent): object {
    const handoff = this.beginMoveHandoff(
      session,
      TURN_ATTRIBUTION_KEYS.every((key) => key === 'movedFrom' || turn[key] === undefined),
    )
    if (
      aPersonIsAsking(by) &&
      sessionSpeakingAs(by) === null &&
      TURN_ATTRIBUTION_KEYS.every((key) => turn[key] === undefined)
    )
      this.host.closeOffersWhenReplyIsRecorded(handoff, by)
    return handoff
  }

  beginMoveHandoff(session: HostedSession, person: boolean): object {
    const handoff = {}
    session.moveRequestHandoff = handoff
    session.moveRequestTurn = null
    session.moveRequestRowPending = person
    return handoff
  }

  /**
   * 🔴 **The message the provider is handed** (262 §2; `726` · R92: and no grant any more).
   * ⚑ **Since `662` it hands the message over itself, stamped with who wrote it.**
   *
   * ## 🔴 708 · and a person's COMMAND goes as typed, decided here first (`R42`)
   *
   * ⛔ **Every message that might be a person's command meets here, so this is where `R42` is
   * decided** — from the `from` the door already derived and the command list this life holds
   * (`a-command-goes-as-typed.ts`). ⚑ **D-027 · the one other door never carries one**:
   * {@link handTogetherToProvider} hands over a turn of several held messages, and
   * {@link theTurnItTakes} sends whatever might be a command alone, through here. A person's
   * published command leaves with no frame, no task line and no attachment block; 🔴 **713 · a
   * person's `/compact` on a handle that compacts on request (Codex) leaves as no message at all** —
   * it is that request, `SessionHandle.compact` (`R59`); everything else leaves as this docblock
   * describes below. ⚠️ **So *"the sender FIRST, in front of everything"* holds for every message
   * but those two** — and a PROMPT command (a skill) is expanded by the CLI into a turn a model reads
   * with no sender line: `R42`'s price, reported in `708` and accepted by `R58` (713).
   *
   * ## 🔴 662 · the frame and the stamp are read off ONE `from`, in ONE place
   *
   * ⛔ **It used to RETURN the string, and each of its three callers passed that to `handle.send`.**
   * A stamp added at those callers would be three more places to derive *whose words are these*,
   * and the one that drifted would put an agent's words through a person's gate while its frame
   * still said *Sent by `sess_…`*. ⚑ **So the send moved in here.** {@link messageNamingItsSender}
   * and {@link provenanceOf} are handed the same parameter a few lines apart. 🔴 **D-027 · and ONE
   * other `handle.send` hands over callers' words**: {@link handTogetherToProvider}, for a turn of
   * several held messages — each framed there from its own origin, and the turn stamped from the
   * same origins, `person` only when every one is a person's ({@link stampForATurnOf}). ⚑ **Card
   * 103 · both doors share one frame ({@link frameOneMessage}), one stamp rule (`stampFor`, which
   * {@link stampForATurnOf} combines) and one tail ({@link theInputFor}, {@link sendOrdinaryInput})**,
   * so a change there reaches both.
   * `whose-words-the-provider-is-told.test.ts` is the census of every `handle.send`.
   * ⚠️ **Two other doors carry a caller's words, and neither is a user turn.** An answer to an
   * agent's question reaches its model through `respondUserInput` as a TOOL RESULT, which is
   * `414`'s unframed fifth path and has no origin field at all. A person's words to a Codex child
   * go through `childInput`, and Codex has nowhere to put a stamp.
   *
   * ⚑ **`726` · R92 — nothing is granted here any more.** From 262 until `726` this also carved each
   * pasted image out of the app's protected paste root, so the model could read the file it was
   * handed; with no protected roots there is nothing to carve a file out of.
   */
  handToProvider(
    session: HostedSession,
    text: string,
    handed: readonly HandedPath[],
    /**
     * 🔴 **The piece this turn gives or gives a new brief, or `null` when it delivers none** (412 as
     * a task, `410` F1; D-016 · R4) — see {@link ThePieceATurnCarries}: its label goes into the
     * sender line and into `messageNamingThePiece`'s last line, its title beside the label, and its
     * inputs beside them.
     *
     * ⛔ **Required at every call site, and one of the three passes `null`.** An optional parameter
     * here would make *"this turn gives no piece"* the thing a fourth send path gets by forgetting,
     * and the symptom would be an owner that cannot name its piece — which is the defect R4 closes,
     * arriving from inside. ⚑ `a-default-no-call-site-reaches`: there is no default.
     */
    handing: ThePieceATurnCarries | null,
    /**
     * ⚑ **F033 · the piece these words drive, when they name one** — {@link UserTurnEvent.drives},
     * as their row and their held entry keep it ({@link QueuedMessage.drives}) — so their sender is
     * named by the piece they are about ({@link whereTheSenderStands}). ⛔ Required, for
     * {@link handing}'s reason: `null` beside a piece, and on words that name none.
     */
    drives: string | null,
    /**
     * 🔴 **F088 · the piece an agent's note or follow-up names** — {@link TurnFacts.aboutPiece}, as
     * its held entry keeps it ({@link QueuedMessage.about}) — so its sender line says which piece the
     * words are about, as that piece stands now. ⛔ Required, for {@link handing}'s reason: `null` on
     * words that name none.
     */
    about: string | null,
    /**
     * 🔴 **Who these words came from, or `null` when the APP composed them** (414, 607) — see
     * {@link messageNamingItsSender}.
     *
     * ⚠️ **It read *"the conversation these words came from, or `null` when a person typed them"*
     * until 607**, and both halves moved: the person now has {@link THE_PERSON_AT_A_WINDOW}, which
     * is not a conversation, and `null` is left to {@link THE_APP_ITSELF} alone.
     *
     * ⛔ **Required at every call site, for {@link handing}'s reason exactly.** ⚑ Two of the three
     * DERIVE it — {@link originOf} from `by`, which is `413`'s ruling that the marking lives at
     * the door rather than in a producer that has to remember. ⚠️ **The third cannot**: the flush
     * has no caller, so it reads {@link QueuedMessage.origin} — the value the door already
     * derived — exactly as it reads {@link QueuedMessage.piece} one field over.
     */
    from: TurnOrigin | null,
    /**
     * Whose words these are, as their row says ({@link aPersonsOwnWords}): a turn with a person's
     * own words in it is theirs, and a piece's ending asks it no stop.
     */
    authorship: Pick<
      UserTurnEvent,
      'attribution' | 'work' | 'relayedFrom' | 'appNotice' | 'movedFrom' | 'says'
    >,
    /**
     * 🔴 **713 · `708` H-4 — the FIRST gate's answer, on the one path that has two** — see
     * {@link WhatTheGateDecided}. ⚑ Interrupt-and-send hands it over, so the command a person's
     * words ARE is decided before the running turn is stopped and not again after it.
     * ⚠️ **Absent on the other two paths**, whose gate and handover sit on either side of one path
     * re-check with nothing destroyed between them — they decide here, from what this life holds.
     */
    decided?: WhatTheGateDecided,
    /** Set when somebody asked for this conversation's running turn to be stopped to read these words now. */
    interrupting?: AStopAskedFor,
  ): ProviderHandover {
    // ⚑ Whose words open the turn, from the moment they are handed over, before its row lands.
    session.aPersonsWordsOpenedIt = from?.who === 'a-person'
    // ⚑ Whose turn these words are, for the stops that read it: written just before
    // each provider call, below, and put back if that call throws before anything is handed over.
    const whose: WhoseTurnItIs = {
      aPersons: aPersonsOwnWords(authorship),
      names: thePiecesTheTurnNames([
        {
          ...(handing === null ? {} : { piece: handing.piece }),
          ...(drives === null ? {} : { drives }),
        },
      ]),
    }
    const askedForTheStop = interrupting !== undefined
    // ⚑ **F093 · R2 — nothing handed over yet**: a person's `/compact` on Codex hands over none.
    session.wordsJustHandedOver = null
    session.wordsItWasHandedFor = [text]
    session.leadJustHandedOver = null
    // 🔴 **713 · `R59` — a person's `/compact`, on a conversation whose adapter compacts on
    // request, goes to that request and never to the model as words** — see
    // `a-command-goes-as-typed.ts`. ⚑ **Here, at the door every message that might be a command
    // passes**, so the composer, a held message's flush (which sends one alone, D-027) and
    // interrupt-and-send all reach it. ⛔ **Its attachments and instructions were refused
    // at the gate every one of those paths passes first** ({@link assertCanTakeTurn}) — the request
    // carries neither, so nothing is left here to drop. ⚠️ **Returned, not awaited**, for `662`'s
    // ordering reason below: the person's `/compact` row lands before the compaction does.
    const compaction = aPersonsCompaction(text, from)
    if (compaction !== null) {
      return {
        accepted: this.host
          .requestNativeCompaction(
            session,
            { agent: A_PERSON_ASKED },
            () => session.handle.compact(compaction.instructions ?? undefined),
            { whose, askedForTheStop },
          )
          .then((result) => {
            if (!result.compacted) throw new Error(result.reason)
            if (result.note !== undefined)
              this.host.emit(session, {
                sessionId: session.id,
                ordinal: session.ordinal++,
                at: this.host.now(),
                event: { type: 'error', message: result.note, fatal: false },
              })
          }),
      }
    }
    // 🔴 **708 · `R42` — a person's command goes to the provider exactly as typed.** See
    // `a-command-goes-as-typed.ts`, which holds the ruling whole.
    //
    // ⛔ **Decided HERE, the door every send path hands a message that might be a command to** —
    // the composer ({@link sendAs}), interrupt-and-send ({@link runSendInterrupting}) and a message
    // held and flushed later ({@link runFlush}), alone (D-027, {@link theTurnItTakes}) — ⚑ **from
    // the `from` this door is already handed**, which `413` puts at the door rather than in a
    // producer that has to remember. ⚠️ **From the list this life HOLDS**: {@link assertCanTakeTurn}
    // asked for it a moment ago when none was held, so `null` here is `R42`'s *"the list still
    // cannot be had"*.
    //
    // ⛔ **No sender line, no direction line, no piece line, no attachment block — the text, whole.**
    // A command is read by the CLI before any model, so a frame in front of it was what stopped it
    // running (`704` §4). ⚠️ A PROMPT command (a skill) is expanded into a turn a model then reads,
    // without the sender line — `R42`'s price, stated in `a-command-goes-as-typed.ts`.
    //
    // 🔴 **713 · …or the first gate's answer, where there was a first gate** (`decided`, `708` H-4).
    const command =
      decided !== undefined
        ? decided.command
        : aPersonsCommand(text, from, session.commands, PROVIDER_COMMAND_PREFIX[session.provider])
    if (command !== null) {
      // ⛔ **Never with its attachment block** (`R42`'s fourth clause). The gate refuses this first;
      // this is the same refusal for a list that MOVED between the gate and here, and it throws
      // before a word has left. ⚑ **713 · never on interrupt-and-send**, whose window holds the
      // interrupt: it hands over its first gate's answer instead (`decided`, `708` H-4), and that
      // gate refused a command carrying files before anything was stopped.
      if (handed.length > 0) throw new ACommandTakesNoAttachments(command.word, command.listed)
      // ⚑ **The stamp still rides** — {@link provenanceOf}'s `person`, the SDK's own field rather
      // than the words, so it cannot stop the command (measured: `probe:claude-command-as-typed`).
      // ⚠️ **Returned, not awaited**, for the ordering reason written below.
      // ⚑ **F093 · R2** — the command goes as typed, so that is what was handed over.
      session.wordsJustHandedOver = text
      session.handle.setWorkFolders(this.host.theWorkFoldersFor(session, []))
      const kept = this.host.aTurnIsHandedOver(session, whose, askedForTheStop)
      try {
        return { accepted: session.handle.send(text, this.host.stampFor(from, handed)) }
      } catch (error) {
        session.itsTurnIs = kept
        throw error
      }
    }
    // ⚠️ **The piece line LAST, after the attachment block.** Both are the app's own sentences and
    // both are appended; this one is about what to do when the work is finished, so it reads after
    // the things the work is to be done with rather than between the words and their attachments.
    //
    // 🔴 **The sender FIRST, in front of everything** (414). ⛔ An attribution that follows the
    // words it attributes is a footnote; one that precedes them is a frame, and `410` F2 measured
    // what an unframed turn costs. ⚑ It is the order the SURFACE settled in `413` —
    // `RelayedEntry` puts the sender above the bubble — and the model reads the same string in the
    // same direction, so a different rule here would be two answers to *whose words are these*.
    const framed = this.frameOneMessage(session, {
      words: this.withWhereItWasMovedFrom(text, authorship.movedFrom),
      paths: handed,
      origin: from,
      handing,
      drives,
      about,
      says: authorship.says,
      interrupting,
    })
    // 🔴 **D-024 · R1 — and the first turn of a life carries what that life still owes in front**
    // ({@link withWhatThisLifeOwes}): on Codex, this conversation's own text. ⚑ Never a command's
    // (it goes as typed, above), so a person's command on a fresh life leaves it for the next turn.
    const input = this.theInputFor(session, framed, drives ?? handing?.piece ?? null, [authorship])
    // 🔴 **W4.189** — the folders this turn may also work in, the piece it hands over among them.
    session.handle.setWorkFolders(
      this.host.theWorkFoldersFor(session, handing === null ? [] : [handing]),
    )
    // 🔴 **662 · and the provider is told the same thing in its own field** — see
    // {@link provenanceOf}. ⛔ **`from` and nothing else**: never the words, so an agent that writes
    // *ultracode*, or writes like a person, is stamped by what it IS.
    //
    // ⛔ **RETURNED, not awaited, and not an `async` method: that is load-bearing.** Each caller
    // used to `await session.handle.send(…)` directly, then publish its `user_turn`. An `async`
    // wrapper adds microtask ticks between the handover and that publish, so a provider's first
    // `status` landed in the ledger AHEAD of the person's own turn. The gate caught it
    // (`runtime-host.test.ts`, the round-trip's event order). Handing back the adapter's own
    // promise keeps the timing every caller had before `662`.
    const kept = this.host.aTurnIsHandedOver(session, whose, askedForTheStop)
    try {
      return this.sendOrdinaryInput(session, input, this.host.stampFor(from, handed))
    } catch (error) {
      session.itsTurnIs = kept
      throw error
    }
  }

  /**
   * A request a person moved here, with the line that says so in front of their words: the
   * conversation it came from, linked by the work that names it now, and that they chose to continue
   * here — so the agent does not ask where to continue again. ⚑ Only a moved request carries
   * `movedFrom`, and it goes alone ({@link theTurnItTakes}); any other words come back as they are.
   * ⚑ A name is never a door: where the work that names it can't be read, or none does, the
   * conversation is named as the move named it. ⚠️ A person's command moved here goes as typed,
   * without this line, as without every other frame.
   */
  private withWhereItWasMovedFrom(text: string, movedFrom: MoveOrigin | undefined): string {
    if (movedFrom === undefined) return text
    let title = movedFrom.name
    try {
      const named = this.host.workThatNames(movedFrom.sessionId)
      if (named !== null) title = pieceLine(named.label, named.title)
    } catch (error) {
      console.warn(
        `runtime host could not read what names ${movedFrom.sessionId}, so a request moved from it names it as the move did: ${errorMessage(error)}`,
      )
    }
    const line = movedHereLine(conversationLink(movedFrom.sessionId, title))
    return text.trim() === '' ? line : `${line}\n\n${text}`
  }

  /**
   * 🔴 **Several held messages, handed over as ONE turn**, each keeping its own tag — each
   * in the frame {@link handToProvider} gives a message alone: its
   * sender line and where that sender stands, worked out now; its attachment block; its piece line.
   * ⚑ W4.187 · a later message names a sender or a piece the turn has already named in full shorter
   * — by its name, by its label (`turn-origin.ts`'s `WhatThisTurnHasSaid`).
   * ⚑ Under {@link aTurnOfSeveral}'s lead and headings, with D-024's lead in front of the whole
   * turn, once ({@link withWhatThisLifeOwes}), and one stamp ({@link stampForATurnOf}).
   *
   * ⛔ **No person's command is ever among them**: {@link theTurnItTakes} sends each alone, through
   * {@link handToProvider} (`R42`). ⛔ **The second door that hands over callers' words** (`662`):
   * it shares {@link handToProvider}'s frame, stamp rule and tail (card 103), applied per message
   * where they are per message. ⚠️ **Returned, not awaited**, for {@link handToProvider}'s ordering
   * reason: the turn's row lands before the provider's first `status`.
   */
  handTogetherToProvider(
    session: HostedSession,
    messages: readonly OneMessageOfATurn[],
  ): ProviderHandover {
    // ⚑ Whose words open the turn, from the moment they are handed over, before its row lands.
    session.aPersonsWordsOpenedIt = messages.some(({ queued }) => queued.origin?.who === 'a-person')
    // ⚑ **F093 · R2** — the words this turn frames ({@link HostedSession.wordsItWasHandedFor}).
    session.wordsItWasHandedFor = messages.map(({ words }) => words)
    // ⚑ **W4.179 — nothing has ridden in front of them yet** ({@link HostedSession.leadJustHandedOver}).
    session.leadJustHandedOver = null
    // ⚑ **W4.187 · each sender named in full once a turn**, each piece's title given once
    // (`turn-origin.ts`'s `WhatThisTurnHasSaid`): the messages are framed in order, so a later one
    // knows.
    const soFar = aTurnThatHasSaidNothing()
    const turn = aTurnOfSeveral(
      messages.map(({ queued, words, handed, handing }) => ({
        words: this.frameOneMessage(
          session,
          {
            words,
            paths: handed.paths,
            origin: queued.origin ?? null,
            handing,
            drives: queued.drives ?? null,
            about: queued.about ?? null,
            says: queued.authorship.says,
            interrupting: queued.interrupting,
          },
          soFar,
        ),
        theAppWroteIt: queued.origin === undefined,
      })),
    )
    // 🔴 **W4.189** — the folders this turn may also work in: every piece it hands over among them.
    session.handle.setWorkFolders(
      this.host.theWorkFoldersFor(
        session,
        messages.flatMap(({ handing }) => (handing === null ? [] : [handing])),
      ),
    )
    const namedPieces = new Set(
      messages.map(({ queued, handing }) => queued.drives ?? handing?.piece ?? null),
    )
    const currentPiece = namedPieces.size === 1 ? [...namedPieces][0]! : null
    // ⚑ Whose turn these words are, for the stops that read it: written once the
    // call below has composed them and handed them over, so words that could not be composed leave
    // it as it was; whether its provider ran a turn is read before that call begins one.
    const nothingRuns = session.handle.status() === 'idle'
    const input = this.theInputFor(
      session,
      turn,
      currentPiece,
      messages.map(({ queued }) => queued.authorship),
    )
    const handover = this.sendOrdinaryInput(session, input, this.stampForATurnOf(messages))
    this.host.aTurnIsHandedOver(
      session,
      {
        aPersons: messages.some(({ queued }) => aPersonsOwnWords(queued.authorship)),
        names: thePiecesTheTurnNames(messages.map(({ queued }) => queued)),
      },
      messages.some(({ queued }) => queued.interrupting !== undefined),
      nothingRuns,
    )
    return handover
  }

  /**
   * 🔴 **Card 103 · one message's frame, the one rule both doors use** ({@link handToProvider} for a
   * message alone, {@link handTogetherToProvider} for each message of a turn of several): its
   * attachment block, then its sender line and where that sender stands, then its piece line.
   * ⚑ `soFar` only for a turn of several (W4.187): a message alone names everyone in full.
   */
  private frameOneMessage(
    session: HostedSession,
    message: {
      readonly words: string
      readonly paths: readonly HandedPath[]
      readonly origin: TurnOrigin | null
      readonly handing: ThePieceATurnCarries | null
      readonly drives: string | null
      readonly about: string | null
      readonly says: AgentMessageKind | undefined
      readonly interrupting: AStopAskedFor | undefined
    },
    soFar?: WhatThisTurnHasSaid,
  ): string {
    return messageNamingThePiece(
      messageNamingItsSender(
        messageWithHandedPaths(message.words, message.paths),
        message.origin,
        (sender) =>
          this.host.whereTheSenderStands(
            sender,
            session.id,
            message.handing,
            message.drives,
            message.about,
            message.says,
          ),
        message.interrupting,
        soFar,
      ),
      message.handing,
    )
  }

  /**
   * ⚑ **D-027 · {@link stampFor} for each message of a turn, made one** — see
   * {@link theStampOfSeveral}: a turn is a person's only when every message in it is.
   */
  private stampForATurnOf(messages: readonly OneMessageOfATurn[]): TurnProvenance | undefined {
    return theStampOfSeveral(
      messages.map(({ queued, handed }) => this.host.stampFor(queued.origin ?? null, handed.paths)),
    )
  }

  /**
   * ⚑ **W4.179 — on Codex, each lead its thread was handed and still holds, up to and including the
   * message at `ordinal`** (`codex-lead.ts`), for the per-message read; `null` on Claude, for a launch
   * this app kept no record of, and for a store that cannot say.
   */
  async theLeadsItsThreadHolds(
    sessionId: string,
    provider: Provider,
    recorded: boolean,
    ordinal: number,
  ): Promise<ReturnType<typeof whatTheThreadHolds>['carried'] | null> {
    const rows = this.deps.store.threadLeadRows
    if (
      providerDescriptor(provider).contextPlacement === 'system-prompt' ||
      !recorded ||
      rows === undefined
    )
      return null
    try {
      const read = await this.host.readThreadLeads(sessionId, ordinal + 1)
      return read === null ? null : whatTheThreadHolds(leadRowsFrom(read), ordinal + 1).carried
    } catch (error) {
      console.warn(
        `runtime host could not read what thread ${sessionId} holds: ${errorMessage(error)}`,
      )
      return null
    }
  }

  theLeadAReopenOwes(
    sessionId: string,
    provider: Provider,
    launchGave: WhatALaunchGave | null,
    reopenedThreadLeads: readonly ThreadLeadRow[] | null,
  ): { leadOwed?: { readonly text: string; readonly is: LeadInFront['is'] } | null } {
    const composed = launchGave?.thisConversation ?? null
    const rows = this.deps.store.threadLeadRows
    if (
      providerDescriptor(provider).contextPlacement === 'system-prompt' ||
      composed === null ||
      rows === undefined
    )
      return {}
    try {
      if (reopenedThreadLeads === null) return {}
      const held = whatTheThreadHolds(leadRowsFrom(reopenedThreadLeads), Infinity)
      const owed = theLeadOwed(held, composed)
      return {
        leadOwed: owed,
      }
    } catch (error) {
      console.warn(
        `runtime host could not read what thread ${sessionId} holds: ${errorMessage(error)}`,
      )
      return {}
    }
  }

  /**
   * 🔴 **Card 103 · the tail both doors share**: the held notices these inputs carry
   * ({@link noticesThatRideThisInput}) go in front, and the lead is read before it is taken, so
   * {@link sendOrdinaryInput} can put it back if the provider refuses the words before they go.
   */
  private theInputFor(
    session: HostedSession,
    said: string,
    currentPiece: string | null,
    inputs: readonly Pick<QueuedMessage['authorship'], 'appNotice'>[],
  ): AnOrdinaryInput {
    const lead = session.firstTurnLead
    const is = session.firstTurnLeadIs
    const heldNotices = noticesThatRideThisInput(session.noticesForItsNextInput, inputs)
    const words = this.host.withWhatThisLifeOwes(session, said, currentPiece, heldNotices)
    return { words, lead, is, heldNotices }
  }

  /** Keep the adapter's own send promise and tie the notice receipt to this input. */
  private sendOrdinaryInput(
    session: HostedSession,
    input: AnOrdinaryInput,
    stamp: TurnProvenance | undefined,
  ): ProviderHandover {
    const { words, lead, is, heldNotices } = input
    const consumed = session.leadJustHandedOver
    const restore = (error: unknown) => {
      if (
        error instanceof StoppedBeforeSend &&
        this.host.slots().get(session.id)?.session === session &&
        lead !== null &&
        session.firstTurnLead === null &&
        session.leadJustHandedOver === consumed
      ) {
        session.firstTurnLead = lead
        session.firstTurnLeadIs = is
        session.leadJustHandedOver = null
      }
    }
    let inputAccepted = false
    let inputRecorded = false
    const noteNotices = () => {
      if (inputAccepted && inputRecorded) this.host.noteHeldNoticesSent(session, heldNotices)
    }
    try {
      const accepted =
        heldNotices.length === 0
          ? session.handle.send(words, stamp)
          : session.handle.send(words, stamp, () => {
              inputAccepted = true
              noteNotices()
            })
      // Observe refusal without adding an await or replacing the original success promise.
      void accepted.catch(restore)
      return {
        accepted,
        noteInputRecorded() {
          inputRecorded = true
          noteNotices()
        },
      }
    } catch (error) {
      restore(error)
      throw error
    }
  }
}
