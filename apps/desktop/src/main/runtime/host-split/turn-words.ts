import type { HostedSession } from './hosted-session'
import type { QueuedMessage } from '../queued-message'
import {
  SAVED_METHODS,
  turnBlockChanges,
  type PromptCollectionPrefix,
  type PromptUpdate,
} from '../turn-block-changes'
import {
  whatThisAppAddsToATurn,
  type OtherConversations,
  OTHER_CONVERSATIONS_SHOWN,
  peerActivityText,
  type WhoWaitsOnIt,
  type AHelperInTheTurn,
  type AQuestionItHasOpen,
  type CurrentWorkInTheTurn,
} from '../what-this-app-adds-to-a-turn'
import { currentRulesIn } from '../conversation-tasks'
import { sha256Hex } from '../../resources/resources'
import { foldProfileName } from '../../../shared/identity'
import { pluginInstructionSection, readPluginInstructions } from '../../plugins/instructions'
import {
  savedMethodLine,
  savedMethodRevisionLine,
  savedMethodsHeading,
  savedMethodsLeftOutNotice,
  savedMethodsRefusalNotice,
} from '../../saved-methods'
import { SUPPORTED_PROVIDERS, type RuntimeEvent, type TurnProvenance } from '@brobot2/runtime'
import { providerKnowledge } from '../../providers/index'
import { errorMessage } from '@brobot2/runtime/wire-values'
import {
  describeConversation,
  type describeConversationForRead,
} from '../../../shared/conversation-address'
import { explicitStopWords } from '../stop-turn'
import {
  theStopEnded,
  theQuestionsAStopEnded,
  type AQuestionAStopEnded,
  type ACallerWithAnId,
  type WhereTheSenderStands,
  type TurnOrigin,
  provenanceOf,
} from '../turn-origin'
import { theStoppedWork } from '../reply-rails'
import { REQUEST_IS_OPEN } from '../../../shared/questions'
import type { ThePieceATurnCarries } from '../message-records'
import type { AgentMessageKind } from '../../../shared/task-contracts'
import { TASK_IS_OPEN } from '../../../shared/work-report-contracts'
// ⚑ **F088 · one piece as a sentence about it names it**, marked with how it ended.
import {
  onePieceAsItStands,
  pieceNumbersOf,
  pieceCalled,
  type WorkThatNamesIt,
} from '../../../shared/piece-called'
import { agentName } from '../../../shared/runtime-ipc'
import type { WorkRow, SessionStore } from '../../db/session-store'
import type { HandedPath } from '../../../shared/attachment-contracts'
import type { SessionSlot } from './session-slot'
import type { ArchivedConversations } from '../../archived-file'
import type { WorkReads } from '../work-reads'
import type { AgentCard } from '../agent-directory'
import type { RuntimeHostDeps } from '../host-dependencies'

/** What TurnWords reaches in RuntimeHost, each read only when called. */
interface TurnWordsHost {
  archived(): ArchivedConversations
  replacedBy(): ReadonlyMap<string, string>
  slots(): ReadonlyMap<string, SessionSlot>
  workReads(): WorkReads
  contextSizeOf(conversation: string): AgentCard['context']
  nameByItsWork(conversation: string): string
  now(): number
  conversationForRead(conversation: string): ReturnType<typeof describeConversationForRead>
  theIdsItStandsFor(sessionId: string): readonly string[]
  currentRulesOf(
    profile: string,
  ): ReturnType<NonNullable<SessionStore['currentOwnInstructionsOf']>> | undefined
  promptStarter(parent: string | null): string | null
  itIsAService(conversation: string): boolean
  whatToCallTheConversation(conversation: string): string
  questionConversation(conversation: string): ReturnType<typeof describeConversation>
  theWorkThatNamesUnder(conversation: string, piece: string | null): WorkThatNamesIt | null
  factsForTheTurnBlock(
    session: HostedSession,
    currentPiece: string | null,
  ): {
    readonly helpers: readonly AHelperInTheTurn[]
    readonly helpersIncomplete: boolean
    readonly questions: readonly AQuestionItHasOpen[] | null
    readonly personWait: string | null
    readonly nobodyWaiting: boolean
    readonly replyQuestionTurn: string | null
    readonly current: CurrentWorkInTheTurn
    readonly openHeldCount: number
  }
}

type TurnWordsDeps = { readonly store: SessionStore } & Pick<
  RuntimeHostDeps,
  'plugins' | 'providerHomePath' | 'readPromptSkills' | 'readSavedMethodsFor'
