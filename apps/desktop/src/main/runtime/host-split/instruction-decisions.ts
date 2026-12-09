import type { AnswerAck } from '../../../shared/runtime-ipc'
import type {
  InstructionProposedEvent,
  InstructionChangedEvent,
  InstructionSettledEvent,
} from '../../../shared/conversation-events'
import {
  OWN_INSTRUCTIONS_CHARS,
  type AgentInstructionsReading,
  type InstructionEnding,
  type OwnInstructionsVersion,
  type RulesAuthor,
} from '../../../shared/own-instructions'
import {
  ownNotesWriteFits,
  OWN_NOTES_BASELINE_PROBLEM,
  OWN_NOTES_STALE_PROBLEM,
  OWN_NOTES_SAVE_PROBLEM,
  OWN_NOTES_WRITE_CALLER_PROBLEM,
  OWN_NOTES_READ_CALLER_PROBLEM,
  type OwnNoteWrite,
  type OwnNotesWrite,
  OWN_NOTES_TOO_LONG_PROBLEM,
  ownNotesTextFits,
  OWN_NOTE_MISSING_PROBLEM,
  type OwnNotesReading,
  type OwnNotesReceipt,
  type AgentOwnNotesReading,
} from '../../../shared/own-notes'
import { ownNoteChanges, splitOwnNotes, withOwnNote } from '../../../shared/own-note-entries'
import type {
  AgentRulesReading,
  AgentRulesReceipt,
  AgentRulesWrite,
  RulesBaseline,
} from '../../../shared/agent-rules'
import { THE_APP_DID_IT, type ActedBy } from '../../../shared/who-did-it'
import type { IdentityCreator } from '../../../shared/agent-identity-contracts'
import type { OwnInstructionsCommit } from '../../db/agent-knowledge-history'
import type { SessionStore } from '../../db/session-store'
import type { AgentNotes, AgentRulesBook } from '../../database/agents'
import { foldProfileName } from '../../../shared/identity'
import { newInstructionAskId } from '../../ids'
import { whoDidIt, type Caller } from '../conversation-caller'
import { ANSWERED_FIRST } from './server-requests'
import type {
  AgentOwnNotesOutcome,
  AgentRulesOutcome,
  ProposeRulesOutcome,
} from './host-command-contracts'

/** Shows a row once the write that recorded it is kept. */
type ShowOnceKept = () => void

const NOTHING_TO_SHOW: ShowOnceKept = () => {}

/** An approval whose request was answered after it was found waiting: nothing of it is kept. */
class AnsweredFirst extends Error {}

/** Records one request's ending in the write under way; false when it no longer waits. */
type EndAsk = (askId: string, ending: InstructionEnding, by: ActedBy) => boolean

interface InstructionDecisionOperations {
  store(): Pick<
    SessionStore,
    | 'instructionAsksWaiting'
    | 'ownInstructionsOf'
    | 'settleInstructionAsk'
    | 'currentOwnNotesOf'
    | 'writeOwnNotes'
    | 'ownNotesOf'
    | 'ownNotesUnread'
    | 'undoOwnNotes'
    | 'agentIdentityOf'
    | 'instructionUnread'
    | 'atomically'
  >
  rules(): AgentRulesBook
  readCurrentAgentRules: SessionStore['readCurrentAgentRules']
  writeDirectAgentRules: SessionStore['writeDirectAgentRules']
  notes(): Pick<
    AgentNotes,
    'currentOwnNotesOf' | 'writeOwnNotes' | 'undoOwnNotes' | 'ownNotesOf' | 'markOwnNotesSeen'
  >
  rulesAuthor(me: string, by: Caller): RulesAuthor | null
  /**
   * Capture the current live session. The returned publisher records the row in the write under
   * way and answers how to show it once that write is kept.
   */
  instructionPublisher(
    conversation: string,
  ):
    | ((
        event: InstructionProposedEvent | InstructionChangedEvent | InstructionSettledEvent,
      ) => ShowOnceKept)
    | null
  agentInstructions(profile: string): AgentInstructionsReading
  theWorldMoved(what: 'agents'): void
  now(): number
}

