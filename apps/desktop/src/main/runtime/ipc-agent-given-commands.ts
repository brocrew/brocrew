import type { RuntimeCommand, RuntimeCommandResult } from '../../shared/runtime-ipc'
import { AGENT_MEMORY_NOTES_SHOWN } from './instructions'
import type { RuntimeEventSink, RuntimeHost } from './runtime-host'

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
      return host.instructAgent(
        command.profileId,
        command.text,
        command.broughtBack,
        sink,
        command.baseline,
      ) satisfies Answer<'instructAgent'>
    case 'agentInstructions':
      return host.agentInstructions(command.profileId) satisfies Answer<'agentInstructions'>
    case 'agentMethods':
      return host.agentMethods(
        command.profileId,
        command.offset ?? 0,
        command.limit ?? 50,
        sink,
      ) satisfies Answer<'agentMethods'>
    case 'agentMethodBody':
      return host.agentMethodBody(
        command.profileId,
        command.key,
        sink,
      ) satisfies Answer<'agentMethodBody'>
    case 'agentMethodChanges':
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
      return host.agentOwnNotes(command.profileId) satisfies Answer<'agentOwnNotes'>
    case 'agentOwnNotesUnread':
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
      return host.agentRulesUnread(command.profileId) satisfies Answer<'agentRulesUnread'>
    case 'undoAgentRules':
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
      // A named page uses its cursor; otherwise read the first twenty files.
      if (command.after !== undefined || command.limit !== undefined) {
        return host.agentMemoryPage(
          command.profileId,
          command.after ?? null,
          command.limit ?? AGENT_MEMORY_NOTES_SHOWN,
        ) satisfies Answer<'agentMemory'>
      }
      return host.agentMemory(command.profileId) satisfies Answer<'agentMemory'>
    case 'whatThisAgentWasGiven':
      return host.whatThisAgentWasGiven(command.sessionId) satisfies Answer<'whatThisAgentWasGiven'>
    case 'whatTheModelGot':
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
      return host.decideInstruction(
        command.askId,
        command.approve,
        sink,
      ) satisfies Answer<'decideInstruction'>
  }
}