>

/** The words a turn carries: what this life owes, the facts at hand, what a stop ended, and the stamp. */
export class TurnWords {
  constructor(
    private readonly readDeps: () => TurnWordsDeps,
    private readonly host: TurnWordsHost,
  ) {}

  /** RuntimeHost's wrapped deps, read when used: the leaf is built before RuntimeHost wraps them. */
  private get deps(): TurnWordsDeps {
    return this.readDeps()
  }

  /**
   * 🔴 **D-024 · R1 — the words a turn hands over, with what this life still owes in front of them**
   * — {@link HostedSession.firstTurnLead}, taken by the first turn {@link handToProvider} hands
   * over as words.
   *
   * ⚑ **In front, as its own block under its own header**, the order the prompt has it on the
   * provider that takes it as a system prompt: what this conversation is, then the turn — the
   * sender line still first among the turn's own lines (414). ⚠️ **Taken at the handover** —
   * 🔴 **D-039** and owed again by the `failed` row of a turn its provider refused to begin
   * ({@link deliver}), so that turn does not take it with it.
   */
  withWhatThisLifeOwes(
    session: HostedSession,
    said: string,
    currentPiece: string | null,
    heldNotices: readonly QueuedMessage[],
  ): string {
    // ⚑ …and this app's own block last, after the message ({@link whatThisAppAddsAtItsEnd}).
    const words = `${this.withWhatThisLifeStillOwes(session, said, heldNotices)}

${this.whatThisAppAddsAtItsEnd(session, currentPiece)}`
    // ⚑ **F093 · R2 — the whole text, kept for the turn's row** ({@link HostedSession.wordsJustHandedOver}):
    // both doors that frame words compose their last step here, just before the hand-over.
    session.wordsJustHandedOver = words
    if (session.pendingTurnBlock !== null)
      session.pendingTurnBlock = {
        ...session.pendingTurnBlock,
        words,
      }
    return words
  }

  /** Read current scoped facts, then stage their change markers for successful handover. */
  private whatThisAppAddsAtItsEnd(session: HostedSession, currentPiece: string | null): string {
    const now = this.host.now()
    const aPersonStartedIt = session.aPersonsWordsOpenedIt
    const facts = this.host.factsForTheTurnBlock(session, currentPiece)
    const changed = turnBlockChanges(
      {
        ...facts,
        ...this.profileFactsAtHand(session, now),
        person: aPersonStartedIt,
        conversation: `${this.host.nameByItsWork(session.id)}${
          this.deps.store.conversationTitle(session.id)?.author.kind === 'person'
            ? ' (title set by the person)'
            : ''
        }`,
        now,
      },
      session.turnBlockSnapshot,
    )
    session.pendingTurnBlock = {
      next: changed.next,
      words: '',
    }
    return whatThisAppAddsToATurn({
      now,
      aPersonStartedIt,
      thePersonLastWroteAt: session.aPersonLastWroteAt,
      questions: facts.questions,
      waiting: this.whoWaitsOnItAtHand(session),
      extra: {
        ...changed.extra,
        openHeldCount: facts.openHeldCount,
        currentRules: currentRulesIn(this.deps.store, session.id),
        currentContext: this.host.contextSizeOf(session.id)?.percentUsed ?? null,
        contextOf: (id) => this.host.contextSizeOf(id)?.percentUsed ?? null,
      },
    })
  }

  profilePeers(
    profile: string,
    id: string | null,
  ): OtherConversations & { readonly revision: string } {
    const itself = id === null ? [] : this.host.theIdsItStandsFor(id)
    const others = this.deps.store
      .conversationsOf(profile)
      .filter(
        ({ conversation }) =>
          !itself.includes(conversation) &&
          !this.host.replacedBy().has(conversation) &&
          !this.host.archived().has(conversation),
      )
      .sort((a, b) => b.startedAt - a.startedAt || a.conversation.localeCompare(b.conversation))
    const shown = others.slice(0, OTHER_CONVERSATIONS_SHOWN).map((one) => {
      const { line, title } = this.host.conversationForRead(one.conversation)
      return { id: one.conversation, title, line, lastActiveAt: one.lastActiveAt }
    })
    const more = others.length - shown.length
    const revision = sha256Hex(
      Buffer.from(JSON.stringify([shown.map(({ id, line }) => [id, line]), more])),
    )
    return { shown, more, revision }
  }

