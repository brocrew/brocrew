import type { TurnBlockFacts } from '../work-reads'
import {
  countedUntilTaken,
  type HostedSession,
  type ProviderHandover,
  type WhoseTurnItIs,
} from './hosted-session'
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
  type WhatThisTurnHasSaid,
} from '../turn-origin'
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
  type SessionHandle,
  type TurnProvenance,
  StoppedBeforeSend,
} from '@brobot2/runtime'
import { messageNamingThePiece } from '../reply-rails'
import { anAgents, type WordsPutTogether } from '../agents-words'
import { messageWithHandedPaths } from '../handed-path'
import type { MoveOrigin } from '../../../shared/move-contracts'
import { pieceLine, type WorkThatNamesIt } from '../../../shared/piece-called'
import { errorMessage } from '@brobot2/runtime/wire-values'
import { movedHereLine } from '../../../shared/move-request'
import { conversationLink } from '../../../shared/links'
import { whatTheThreadHolds, leadRowsFrom, theLeadOwed } from '../codex-lead'
import type { WhatALaunchGave } from '../../../shared/what-this-agent-was-given'
import type { ThreadLeadRow, SessionStore } from '../../db/session-store'
import type { QueuedMessage } from '../queued-message'
import type { SessionSlot } from './session-slot'
import type { AgentMessageKind } from '../../../shared/task-contracts'
import type { RowsUnread } from '../../../shared/rows-unread'
import type { CompactionRequests } from './compaction-requests'
import type { ConversationInspection } from './conversation-inspection'
import type { TurnWords } from './turn-words'

/** Card 103 · a turn's words as both provider doors hand them over, with what rode in front. */
interface AnOrdinaryInput {
  readonly words: string
  readonly lead: string | null
  readonly is: LeadInFront['is']
  readonly heldNotices: readonly QueuedMessage[]
}

/** What TurnHandover reaches in RuntimeHost, each read only when called. */
interface TurnHandoverHost {
  slots(): ReadonlyMap<string, SessionSlot>
  stateMayHaveMoved(conversation: string): void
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
  readThreadLeads: ConversationInspection['readThreadLeads']
  requestNativeCompaction: CompactionRequests['requestNativeCompaction']
  stampFor(origin: TurnOrigin | null, handed: readonly HandedPath[]): TurnProvenance | undefined
  theWorkFoldersFor(session: HostedSession, carrying: readonly ThePieceATurnCarries[]): string[]
  /** What the next turn says first about the last one, if that was cut off and nobody told it. */
  howItsTurnWasCut(session: HostedSession): string | null
  asItReads: TurnWords['asItReads']
  whereTheSenderStands: TurnWords['whereTheSenderStands']
  withWhatThisLifeOwes: TurnWords['withWhatThisLifeOwes']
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

  /** Sends one input, counted until its provider has taken or refused it. */
  private send(
    session: HostedSession,
    ...input: Parameters<SessionHandle['send']>
  ): ReturnType<SessionHandle['send']> {
    return countedUntilTaken(session, session.handle.send(...input), (moved) =>
      this.host.stateMayHaveMoved(moved),
    )
  }

  /** Has the program go on with its cut turn, with no words. */
  carryOn(session: HostedSession): Promise<void> {
    return countedUntilTaken(session, session.handle.carryOn!(), (moved) =>
      this.host.stateMayHaveMoved(moved),
    )
  }

  sendTheAppsWords(session: HostedSession, text: string): Promise<void> {
    return this.send(session, text, this.host.stampFor(null, []))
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

  currentPieceFor(
    messages: readonly {
      readonly queued: Pick<QueuedMessage, 'drives'>
      readonly handing: Pick<ThePieceATurnCarries, 'piece'> | null
    }[],
  ): string | null {
    const named = new Set(
      messages.map(({ queued, handing }) => queued.drives ?? handing?.piece ?? null),
    )
    return named.size === 1 ? [...named][0]! : null
  }

  private specialInput(session: HostedSession, text: string, from: TurnOrigin | null) {
    const compaction = aPersonsCompaction(text, from)
    return {
      compaction,
      command:
        compaction === null
          ? aPersonsCommand(text, from, session.commands, PROVIDER_COMMAND_PREFIX[session.provider])
          : null,
    }
  }

  needsTurnBlock(session: HostedSession, text: string, from: TurnOrigin | null): boolean {
    const { compaction, command } = this.specialInput(session, text, from)
    return compaction === null && command === null
  }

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
    drives: string | null,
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
      'attribution' | 'work' | 'relayedFrom' | 'appNotice' | 'movedFrom' | 'says' | 'agentsWords'
    >,
    /** Set when somebody asked for this conversation's running turn to be stopped to read these words now. */
    interrupting?: AStopAskedFor,
    onWaitingToSend?: Parameters<SessionHandle['send']>[3],
    turnBlock?: TurnBlockFacts,
  ): ProviderHandover {
    session.aPersonsWordsOpenedIt = from?.who === 'a-person'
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
    session.wordsJustHandedOver = null
    session.wordsItWasHandedFor = [text]
    session.leadJustHandedOver = null
    const { compaction, command } = this.specialInput(session, text, from)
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
    if (command !== null) {
      if (handed.length > 0) throw new ACommandTakesNoAttachments(command.word, command.listed)
      session.wordsJustHandedOver = text
      session.handle.setWorkFolders(this.host.theWorkFoldersFor(session, []))
      const kept = this.host.aTurnIsHandedOver(session, whose, askedForTheStop)
      try {
        const stamp = this.host.stampFor(from, handed)
        return {
          accepted: onWaitingToSend
            ? this.send(session, text, stamp, undefined, onWaitingToSend)
            : this.send(session, text, stamp),
        }
      } catch (error) {
        session.itsTurnIs = kept
        throw error
      }
    }
    const framed = this.frameOneMessage(session, {
      words: this.withWhereItWasMovedFrom(text, authorship.movedFrom),
      paths: handed,
      origin: from,
      handing,
      drives,
      about,
      says: authorship.says,
      agentsWords: authorship.agentsWords,
      interrupting,
    })
    const input = this.theInputFor(session, framed, [authorship], turnBlock)
    session.handle.setWorkFolders(
      this.host.theWorkFoldersFor(session, handing === null ? [] : [handing]),
    )
    const kept = this.host.aTurnIsHandedOver(session, whose, askedForTheStop)
    try {
      return this.sendOrdinaryInput(
        session,
        input,
        this.host.stampFor(from, handed),
        onWaitingToSend,
      )
    } catch (error) {
      session.itsTurnIs = kept
      throw error
    }
  }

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