/** The profile that created an identity, the one agent profile that may change its rules. */
function recruiterOf(createdBy: IdentityCreator | null): string | null {
  return createdBy?.by === 'an-agent' ? foldProfileName(createdBy.agent) : null
}

/** Read and version rules and own notes, and settle proposals against their recorded baseline. */
export class InstructionDecisions {
  constructor(private readonly ops: InstructionDecisionOperations) {}

  async readOwnNotes(
    me: string,
    about: string | undefined,
    by: Caller,
    title?: string,
  ): Promise<AgentOwnNotesOutcome<AgentOwnNotesReading>> {
    const author = this.ops.rulesAuthor(me, by)
    if (author === null || (about !== undefined && typeof about !== 'string'))
      return {
        ok: false,
        rail: 'malformed-request',
        detail: { problems: [OWN_NOTES_READ_CALLER_PROBLEM] },
      }
    const profile = about === undefined ? author.profile : foldProfileName(about)
    const page = await this.ops.notes().currentOwnNotesOf(profile)
    if (page === null) return { ok: false, rail: 'no-such-agent', detail: { agent: profile } }
    const current = page.current
    const history = title === undefined ? undefined : await this.noteHistory(profile, title)
    return {
      ok: true,
      result: {
        profile: page.profile,
        version: current?.version ?? 0,
        text: current?.text ?? '',
        notes: splitOwnNotes(current?.text ?? ''),
        author: current?.author ?? null,
        reason: current?.reason ?? null,
        ...(history === undefined ? {} : { history }),
      },
    }
  }

  private async noteHistory(profile: string, title: string) {
    const reading = await this.ops.notes().ownNotesOf(profile)
    return ownNoteChanges(reading?.versions ?? [])
      .filter((change) => change.title === title)
      .slice(0, 20)
      .map(({ version, after }) => ({
        version: version.version,
        text: after,
        author: version.author,
        reason: version.reason,
        writtenAt: version.writtenAt,
      }))
  }

  async writeOwnNotes(
    me: string,
    said: OwnNoteWrite,
    by: Caller,
  ): Promise<AgentOwnNotesOutcome<OwnNotesReceipt>> {
    const author = this.ops.rulesAuthor(me, by)
    if (author === null)
      return {
        ok: false,
        rail: 'malformed-request',
        detail: { problems: [OWN_NOTES_WRITE_CALLER_PROBLEM] },
      }
    const refused = (problem: string) => ({
      ok: false as const,
      rail: 'malformed-request' as const,
      detail: { problems: [problem] },
    })
    const title = said.title.trim().replace(/\s+/g, ' ')
    const notes = this.ops.notes()
    const page = await notes.currentOwnNotesOf(author.profile)
    if (page === null || (page.current?.version ?? 0) !== said.expectedVersion)
      return {
        ok: false,
        rail: 'malformed-request',
        detail: { problems: [OWN_NOTES_STALE_PROBLEM] },
      }
    const before = page.current?.text ?? ''
    const removes = said.note.trim() === ''
    if (removes && !splitOwnNotes(before).some((note) => note.title === title))
      return refused(OWN_NOTE_MISSING_PROBLEM)
    const write = {
      expectedVersion: said.expectedVersion,
      text: withOwnNote(before, title, removes ? null : said.note),
      why: said.why,
    }
    if (!ownNotesWriteFits(write))
      return refused(
        ownNotesTextFits(write.text) ? OWN_NOTES_BASELINE_PROBLEM : OWN_NOTES_TOO_LONG_PROBLEM,
      )
    // The tool caller id is agent:<id>; the repository derives the author from the bare session id.
    const written = await notes.writeOwnNotes(
      author.profile,
      write,
      { who: 'an-agent', agent: me },
      this.ops.now(),
    )
    if (written === null)
      return {
        ok: false,
        rail: 'malformed-request',
        detail: { problems: [OWN_NOTES_SAVE_PROBLEM] },
      }
    this.ops.theWorldMoved('agents')
    return {
      ok: true,
      result: {
        profile: author.profile,
        conversation: me,
        version: written.version,
        previousVersion: said.expectedVersion,
        author: written.author,
      },
    }
  }