  private profileFactsAtHand(session: HostedSession, now: number) {
    const readCollections: PromptCollectionPrefix[] = []
    const profileId = this.host.slots().get(session.id)?.profileId
    if (profileId == null) return {}
    const profile = foldProfileName(profileId)
    const notes = this.deps.store.currentOwnNotesOf(profile)?.current
    const rules = this.host.currentRulesOf(profile)
    const plugins = pluginInstructionSection(readPluginInstructions(this.deps.plugins))
    const starter = this.host.promptStarter(this.host.slots().get(session.id)?.spawnedBy ?? null)
    const roster = this.profilePeers(profile, session.id)
    const peers = peerActivityText(roster)
    const promptUpdates: PromptUpdate[] = [
      {
        key: 'peers',
        revision: roster.revision,
        description: '',
        text: peers || 'There are no other conversations of this profile.',
        at: now,
        untimed: true,
        empty: peers === '',
      },
      {
        key: 'plugins',
        revision: sha256Hex(Buffer.from(plugins ?? '')),
        description: 'Plugin information',
        text: plugins ?? 'There are no plugin instructions.',
        empty: plugins === null,
        at: now,
        observed: true,
      },
      {
        key: 'starter',
        revision: starter ?? '',
        description: 'Who started this conversation',
        text: starter ?? 'A person started this conversation.',
        empty: starter === null,
        at: now,
        observed: true,
      },
    ]
    if (notes !== null && notes !== undefined) {
      promptUpdates.push({
        key: 'notes',
        revision: String(notes.version),
        description: 'Your own notes',
        text: notes.text || 'Your own notes are empty.',
        at: notes.writtenAt,
      })
    }
    if (rules !== null && rules !== undefined) {
      promptUpdates.push({
        key: 'rules',
        revision: String(rules.version),
        description: 'Your own instructions',
        text: rules.text || 'Your own instructions were cleared.',
        at: rules.writtenAt,
      })
    }
    const reading = this.deps.readSavedMethodsFor?.(profile, now)
    const leftOutMethods = reading?.kind === 'read' ? reading.leftOutEntries : undefined
    if (reading !== undefined) {
      const refused = reading.kind === 'refused'
      const text = refused
        ? savedMethodsRefusalNotice(reading.refusal)
        : 'The saved-methods index is available again.'
      promptUpdates.push({
        key: 'methods-availability',
        revision: refused ? reading.refusal.kind : 'available',
        description: SAVED_METHODS,
        text,
        at: now,
        observed: true,
        empty: !refused,
      })
    }
    if (reading !== undefined && reading.kind !== 'refused') {
      readCollections.push('method:')
      const leftOut = savedMethodsLeftOutNotice(reading)
      const omittedEntries = [...(leftOutMethods ?? [])].sort(([a], [b]) => a.localeCompare(b))
      promptUpdates.push({
        key: 'methods-left-out',
        revision:
          leftOut === null ? '' : sha256Hex(Buffer.from(JSON.stringify([leftOut, omittedEntries]))),
        description: SAVED_METHODS,
        text: leftOut ?? 'No saved-method entries are left out.',
        at: now,
        observed: true,
        empty: leftOut === null,
      })
      const methods = reading.kind === 'read' ? reading.methods : []
      for (const method of new Map(methods.map((item) => [item.path, item])).values()) {
        promptUpdates.push({
          key: `method:${method.path}`,
          revision: sha256Hex(
            Buffer.from(JSON.stringify([savedMethodRevisionLine(method), method.modifiedAt])),
          ),
          description: savedMethodsHeading(reading.folder),
          text: savedMethodLine(method),
          at: now,
          observed: true,
          group: true,
        })
      }
    }
    const skills = this.deps.readPromptSkills?.()
    if (skills !== undefined) {
      readCollections.push('skill:')
      for (const skill of skills.entries) {
        promptUpdates.push({
          key: `skill:${skill.id}`,
          revision: skill.revision,
          description: 'Shared skill',
          text: skill.name,
          at: now,
          observed: true,
        })
      }
    }
    const editableMemoryFolders: string[] = []
    for (const provider of SUPPORTED_PROVIDERS) {
      const own = provider === session.provider
      const home = own ? session.providerHome : this.deps.providerHomePath(provider, profileId)
      const memory = providerKnowledge[provider].memory
      editableMemoryFolders.push(...memory.layout.editableFolders(home))
      const entries = memory.listRevisions(home)
      if (entries === null) continue
      const prefix = `memory:${provider}:` as const
      readCollections.push(prefix)
      for (const { id, path, revision } of entries)
        promptUpdates.push({
          key: `${prefix}${id}`,
          revision,
          description: 'Memory changed',
          text: path,
          at: now,
          observed: true,
        })
    }
    return {
      promptUpdates,
      readCollections,
      editableMemoryFolders,
      leftOutMethods,
    }
  }

