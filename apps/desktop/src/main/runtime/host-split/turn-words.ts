import type { HostedSession } from './hosted-session'
import type { QueuedMessage } from '../queued-message'
import {
  SAVED_METHODS,
  PROMPT_SKILL_PREFIX,
  notePromptUpdate,
  pluginPromptUpdate,
  skillPromptUpdate,
  turnBlockChanges,
  type PromptCollectionPrefix,
  type PromptUpdate,
} from '../turn-block-changes'
import {
  whatThisAppAddsToATurn,
  type OtherConversations,
  OTHER_CONVERSATIONS_SHOWN,
  peerActivityText,
} from '../what-this-app-adds-to-a-turn'
import { currentRulesIn } from '../conversation-tasks'
import { sha256Hex } from '../../resources/resources'
import { foldProfileName } from '../../../shared/identity'
import { ownNotesPage } from '../../../shared/own-note-entries'
import { pluginInstructionSection, readPluginInstructions } from '../../plugins/instructions'
import {
  savedMethodLine,
  savedMethodRevisionLine,
  savedMethodsHeading,
  savedMethodsLeftOutNotice,
  savedMethodsRefusalNotice,
} from '../../saved-methods'
import { SUPPORTED_PROVIDERS, type RuntimeEvent, type TurnProvenance } from '@brobot2/runtime'
import { onAServer } from '@brobot2/shared'
import { providerKnowledge } from '../../providers/index'
import { errorMessage } from '@brobot2/runtime/wire-values'
import {
  describeConversation,
  type describeConversationForRead,
} from '../../../shared/conversation-address'
import { explicitStopWords } from '../stop-turn'
import { withAgentsLinesMarked, type WordsPutTogether } from '../agents-words'
import {
  theStopEnded,
  theQuestionsAStopEnded,
  type AQuestionAStopEnded,
  type ACallerWithAnId,
  type WhereTheSenderStands,
  type TurnOrigin,
  provenanceOf,
  NOBODY_ANSWERED,
} from '../turn-origin'
import { theStoppedWork } from '../reply-rails'
import type { ThePieceATurnCarries } from '../message-records'
import type { AgentMessageKind } from '../../../shared/task-contracts'
import { TASK_IS_OPEN } from '../../../shared/work-report-contracts'
import {
  onePieceAsItStands,
  pieceNumbersOf,
  pieceCalled,
  type WorkThatNamesIt,
} from '../../../shared/piece-called'
import { agentName } from '../../../shared/runtime-ipc'
import {
  pieceAsItsOwnerHoldsIt,
  questionsItsLastStopEnded,
  type WorkRow,
  type SessionStore,
} from '../../db/session-store'
import type { HandedPath } from '../../../shared/attachment-contracts'
import type { SessionSlot } from './session-slot'
import type { ArchivedConversations } from '../../archived-file'
import type { TheAssistant } from '../the-assistant'
import type { WorkReads, TurnBlockFacts } from '../work-reads'
import type { AgentCard } from '../agent-directory'
import type { RuntimeHostDeps } from '../host-dependencies'
import type { DueReminder, ScheduledWorkRow } from '../../../shared/scheduled-work-contract'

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
  upcomingScheduledWork(conversation: string): readonly ScheduledWorkRow[]
  dueReminders(conversation: string): readonly DueReminder[]
  onScreenFor(conversation: string): string | null
  isTheAssistant(conversation: string): boolean
  whatACutTurnPassedOn(conversation: string): string | null
  itsTurnEnded: TheAssistant['itsTurnEnded']
  questionConversation(conversation: string): ReturnType<typeof describeConversation>
  theWorkThatNamesUnder(conversation: string, piece: string | null): WorkThatNamesIt | null
}