  handTogetherToProvider(
    session: HostedSession,
    messages: readonly OneMessageOfATurn[],
    turnBlock: TurnBlockFacts,
  ): ProviderHandover {
    session.aPersonsWordsOpenedIt = messages.some(({ queued }) => queued.origin?.who === 'a-person')
    session.wordsItWasHandedFor = messages.map(({ words }) => words)
    session.leadJustHandedOver = null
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
            agentsWords: queued.authorship.agentsWords,
            interrupting: queued.interrupting,
          },
          soFar,
        ),
        theAppWroteIt: queued.origin === undefined,
      })),
    )
    session.handle.setWorkFolders(
      this.host.theWorkFoldersFor(
        session,
        messages.flatMap(({ handing }) => (handing === null ? [] : [handing])),
      ),
    )
    const nothingRuns = session.handle.status() === 'idle'
    const input = this.theInputFor(
      session,
      turn,
      messages.map(({ queued }) => queued.authorship),
      turnBlock,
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
      readonly agentsWords: UserTurnEvent['agentsWords']
      readonly interrupting: AStopAskedFor | undefined
    },
    soFar?: WhatThisTurnHasSaid,
  ): string {
    const { origin, words: text, agentsWords } = message
    const byAnAgent = origin?.who === 'a-caller-with-an-id' && origin.caller !== session.id
    const itReads = (words: WordsPutTogether) => this.host.asItReads(session.id, words)
    const words = itReads({ text, agents: agentsWords ?? (byAnAgent ? anAgents(text).agents : []) })
    return messageNamingThePiece(
      messageNamingItsSender(
        messageWithHandedPaths(words, this.asTheProviderReadsThem(session, message.paths)),
        origin,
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
      (condition) => (byAnAgent ? itReads(anAgents(condition)) : condition),
    )
  }

  /** On a server, the copies there: a path of this Mac is never in the words its program reads. */
  private asTheProviderReadsThem(
    session: HostedSession,
    paths: readonly HandedPath[],
  ): readonly HandedPath[] {
    const onTheServer = session.handedOnTheServer
    if (onTheServer === undefined) return paths
    return paths.map((one) => ({ ...one, path: onTheServer.pathOf(one.path), outsideCwd: true }))
  }

  private stampForATurnOf(messages: readonly OneMessageOfATurn[]): TurnProvenance | undefined {
    return theStampOfSeveral(
      messages.map(({ queued, handed }) => this.host.stampFor(queued.origin ?? null, handed.paths)),
    )
  }

  async theLeadsItsThreadHolds(
    sessionId: string,
    placement: WhatALaunchGave['placement'] | null,
    ordinal: number,
  ): Promise<ReturnType<typeof whatTheThreadHolds>['carried'] | null> {
    const rows = this.deps.store.threadLeadRows
    if (placement !== 'first-message' || rows === undefined) return null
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
    launchGave: WhatALaunchGave | null,
    reopenedThreadLeads: readonly ThreadLeadRow[] | null,
  ): { leadOwed?: { readonly text: string; readonly is: LeadInFront['is'] } | null } {
    const composed = launchGave?.thisConversation ?? null
    const rows = this.deps.store.threadLeadRows
    // The reopening launch's own placement decides, as it composed its lead.
    if (launchGave?.placement !== 'first-message' || composed === null || rows === undefined)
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

  private theInputFor(
    session: HostedSession,
    said: string,
    inputs: readonly Pick<QueuedMessage['authorship'], 'appNotice'>[],
    turnBlock: TurnBlockFacts | undefined,
  ): AnOrdinaryInput {
    if (turnBlock === undefined) throw new Error('turn block was not prepared')
    const lead = session.firstTurnLead
    const is = session.firstTurnLeadIs
    const heldNotices = noticesThatRideThisInput(session.noticesForItsNextInput, inputs)
    const cut = inputs.some(({ appNotice }) => appNotice === 'a-turn-the-app-cut')
      ? null
      : this.host.howItsTurnWasCut(session)
    const words = this.host.withWhatThisLifeOwes(
      session,
      cut === null ? said : `${cut}\n\n${said}`,
      heldNotices,
      turnBlock,
    )
    return { words, lead, is, heldNotices }
  }

  /** Keep the adapter's own send promise and tie the notice receipt to this input. */
  private sendOrdinaryInput(
    session: HostedSession,
    input: AnOrdinaryInput,
    stamp: TurnProvenance | undefined,
    onWaitingToSend?: Parameters<SessionHandle['send']>[3],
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
      const onInputAccepted =
        heldNotices.length > 0
          ? () => {
              inputAccepted = true
              noteNotices()
            }
          : undefined
      const accepted = onWaitingToSend
        ? this.send(session, words, stamp, onInputAccepted, onWaitingToSend)
        : onInputAccepted
          ? this.send(session, words, stamp, onInputAccepted)
          : this.send(session, words, stamp)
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