  /** Read only existing at-hand folds; unknown facts remain null. */
  private whoWaitsOnItAtHand(session: HostedSession): WhoWaitsOnIt | null {
    return this.host.workReads().whoWaitsOnItAtHand(session.id)
  }

  /** ⚑ {@link HostedSession.aPersonLastWroteAt} as a life begins. ⛔ It never throws. */
  whenAPersonLastWroteIn(sessionId: string): number | null {
    try {
      return this.deps.store.whenAPersonLastWrote(sessionId)
    } catch (error) {
      console.warn(
        `runtime host could not read when a person last wrote in ${sessionId}: ${errorMessage(error)}`,
      )
      return null
    }
  }

  /**
   * 🔴 **F093 · R2 — the whole text a hand-over gave the provider, for its turn's row** — `{ sent }`,
   * or nothing when it handed over no words ({@link HostedSession.wordsJustHandedOver}).
   *
   * ⛔ **Taken only for exactly the words it framed** ({@link HostedSession.wordsItWasHandedFor}).
   * The row is published after the adapter's `send` settles, and a door that does not ask the queue
   * first can hand over in between — a hand-over the adapter then refuses has already written its
   * words — so a text framed for other words is another turn's, and the row keeps none rather than
   * the wrong one.
   */
  theWordsHandedOverFor(session: HostedSession, words: readonly string[]): { sent?: string } {
    const sent = session.wordsJustHandedOver
    const framed = session.wordsItWasHandedFor
    if (sent === null || framed.length !== words.length) return {}
    return framed.every((one, at) => one === words[at]) ? { sent } : {}
  }

  private withWhatThisLifeStillOwes(
    session: HostedSession,
    said: string,
    notices: readonly QueuedMessage[],
  ): string {
    let words = this.withWhatItsLastStopEnded(session, said)
    if (notices.length > 0) words = `${notices.map((one) => one.text).join('\n\n')}\n\n${words}`
    const stop = session.explicitStopNotice
    if (stop !== null) {
      session.explicitStopSaid = stop
      const { line } = describeConversation(
        this.deps.store,
        stop.asker,
        this.host.itIsAService(stop.asker),
      )
      const actor = `${this.host.whatToCallTheConversation(stop.asker)}, ${line}`
      words = `${explicitStopWords(stop, actor)}\n\n${words}`
    }
    const lead = session.firstTurnLead
    if (lead === null) return words
    session.firstTurnLead = null

    session.leadJustHandedOver = {
      is: session.firstTurnLeadIs,
      chars: lead.length,
    }
    return `${lead}\n\n${words}`
  }

  /**
   * ⚑ **F084 · a turn's ending, read for what its stop ended** (`endedCommands`), each named by the
   * words of the call that started it — and handed to whoever waits for that ending
   * ({@link interruptAgent}, {@link withWhatItsStopLeft}). ⚑ The last turn's, for the giver's notice
   * ({@link HostedSession.lastStopEnded}); and owed to the next turn that takes words, once
   * ({@link HostedSession.stopEndedUntold}).
   */
  takeWhatItsStopEnded(
    session: HostedSession,
    event: Extract<RuntimeEvent, { type: 'turn' }>,
  ): void {
    const ended = (event.endedCommands ?? []).map(
      (id) => session.toolCallsNamed.get(id)?.text ?? id,
    )
    session.lastStopEnded = ended
    // ⚑ What the turn's words said is told — unless this app ended it `failed`: its provider may
    // never have begun it (D-039), so they are said again.
    if (event.state !== 'failed' || event.wordOf !== 'this-app') {
      session.stopEndedUntold.splice(0, session.stopEndedSaid)
      session.questionsAStopEndedUntold.splice(0, session.questionsAStopEndedSaid)
      if (session.explicitStopSaid === session.explicitStopNotice) session.explicitStopNotice = null
    }
    session.explicitStopSaid = null
    if (session.explicitStopNotice?.interrupted === null) {
      session.explicitStopNotice = {
        ...session.explicitStopNotice,
        interrupted: event.state === 'interrupted',
      }
    }
    session.stopEndedSaid = 0
    session.questionsAStopEndedSaid = 0
    session.stopEndedUntold.push(...ended)
    for (const waiting of session.whenATurnEnds.splice(0)) waiting(ended)
  }