  agentOwnNotes(profile: string): OwnNotesReading | null {
    return this.ops.store().ownNotesOf(foldProfileName(profile))
  }

  agentOwnNotesUnread(profile: string) {
    return this.ops.store().ownNotesUnread(foldProfileName(profile))
  }

  async saveOwnNotes(
    profile: string,
    said: OwnNotesWrite,
    by: Caller,
  ): Promise<OwnNotesReading | null> {
    const actor = whoDidIt(by)
    if (!ownNotesWriteFits(said)) return null
    const notes = this.ops.notes()
    const page = await notes.currentOwnNotesOf(profile)
    if (page === null || (page.current?.version ?? 0) !== said.expectedVersion) return null
    const written = await notes.writeOwnNotes(profile, said, actor, this.ops.now())
    if (written === null) return null
    this.ops.theWorldMoved('agents')
    return this.committedOwnNotes(profile)
  }

  /**
   * The notes as the database now holds them, for the answer to a write that has committed. A
   * readback that fails after the commit does not say the write failed, so it is settled by reading
   * the store itself: what the person is told is what was committed.
   */
  private committedOwnNotes(profile: string): Promise<OwnNotesReading | null> {
    const key = foldProfileName(profile)
    return this.ops
      .notes()
      .ownNotesOf(key)
      .catch(() => this.ops.store().ownNotesOf(key))
  }

  async undoOwnNotes(
    profile: string,
    expectedVersion: number,
    by: Caller,
  ): Promise<OwnNotesReading | null> {
    const actor = whoDidIt(by)
    if (!Number.isSafeInteger(expectedVersion) || expectedVersion < 1) return null
    const notes = this.ops.notes()
    const current = (await notes.currentOwnNotesOf(profile))?.current
    if (current == null || current.version !== expectedVersion) return null
    const written = await notes.undoOwnNotes(profile, { expectedVersion }, actor, this.ops.now())
    if (written === null) return null
    this.ops.theWorldMoved('agents')
    return this.committedOwnNotes(profile)
  }

  async markOwnNotesSeen(profile: string, throughVersion: number, by: Caller): Promise<boolean> {
    const mark = await this.ops.notes().markOwnNotesSeen(profile, throughVersion, whoDidIt(by))
    if (mark.accepted && mark.advanced) this.ops.theWorldMoved('agents')
    return mark.accepted
  }

  proposeAgentRules(
    me: string,
    said: {
      readonly about: string
      readonly text: string
      readonly why: string
      readonly relaying: boolean
      readonly expectedVersion?: number
    },
    by: Caller,
  ): ProposeRulesOutcome {
    const author = this.ops.rulesAuthor(me, by)
    if (author === null) return { ok: false, rail: 'may-not-write-rules', detail: { you: null } }
    if (said.relaying)
      return {
        ok: false,
        rail: 'malformed-request',
        detail: { problems: ['already_agreed is not supported; leave it out'] },
      }
    if (
      typeof said.text !== 'string' ||
      said.text.length > OWN_INSTRUCTIONS_CHARS ||
      typeof said.why !== 'string' ||
      said.why.trim() === '' ||
      said.why.length > OWN_INSTRUCTIONS_CHARS
    )
      return {
        ok: false,
        rail: 'malformed-request',
        detail: { problems: ['rules and why must fit the size limit, and why must say why'] },
      }
    const about = foldProfileName(said.about)
    if (this.ops.store().agentIdentityOf(about) === null)
      return {
        ok: false,
        rail: 'no-such-agent',
        detail: { agent: about },
      }
    const publish = this.ops.instructionPublisher(me)
    if (publish === null)
      return { ok: false, rail: 'may-not-write-rules', detail: { you: author.profile } }
    const basedOnVersion = this.ops.store().ownInstructionsOf(about).versions[0]?.version ?? 0
    if (!Number.isSafeInteger(said.expectedVersion) || said.expectedVersion !== basedOnVersion)
      return {
        ok: false,
        rail: 'malformed-request',
        detail: {
          problems: ['the current rule version is required; read the rules again before proposing'],
        },
      }
    const askId = newInstructionAskId()
    publish({
      type: 'instruction_proposed',
      askId,
      ask: 'propose',
      about,
      proposedBy: author.profile,
      author,
      basedOnVersion,
      text: said.text,
      why: said.why.trim(),
    })()
    return { ok: true, wrote: 'a-request', askId }
  }

