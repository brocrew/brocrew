import type { RuntimeCommand, RuntimeCommandResult } from '../../shared/runtime-ipc'
import { AGENT_MEMORY_NOTES_SHOWN } from './instructions'
import type { RuntimeEventSink, RuntimeHost } from './runtime-host'
import { requireAPerson } from './ipc-doors'

type AgentGivenCommand = Extract<
  RuntimeCommand,
  {
    kind:
      | 'instructAgent'
      | 'agentInstructions'
      | 'agentMethods'
      | 'agentMethodBody'
      | 'agentMethodChanges'
      | 'removeAgentMethod'
      | 'undoAgentMethod'
      | 'checkInterruptedAgentMethods'
      | 'agentOwnNotes'
      | 'agentOwnNotesUnread'
      | 'saveOwnNotes'
      | 'undoOwnNotes'
      | 'markOwnNotesSeen'
      | 'agentRulesUnread'
      | 'undoAgentRules'
      | 'markAgentRulesSeen'
      | 'agentMemory'
      | 'whatThisAgentWasGiven'
      | 'whatTheModelGot'
      | 'amendAgentMemory'
      | 'undoAgentMemory'
      | 'checkInterruptedMemory'
      | 'decideInstruction'
  }
>
type Answer<K extends AgentGivenCommand['kind']> =
  RuntimeCommandResult<K> | Promise<RuntimeCommandResult<K>>

/**
 * The commands about what an agent is given: its rules and the asks to change them, its saved
 * methods, its own notes, its memory, and what one conversation was handed. Split out of `ipc.ts`
 * with every case unchanged. Not `async`, so each answer reaches the caller in as many turns as it
 * did when the case sat in `executeRuntimeCommand`.
 */