  /**
   * ⚑ **F084** — the words, with what its stops ended in front. ⚑ Taken off once the turn that said
   * them ends ({@link takeWhatItsStopEnded}), so words composed again say them again.
   */
  private withWhatItsLastStopEnded(session: HostedSession, said: string): string {
    const words = this.withTheQuestionsAStopEnded(session, said)
    const names = session.stopEndedUntold
    session.stopEndedSaid = names.length
    if (names.length === 0) return words
    return `${theStopEnded(theStoppedWork(names), names.length)}\n\n${words}`
  }

  /** The words, with the questions of its own that stops ended in front — said once, as above. */
  private withTheQuestionsAStopEnded(session: HostedSession, words: string): string {
    const ended = session.questionsAStopEndedUntold
    session.questionsAStopEndedSaid = ended.length
    return ended.length === 0 ? words : `${theQuestionsAStopEnded(ended)}\n\n${words}`
  }

  /**
   * ⚑ **What a life that continues a recording still owes its conversation about its questions**:
   * the ones of its own that the stop of its last turn ended, when no turn has run since — read off
   * its ledger, so the line outlives a stop or a restart before its next turn. ⚑ Which questions is
   * read off the stopped turn's own rows, never off their times. ⚠️ A turn that ran since would
   * have said them. ⚠️ **A limit:** a turn of this app's words that its provider never began also
   * counts as a turn since, so a restart after one owes nothing, though the line was never taken.
   * ⛔ It never throws — it runs as a life registers.
   */
  theQuestionsTheStopOfItsLastTurnEnded(sessionId: string): AQuestionAStopEnded[] {
    try {
      const last = this.deps.store.lastEndedTurn(sessionId)
      if (last === null) return []
      if (last.how !== 'it-was-stopped' && last.how !== 'it-was-stopped-and-it-faulted') return []
      const ended = this.deps.store.requestsItsLastEndedTurnInterrupted(sessionId)
      if (ended.length === 0) return []
      // ⛔ Never one that is open now: an id routed again after its ending names an open question.
      const openNow = new Set(
        this.deps.store
          .routedRequestsOf(sessionId)
          .filter((request) => REQUEST_IS_OPEN[request.state])
          .map((request) => request.requestId),
      )
      const raised = this.deps.store.questionsRaisedIn(sessionId)
      return ended.flatMap((requestId): AQuestionAStopEnded[] => {
        if (openNow.has(requestId)) return []
        const asked = raised.get(requestId)
        return asked?.raisedBy === 'this-app' ? [{ id: requestId, prompt: asked.prompt }] : []
      })
    } catch (error) {
      console.warn(
        `runtime host could not read which questions the stop of ${sessionId}'s last turn ended: ${errorMessage(error)}`,
      )
      return []
    }
  }