type TurnWordsDeps = { readonly store: SessionStore } & Pick<
  RuntimeHostDeps,
  'plugins' | 'providerHomePath' | 'readPromptSkills'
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

  withWhatThisLifeOwes(
    session: HostedSession,
    said: string,
    heldNotices: readonly QueuedMessage[],
    facts: TurnBlockFacts,
  ): string {
    const words = `${this.withWhatThisLifeStillOwes(session, said, heldNotices)}

${this.whatThisAppAddsAtItsEnd(session, facts)}`
    session.wordsJustHandedOver = words
    if (session.pendingTurnBlock !== null)
      session.pendingTurnBlock = {
        ...session.pendingTurnBlock,
        words,
      }
    return words
  }

  /** Read current scoped facts, then stage their change markers for successful handover. */
  private whatThisAppAddsAtItsEnd(session: HostedSession, facts: TurnBlockFacts): string {
    const now = this.host.now()
    const aPersonStartedIt = session.aPersonsWordsOpenedIt
    const onScreen = aPersonStartedIt ? this.host.onScreenFor(session.id) : null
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
        dueReminders: this.host.dueReminders(session.id),
      },
      session.turnBlockSnapshot,
    )
    session.pendingTurnBlock = {
      next: changed.next,
      words: '',
      onScreen,
    }
    return whatThisAppAddsToATurn({
      now,
      aPersonStartedIt,
      thePersonLastWroteAt: session.aPersonLastWroteAt,
      questions: facts.questions,
      waiting:
        facts.waiting === undefined
          ? this.host.workReads().whoWaitsOnIt(session.id)
          : facts.waiting,
      extra: {
        ...changed.extra,
        onScreen,
        openHeldCount: facts.openHeldCount,
        currentRules: currentRulesIn(this.deps.store, session.id),
        currentContext: this.host.contextSizeOf(session.id)?.percentUsed ?? null,
        scheduledWork: this.host.upcomingScheduledWork(session.id),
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
    const notes = this.deps.store.currentOwnNotesOf(profile)?.notes
    const rules = this.host.currentRulesOf(profile)
    const itsOnAServer = onAServer(session.connection)
    const plugins = pluginInstructionSection(
      readPluginInstructions(this.deps.plugins),
      itsOnAServer,
    )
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
        ...pluginPromptUpdate(plugins),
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
    // A removed note stays here, so a conversation that knew it is told it went away.
    for (const note of notes ?? []) {
      promptUpdates.push({
        ...notePromptUpdate(note),
        description: `Your own note “${note.title}”`,
        // Quoted as the launch quotes it, so the note's own headings and fences stay inside it.
        text:
          note.text === null
            ? 'This note was removed.'
            : note.text === ''
              ? 'This note has no text.'
              : ownNotesPage([{ title: note.title, text: note.text }]),
        at: note.writtenAt,
        empty: note.text === null,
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
    const reading = session.readSavedMethods(profile, now)
    const leftOutFiles = (reading?.kind === 'read' ? reading.leftOutFiles : undefined) ?? []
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
        at: reading.readAt,
        observed: true,
        empty: !refused,
      })
    }
    if (reading !== undefined && reading.kind !== 'refused') {
      readCollections.push('method:')
      const leftOut = savedMethodsLeftOutNotice(reading)
      const omittedEntries = [...leftOutFiles].sort(([a], [b]) => a.localeCompare(b))
      promptUpdates.push({
        key: 'methods-left-out',
        revision:
          leftOut === null ? '' : sha256Hex(Buffer.from(JSON.stringify([leftOut, omittedEntries]))),
        description: SAVED_METHODS,
        text: leftOut ?? 'No saved-method entries are left out.',
        at: reading.readAt,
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
          at: reading.readAt,
          observed: true,
          group: true,
        })
      }
    }
    // This computer's shared skills and memory folders are not on a server.
    const skills = itsOnAServer ? undefined : this.deps.readPromptSkills?.()
    if (skills !== undefined) {
      readCollections.push(PROMPT_SKILL_PREFIX)
      for (const skill of skills.entries) {
        promptUpdates.push({
          ...skillPromptUpdate(skill),
          description: 'Shared skill',
          text: skill.name,
          at: now,
          observed: true,
        })
      }
    }
    const editableMemoryFolders: string[] = []
    for (const provider of itsOnAServer ? [] : SUPPORTED_PROVIDERS) {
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
      leftOutMethods: new Set(leftOutFiles.map(([path]) => path)),
    }
  }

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

  theWordsHandedOverFor(session: HostedSession, words: readonly string[]): { sent?: string } {
    const sent = session.wordsJustHandedOver
    const framed = session.wordsItWasHandedFor
    if (sent === null || framed.length !== words.length) return {}
    return framed.every((one, at) => one === words[at]) ? { sent } : {}
  }

  /** Words as that conversation's model reads them: the assistant sees which lines are an agent's. */
  asItReads(conversation: string, words: WordsPutTogether): string {
    return this.host.isTheAssistant(conversation) ? withAgentsLinesMarked(words) : words.text
  }

  private withWhatThisLifeStillOwes(
    session: HostedSession,
    said: string,
    notices: readonly QueuedMessage[],
  ): string {
    let words = this.withWhatItsLastStopEnded(session, said)
    const passedOn = this.host.whatACutTurnPassedOn(session.id)
    if (passedOn !== null) words = `${passedOn}\n\n${words}`
    if (session.askedAtTheClose) {
      session.askedAtTheCloseSaid = true
      words = `${NOBODY_ANSWERED[session.askedAtTheClose]}\n\n${words}`
    }
    if (notices.length > 0)
      words = `${notices
        .map(({ text, authorship: { agentsWords: agents = [] } }) =>
          this.asItReads(session.id, { text, agents }),
        )
        .join('\n\n')}\n\n${words}`
    const stop = session.explicitStopNotice
    if (stop !== null) {
      session.explicitStopSaid = stop
      const { line } = describeConversation(
        this.deps.store,
        stop.asker,
        this.host.itIsAService(stop.asker),
      )
      const actor = `${this.host.whatToCallTheConversation(stop.asker)}, ${line}`
      words = `${this.asItReads(session.id, explicitStopWords(stop, actor))}\n\n${words}`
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

  takeWhatItsStopEnded(
    session: HostedSession,
    event: Extract<RuntimeEvent, { type: 'turn' }>,
  ): void {
    const ended = (event.endedCommands ?? []).map(
      (id) => session.toolCallsNamed.get(id)?.text ?? id,
    )
    session.lastStopEnded = ended
    this.host.itsTurnEnded(session.id, event)
    if (event.state !== 'failed' || event.wordOf !== 'this-app') {
      session.stopEndedUntold.splice(0, session.stopEndedSaid)
      session.questionsAStopEndedUntold.splice(0, session.questionsAStopEndedSaid)
      if (session.askedAtTheCloseSaid) session.askedAtTheClose = null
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
    session.askedAtTheCloseSaid = false
    session.stopEndedUntold.push(...ended)
    for (const waiting of session.whenATurnEnds.splice(0)) waiting(ended)
  }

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

  theQuestionsTheStopOfItsLastTurnEnded(sessionId: string): AQuestionAStopEnded[] {
    try {
      return questionsItsLastStopEnded(this.deps.store, sessionId)
    } catch (error) {
      console.warn(
        `runtime host could not read which questions the stop of ${sessionId}'s last turn ended: ${errorMessage(error)}`,
      )
      return []
    }
  }

  whereTheSenderStands(
    sender: ACallerWithAnId,
    receiver: string,
    handing: ThePieceATurnCarries | null,
    drives: string | null,
    names: string | null,
    says: AgentMessageKind | undefined,
  ): WhereTheSenderStands {
    const giver = new Set(this.host.theIdsItStandsFor(sender.caller))
    const gave = this.deps.store
      .piecesOwnedBy(receiver)
      .filter((one) => one.giver !== null && giver.has(one.giver) && one.piece !== handing?.piece)
    const open = gave.filter((one) => TASK_IS_OPEN[one.state])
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
      receiverIsTheAssistant: this.host.isTheAssistant(receiver),
      name:
        sender.profile === null
          ? null
          : agentName(sender.profile, this.deps.store.agentIdentities()),
      handsYou:
        handing === null ? null : { label: handing.label, title: handing.title, as: handing.as },
      openWorkItGaveYou: open.map((one) => one.label),
      gaveYouWorkThatIsClosed: open.length < gave.length,
      named: this.host.theWorkThatNamesUnder(sender.caller, about),
      about: names === null ? null : this.onePieceAsItStandsNow(names),
    }
  }

  onePieceAsItStandsNow(piece: string): WorkThatNamesIt | null {
    let row: WorkRow | null = null
    try {
      const read = pieceAsItsOwnerHoldsIt(this.deps.store, piece)
      row = read.row
      if (read.failed) throw read.failed.error
      if (row === null) return null
      if (row.parent === null) return { label: row.label, title: read.rootTitle ?? null }
      return read.held === undefined
        ? { label: row.label, title: row.title }
        : onePieceAsItStands(read.held)
    } catch (error) {
      console.warn(`runtime host could not read how ${piece} stands: ${errorMessage(error)}`)
      return row === null ? null : { label: row.label, title: row.title }
    }
  }

  stampFor(origin: TurnOrigin | null, handed: readonly HandedPath[]): TurnProvenance | undefined {
    return provenanceOf(
      origin,
      (profile) => agentName(profile, this.deps.store.agentIdentities()),
      handed,
    )
  }
}