  async readAgentRules(
    me: string,
    about: string,
    by: Caller,
  ): Promise<AgentRulesOutcome<AgentRulesReading>> {
    if (this.ops.rulesAuthor(me, by) === null)
      return {
        ok: false,
        rail: 'may-not-write-rules',
        detail: { you: null },
      }
    const profile = foldProfileName(about)
    const rules = await this.ops.readCurrentAgentRules(profile)
    if (rules === null)
      return {
        ok: false,
        rail: 'no-such-agent',
        detail: { agent: profile },
      }
    const newest = rules.current
    return {
      ok: true,
      result: {
        profile,
        version: newest?.version ?? 0,
        text: newest?.text ?? '',
        whoWroteIt: newest?.whoWroteIt ?? null,
        ...(newest?.author === undefined ? {} : { author: newest.author }),
        reason: newest?.said ?? null,
      },
    }
  }

  async writeAgentRules(
    me: string,
    said: AgentRulesWrite,
    by: Caller,
  ): Promise<AgentRulesOutcome<AgentRulesReceipt>> {
    const author = this.ops.rulesAuthor(me, by)
    if (author === null) return { ok: false, rail: 'may-not-write-rules', detail: { you: null } }
    const profile = foldProfileName(said.about)
    const target = this.ops.store().agentIdentityOf(profile)
    if (target === null)
      return {
        ok: false,
        rail: 'no-such-agent',
        detail: { agent: profile },
      }
    const recruiter = recruiterOf(target.createdBy)
    if (recruiter !== author.profile || profile === author.profile)
      return {
        ok: false,
        rail: 'may-not-write-rules',
        detail: {
          you: author.profile,
          agent: profile,
          createdBy: recruiter,
          ...(profile === author.profile ? { self: true } : {}),
        },
      }
    if (
      !Number.isSafeInteger(said.expectedVersion) ||
      said.expectedVersion < 0 ||
      typeof said.text !== 'string' ||
      said.text.length > OWN_INSTRUCTIONS_CHARS ||
      typeof said.why !== 'string' ||
      said.why.trim() === '' ||
      said.why.length > OWN_INSTRUCTIONS_CHARS
    )
      return {
        ok: false,
        rail: 'malformed-request',
        detail: {
          problems: [
            'read the current rules, provide their version, and say why within the size limit',
          ],
        },
      }
    const actor = whoDidIt(by)
    const receiptOf = ({ previous, written }: OwnInstructionsCommit): AgentRulesReceipt => ({
      profile,
      conversation: me,
      version: written.version,
      previousVersion: previous?.version ?? 0,
      author,
      replacedPersonVersion:
        previous?.whoWroteIt === 'a-person' || previous?.whoWroteIt === 'an-agents-proposal'
          ? previous.version
          : null,
    })
    const commit = await this.ops.writeDirectAgentRules(
      {
        profileSlug: profile,
        text: said.text,
        whoWroteIt: 'an-agent-direct',
        author,
        by: actor,
        conversation: me,
        said: said.why.trim(),
        broughtBack: null,
        expectedVersion: said.expectedVersion,
      },
      this.ops.now(),
      // Inside the rules' own write, so the requests it ends are kept with it or not at all; what
      // it recorded is shown as soon as that write is kept, before anything else can publish.
      (committed) => {
        const shown: ShowOnceKept[] = []
        this.supersedeInstructionAsks(profile, actor, this.endingInto(shown))
        const publish = this.ops.instructionPublisher(me)
        if (publish !== null)
          shown.push(publish({ type: 'instruction_changed', ...receiptOf(committed) }))
        return () => {
          for (const show of shown) show()
        }
      },
    )
    if (commit !== null) this.ops.theWorldMoved('agents')
    if (commit === null)
      return {
        ok: false,
        rail: 'malformed-request',
        detail: { problems: ['the rules changed; read them again before replacing them'] },
      }
    return { ok: true, result: receiptOf(commit) }
  }