  /**
   * 🔴 **D-011 · where an agent sender stands to the conversation it is speaking to** — see
   * {@link WhereTheSenderStands}. ⚑ Asked at the hand-over, so a held message says what is true
   * when it goes; ⛔ read off the pieces the RECEIVER holds (their giver), which only this app
   * writes — the sender and every conversation it stands for (R10). ⚠️ The name is
   * {@link agentName} over the roster — {@link stampFor}'s, so the sentence and the stamp name one
   * sender one way.
   */
  whereTheSenderStands(
    sender: ACallerWithAnId,
    receiver: string,
    /**
     * ⚑ The piece THESE words give, which has no row yet on the idle branch, or give a new brief —
     * see `handsYou`.
     */
    handing: ThePieceATurnCarries | null,
    /** ⚑ **F033** — the piece these words drive, when they name one: see `handToProvider`. */
    drives: string | null,
    /** 🔴 **F088** — the piece an agent's note or follow-up names: see `handToProvider`. */
    names: string | null,
    says: AgentMessageKind | undefined,
  ): WhereTheSenderStands {
    const giver = new Set(this.host.theIdsItStandsFor(sender.caller))
    // ⚑ **In the order they were given** — the fold's own order, which is the ledger's.
    const gave = this.deps.store
      .piecesOwnedBy(receiver)
      .filter((one) => one.giver !== null && giver.has(one.giver) && one.piece !== handing?.piece)
    const open = gave.filter((one) => TASK_IS_OPEN[one.state])
    // ⚑ **F033 · the piece these words are about, for naming their sender** — the one they hand over,
    // read by the piece it hangs under (a give's own row is written once its brief is delivered or
    // held, after these words are composed); else the one they drive; else the newest open piece
    // the sender gave this one. ⚠️ A helper's words to its giver about its own piece drive the
    // giver's piece above it, where the helper holds nothing: it goes by its name now — as the
    // readers of a turn already written name it, from the piece it drove. 🔴 **F088 · the piece they
    // name is said in a sentence of its own** ({@link WhereTheSenderStands.about}).
    const handedUnder = handing === null ? null : pieceNumbersOf(handing.label)
    const about =
      handedUnder !== null && handedUnder.length > 1
        ? (this.deps.store.workByLabel(pieceCalled(handedUnder.slice(0, -1)))?.piece ?? null)
        : (drives ?? open.at(-1)?.piece ?? null)
    const messageSender =
      says === undefined
        ? undefined
        : {
            ...this.host.questionConversation(sender.caller),
            receiverLine: this.host.questionConversation(receiver).line,
          }
    return {
      ...(messageSender === undefined ? {} : { messageSender }),
      name:
        sender.profile === null
          ? null
          : agentName(sender.profile, this.deps.store.agentIdentities()),
      handsYou:
        handing === null ? null : { label: handing.label, title: handing.title, as: handing.as },
      openWorkItGaveYou: open.map((one) => one.label),
      gaveYouWorkThatIsClosed: open.length < gave.length,
      // ⚑ **D-016 · commit 7 · R3 — the piece that names the sender**, the address an answer goes
      // back to — ⚑ F033 · its root, else its own piece on the chain of the one these words are
      // about (the piece it gave it from), never whatever else it holds now; what names it now
      // when they are about none.
      named: this.host.theWorkThatNamesUnder(sender.caller, about),
      // 🔴 **F088 · the piece they name, as it stands now** — said in its own sentence.
      about: names === null ? null : this.onePieceAsItStandsNow(names),
    }
  }

  /**
   * 🔴 **F088 · a piece, as a sentence about it names it now** — its label, the title it stands under
   * now, and how it ended once it has ({@link onePieceAsItStands}): a root by its own title, never
   * ended. `null` for an id no row has. ⚑ Read when the words go, so a held message says what is true
   * then. ⚠️ A piece whose opening row its owner's record cannot read goes by its row's title, with no
   * word on how it stands. ⛔ **A name is never a door** (D-017 · R8): a read that throws names the
   * piece by its row alone, or says nothing of it, and the words go.
   */
  onePieceAsItStandsNow(piece: string): WorkThatNamesIt | null {
    let row: WorkRow | null = null
    try {
      row = this.deps.store.workById(piece)
      if (row === null) return null
      if (row.parent === null) {
        return { label: row.label, title: this.deps.store.rootLines(row.piece).title }
      }
      const owner = row.owner
      const folded = this.deps.store.piecesOwnedBy(owner).find((one) => one.piece === piece)
      return folded === undefined
        ? { label: row.label, title: row.title }
        : onePieceAsItStands(folded)
    } catch (error) {
      console.warn(`runtime host could not read how ${piece} stands: ${errorMessage(error)}`)
      return row === null ? null : { label: row.label, title: row.title }
    }
  }

  /**
   * ⚑ **{@link provenanceOf} with this host's naming function** (662) — the ONE derivation a
   * `handle.send` may take its second argument from.
   *
   * ⚠️ **The name is {@link agentName} over the roster**, which is how {@link whatToCallTheConversation}
   * and the AGENTS rail name one identity, so the three cannot drift apart. ⛔ **Asked only for the
   * arm that has an identity**: a person's turn and BroBot's own sentences read nothing, and an
   * agent's turn costs one `agentIdentities()` read. That read comes before the words leave, so a
   * failed read refuses a send that has not happened (`650` F5's ordering).
   */
  stampFor(origin: TurnOrigin | null, handed: readonly HandedPath[]): TurnProvenance | undefined {
    return provenanceOf(
      origin,
      (profile) => agentName(profile, this.deps.store.agentIdentities()),
      handed,
    )
  }
}