export function executeAgentGivenCommand(
  host: RuntimeHost,
  sink: RuntimeEventSink,
  command: AgentGivenCommand,
): unknown {
  switch (command.kind) {
    case 'instructAgent':
      // ⛔ **`requireAPerson`, with `setAgentDisplayName` in `ipc.ts` as the precedent** (582,
      // 558, 433, 349). ⚠️ **And here the gate is not a formality**: `a-person` is the one
      // authority this door writes, so a caller that is not a person reaching it would put an
      // agent's words into the ledger under a person's name, which is the one provenance a reader
      // cannot check afterwards.
      //
      // ⚠️ **618 · this read *"`HO-009` §2.2 gives the configured layer exactly three
      // authorities"*** and the count moved: `HO-078` §4 added `its-creator`, a creator writing
      // the first version of an identity it is bringing into existence. ⛔ **The gate on THIS door
      // is untouched** — the sentence is corrected because a count outlives its derivation
      // (`WHO_WROTE_IT` is where the four are argued).
      //
      // ⚑ An AGENT's route to this layer is `propose_agent_rules`, which writes
      // `instruction_proposed` and nothing else — pinned by
      // `the-rails-before-anything-can-reach-them.test.ts`. ⚠️ **The name in this line was
      // `propose_instruction` until `618` and no tool has ever been called that**; nothing read it,
      // which is why nothing went red.
      requireAPerson(sink, command.kind)
      return host.instructAgent(
        command.profileId,
        command.text,
        command.broughtBack,
        sink,
        command.baseline,
      ) satisfies Answer<'instructAgent'>
    case 'agentInstructions':
      // ⛔ **`requireAPerson` on a READ, which is rarer in this switch than on a write.** ⚠️ The
      // reason is not secrecy — an agent already receives its own rules in its bundle at every
      // launch — it is that this payload carries every OTHER identity's asks and versions too, and
      // the verb lives on the window wire for the sheet that draws them.
      requireAPerson(sink, command.kind)
      return host.agentInstructions(command.profileId) satisfies Answer<'agentInstructions'>
    case 'agentMethods':
      requireAPerson(sink, command.kind)
      return host.agentMethods(
        command.profileId,
        command.offset ?? 0,
        command.limit ?? 50,
        sink,
      ) satisfies Answer<'agentMethods'>
    case 'agentMethodBody':
      requireAPerson(sink, command.kind)
      return host.agentMethodBody(
        command.profileId,
        command.key,
        sink,
      ) satisfies Answer<'agentMethodBody'>
    case 'agentMethodChanges':
      requireAPerson(sink, command.kind)
      return host.agentMethodChanges(
        command.profileId,
        command.offset ?? 0,
        command.limit ?? 50,
        sink,
      ) satisfies Answer<'agentMethodChanges'>
    case 'removeAgentMethod':
      return host.removeAgentMethod(
        command.profileId,
        command.selection,
        sink,
      ) satisfies Answer<'removeAgentMethod'>
    case 'undoAgentMethod':
      return host.undoAgentMethod(
        command.profileId,
        command.changeId,
        sink,
      ) satisfies Answer<'undoAgentMethod'>
    case 'checkInterruptedAgentMethods':
      return host.checkInterruptedAgentMethods(
        command.profileId,
        command.confirmed,
        sink,
      ) satisfies Answer<'checkInterruptedAgentMethods'>
    case 'agentOwnNotes':
      requireAPerson(sink, command.kind)
      return host.agentOwnNotes(command.profileId) satisfies Answer<'agentOwnNotes'>
    case 'agentOwnNotesUnread':
      requireAPerson(sink, command.kind)
      return host.agentOwnNotesUnread(command.profileId) satisfies Answer<'agentOwnNotesUnread'>
    case 'saveOwnNotes':
      return host.saveOwnNotes(command.profileId, command, sink) satisfies Answer<'saveOwnNotes'>
    case 'undoOwnNotes':
      return host.undoOwnNotes(
        command.profileId,
        command.expectedVersion,
        sink,
      ) satisfies Answer<'undoOwnNotes'>
    case 'markOwnNotesSeen':
      return host.markOwnNotesSeen(
        command.profileId,
        command.throughVersion,
        sink,
      ) satisfies Promise<Answer<'markOwnNotesSeen'>>
    case 'agentRulesUnread':
      requireAPerson(sink, command.kind)
      return host.agentRulesUnread(command.profileId) satisfies Answer<'agentRulesUnread'>
    case 'undoAgentRules':
      requireAPerson(sink, command.kind)
      return host.undoAgentRules(
        command.profileId,
        command.expectedVersion,
        sink,
      ) satisfies Answer<'undoAgentRules'>
    case 'markAgentRulesSeen':
      return host.markAgentRulesSeen(
        command.profileId,
        command.throughVersion,
        sink,
      ) satisfies Answer<'markAgentRulesSeen'>
    case 'agentMemory':
      // ⚑ **F093 · C8 b — paged when a page is named**, behind the same gate; else the first
      // twenty, as before.
      if (command.after !== undefined || command.limit !== undefined) {
        requireAPerson(sink, command.kind)
        return host.agentMemoryPage(
          command.profileId,
          command.after ?? null,
          command.limit ?? AGENT_MEMORY_NOTES_SHOWN,
        ) satisfies Answer<'agentMemory'>
      }
      // ⛔ **`requireAPerson`, with `agentInstructions` directly above as the precedent** (625,
      // 582). ⚠️ **And here the reason is not the one above.** That payload carries other
      // identities' asks; this one carries only the identity named — but it carries an agent's own
      // memory VERBATIM, and `HO-005`'s *"the human is unrestricted"* is a statement about a HUMAN.
      // ⚑ An agent reading another agent's memory is not something anybody has asked for, and this
      // verb lives on this wire and on no toolset — pinned by
      // `the-rails-before-anything-can-reach-them.test.ts`.
      requireAPerson(sink, command.kind)
      return host.agentMemory(command.profileId) satisfies Answer<'agentMemory'>
    case 'whatThisAgentWasGiven':
      // 🔴 **F093 · `requireAPerson`, with `agentMemory` directly above as the precedent**: this
      // read carries an agent's memory VERBATIM, and its own instructions — a person's door, on no
      // toolset.
      requireAPerson(sink, command.kind)
      return host.whatThisAgentWasGiven(command.sessionId) satisfies Answer<'whatThisAgentWasGiven'>
    case 'whatTheModelGot':
      // 🔴 **F093 · C9 d · `requireAPerson`, with `whatThisAgentWasGiven` directly above as the
      // precedent**: it carries an agent's own instructions and every message as it was handed over —
      // a person's door, on no toolset.
      requireAPerson(sink, command.kind)
      return host.whatTheModelGot(
        command.sessionId,
        command.ordinal,
      ) satisfies Answer<'whatTheModelGot'>
    case 'amendAgentMemory':
      return host.amendAgentMemory(command, sink) satisfies Answer<'amendAgentMemory'>
    case 'undoAgentMemory':
      return host.undoAgentMemory(command, sink) satisfies Answer<'undoAgentMemory'>
    case 'checkInterruptedMemory':
      return host.checkInterruptedMemory(command, sink) satisfies Answer<'checkInterruptedMemory'>
    case 'decideInstruction':
      // ⛔ **`requireAPerson`, and `HO-009` §2.2 is what makes it load-bearing**: *"An agent
      // proposes. A proposal is a card; approval writes it."* ⚑ Approval is the only thing that
      // turns an ask into a version, so a gate an agent could open would be criterion 21's *his
      // approval is the ONLY gate* with the gate removed.
      requireAPerson(sink, command.kind)
      return host.decideInstruction(
        command.askId,
        command.approve,
        sink,
      ) satisfies Answer<'decideInstruction'>
  }
}