  agentInstructions(profileSlug: string): AgentInstructionsReading {
    const about = foldProfileName(profileSlug)
    return {
      own: this.ops.store().ownInstructionsOf(profileSlug),
      waiting: this.ops
        .store()
        .instructionAsksWaiting()
        .filter((one) => one.asked.about === about),
      // Stamp the reading after both its versions and waiting proposals have been read.
      readAt: this.ops.now(),
    }
  }

  async instructAgent(
    profileSlug: string,
    text: string,
    broughtBack: number | undefined,
    by: Caller,
    baseline?: RulesBaseline,
  ): Promise<AgentInstructionsReading | null> {
    const actor = whoDidIt(by)
    if (actor.who !== 'a-person') return null
    const current = this.ops.store().ownInstructionsOf(profileSlug).versions[0]
    const expected = baseline ?? {
      expectedVersion: current?.version ?? 0,
    }
    const written = await this.ops.rules().writeRulesEndingAsks(
      {
        profileSlug,
        text,
        expectedVersion: expected.expectedVersion,
        // This entry point writes the person as author; proposals use their own entry point.
        whoWroteIt: 'a-person',
        by: actor,
        conversation: null,
        said: null,
        broughtBack: broughtBack ?? null,
      },
      this.ops.now(),
      () => this.inTheWrite((end) => this.supersedeInstructionAsks(profileSlug, actor, end)),
    )
    if (written === null) return null
    // Rules are identity data, so identity listings must be invalidated.
    this.ops.theWorldMoved('agents')
    return this.ops.agentInstructions(profileSlug)
  }

  agentRulesUnread(profile: string) {
    return this.ops.store().instructionUnread(profile)
  }

  async undoAgentRules(
    profile: string,
    expectedVersion: number,
    by: Caller,
  ): Promise<AgentInstructionsReading | null> {
    const actor = whoDidIt(by)
    if (actor.who !== 'a-person') return null
    const written = await this.ops
      .rules()
      .undoRulesEndingAsks(profile, expectedVersion, actor, this.ops.now(), () =>
        this.inTheWrite((end) => this.supersedeInstructionAsks(profile, actor, end)),
      )
    if (written === null) return null
    this.ops.theWorldMoved('agents')
    return this.ops.agentInstructions(profile)
  }

  async markAgentRulesSeen(profile: string, throughVersion: number, by: Caller): Promise<boolean> {
    const actor = whoDidIt(by)
    const marked = await this.ops.rules().markInstructionsSeen(profile, throughVersion, actor)
    if (marked) this.ops.theWorldMoved('agents')
    return marked
  }

  async decideInstruction(askId: string, approve: boolean, by: Caller): Promise<AnswerAck> {
    if (whoDidIt(by).who !== 'a-person')
      return {
        outcome: 'refused',
        reason: 'only a person can decide this request',
        stillOpen: true,
      }
    const waiting = this.ops
      .store()
      .instructionAsksWaiting()
      .find((one) => one.asked.askId === askId)
    if (waiting === undefined) {
      return {
        outcome: 'refused',
        reason: 'there is no request waiting by that name, so nothing was written',
        stillOpen: false,
      }
    }
    const actor = whoDidIt(by)
    if (approve) {
      if (
        waiting.asked.basedOnVersion === undefined ||
        (this.ops.store().ownInstructionsOf(waiting.asked.about).versions[0]?.version ?? 0) !==
          waiting.asked.basedOnVersion
      ) {
        await this.endOne(askId, 'superseded', THE_APP_DID_IT)
        return {
          outcome: 'refused',
          reason:
            'the rules changed or this request has no recorded baseline; ask for a new proposal',
          stillOpen: false,
        }
      }
      // The rules and this request's ending are one write: both are kept or neither is.
      let written: OwnInstructionsVersion | null
      try {
        written = await this.ops.rules().writeRulesEndingAsks(
          {
            profileSlug: waiting.asked.about,
            text: waiting.asked.text,
            whoWroteIt: 'an-agents-proposal',
            expectedVersion: waiting.asked.basedOnVersion,
            ...(waiting.asked.author === undefined ? {} : { author: waiting.asked.author }),
            // The person approves; the proposing conversation remains separate provenance.
            by: actor,
            conversation: waiting.conversation,
            said: waiting.asked.why,
            broughtBack: null,
          },
          this.ops.now(),
          () =>
            this.inTheWrite((end) => {
              // Answered since it was found waiting: nothing of this approval is kept.
              if (!end(askId, 'approved', actor)) throw new AnsweredFirst()
              this.supersedeInstructionAsks(waiting.asked.about, actor, end, askId)
            }),
        )
      } catch (error) {
        if (error instanceof AnsweredFirst) return ANSWERED_FIRST
        throw error
      }
      // A changed or vanished identity ends the request instead of leaving an unusable approval.
      if (written === null) {
        await this.endOne(askId, 'refused', THE_APP_DID_IT)
        return {
          outcome: 'refused',
          reason:
            'the agent or its rules changed, so nothing was written and the request has been taken down',
          stillOpen: false,
        }
      }
      this.ops.theWorldMoved('agents')
      return { outcome: 'taken' }
    }
    if (!(await this.endOne(askId, 'refused', actor))) return ANSWERED_FIRST
    return { outcome: 'taken' }
  }

  /**
   * Removes a profile and ends the requests still waiting about it, in one write. A request ends
   * with the profile it was about, so a new profile of the same name never inherits it. Answers
   * what `remove` answered.
   */
  removeWithItsAsks(profile: string, remove: () => boolean): boolean {
    const about = foldProfileName(profile)
    return this.inOneWrite((end) => {
      if (!remove()) return false
      for (const waiting of this.ops.store().instructionAsksWaiting()) {
        if (waiting.asked.about === about) end(waiting.asked.askId, 'refused', THE_APP_DID_IT)
      }
      return true
    })
  }

  /**
   * One write: `work` and every request ending it records are kept together or not at all. The
   * rows a running asking conversation is shown appear only once the write is kept.
   */
  private inOneWrite<T>(work: (end: EndAsk) => T): T {
    const shown: ShowOnceKept[] = []
    const result = this.ops.store().atomically(() => {
      shown.length = 0
      return work(this.endingInto(shown))
    })
    for (const show of shown) show()
    return result
  }

  /**
   * Records in the write under way the endings `work` makes, and answers how to show them once
   * that write is kept.
   */
  private inTheWrite(work: (end: EndAsk) => void): ShowOnceKept {
    const shown: ShowOnceKept[] = []
    work(this.endingInto(shown))
    return () => {
      for (const show of shown) show()
    }
  }

  /** One request's ending, as a write of its own; false when it no longer waits. */
  private endOne(askId: string, ending: InstructionEnding, by: ActedBy): Promise<boolean> {
    return this.ops.rules().endAsks(() => {
      const show = this.endInstructionAsk(askId, ending, by)
      return show === false ? null : show
    })
  }

  /** Records endings in the write under way, collecting into `shown` what to show once it is kept. */
  private endingInto(shown: ShowOnceKept[]): EndAsk {
    return (askId, ending, by) => {
      const show = this.endInstructionAsk(askId, ending, by)
      if (show === false) return false
      shown.push(show)
      return true
    }
  }

  private supersedeInstructionAsks(
    profile: string,
    by: ActedBy,
    end: EndAsk,
    except?: string,
  ): void {
    for (const waiting of this.ops.store().instructionAsksWaiting()) {
      if (waiting.asked.about === foldProfileName(profile) && waiting.asked.askId !== except) {
        end(waiting.asked.askId, 'superseded', by)
      }
    }
  }

  // A running asking conversation records the row in its own ledger; otherwise the stored row is
  // settled. Either way it is recorded in the write under way.
  private endInstructionAsk(
    askId: string,
    ending: InstructionEnding,
    by: ActedBy,
  ): ShowOnceKept | false {
    const waiting = this.ops
      .store()
      .instructionAsksWaiting()
      .find((one) => one.asked.askId === askId)
    if (waiting === undefined) return false
    const publish = this.ops.instructionPublisher(waiting.conversation)
    if (publish !== null) return publish({ type: 'instruction_settled', askId, ending, by })
    return this.ops.store().settleInstructionAsk(askId, ending, by, this.ops.now())
      ? NOTHING_TO_SHOW
      : false
  }
}
