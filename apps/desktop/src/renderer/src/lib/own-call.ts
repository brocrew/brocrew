import { MAYBE_CARRIED_OUT, NOT_CARRIED_OUT } from '@brobot2/shared/call-not-reached'
import { toolWords } from '@brobot2/shared/tool-naming'
import { NOT_SENT_YET } from '../../../shared/asked-of-window'
import { hasDirectRefusalOpening } from '../../../shared/tool-outcome'
import { TOOL_OUTCOMES_DONE, toolOutcome } from './tool-outcome'
import type { ToolItem, Undone } from './transcript-tool-contracts'

/** What each of this app's tools does, as `[what, done]`: "agent", "created". One without reads by its name. */
const WHAT_IT_DOES: Readonly<Record<string, readonly [what: string, done: string]>> = {
  list_agents: ['conversations', 'listed'],
  get_agent_status: ['status', 'read'],
  give_work: ['work', 'given'],
  message_agent: ['message', 'sent'],
  read_document: ['document', 'read'],
  reply_to_parent: ['reply', 'sent'],
  list_tasks: ['tasks', 'listed'],
  answer_question: ['answer', 'sent'],
  interrupt_agent: ['agent', 'stopped'],
  list_questions: ['questions', 'listed'],
  create_agent: ['agent', 'created'],
  withdraw_task: ['work', 'taken back'],
  ask_question: ['question', 'asked'],
  list_profiles: ['agents', 'listed'],
  propose_agent_rules: ['new rules', 'proposed'],
  withdraw_question: ['question', 'taken back'],
  read_transcript: ['conversation', 'read'],
  update_work: ['work', 'updated'],
  take_on_work: ['work', 'taken on'],
  search_work: ['work', 'searched'],
  find_files: ['files', 'searched'],
  request_mcp_server: ['tool server', 'asked for'],
  request_action: ['to-do', 'given'],
  list_themes: ['themes', 'listed'],
  save_theme: ['theme', 'saved'],
  set_theme: ['theme', 'changed'],
  search_past_work: ['past work', 'searched'],
  read_agent_rules: ['rules', 'read'],
  write_agent_rules: ['rules', 'changed'],
  read_own_notes: ['notes', 'read'],
  write_own_notes: ['notes', 'saved'],
  compact_agent: ['conversation', 'compacted'],
  rename_conversation: ['conversation', 'renamed'],
  schedule_work: ['schedule', 'saved'],
  list_schedules: ['schedules', 'listed'],
  cancel_schedule: ['schedule', 'cancelled'],
  // A file, a folder or a web address: what was shown stands in the answer.
  show_to_person: ['', 'shown'],
  find_shown: ['shown files', 'searched'],
  waiting_for_person: ['what waits', 'read'],
  open_in_window: ['', 'opened'],
  answer_for_person: ['answer', 'sent'],
  write_for_person: ['message', 'sent'],
  press_for_person: ['', 'done'],
  change_for_person: ['', 'done'],
  control_for_person: ['', 'done'],
  transcribe_recording: ['recording', 'turned into text'],
}
/** A tool an older version had. */
const ANY_CALL = ['call', 'done'] as const

const LEAD: Readonly<Record<Undone, string>> = { 'not-done': 'not', 'not-known': 'maybe' }

/** For a card, whose heading already names what the call was about: "not sent". */
export const undoneWord = (tool: string, undone: Undone): string =>
  `${LEAD[undone]} ${(WHAT_IT_DOES[tool] ?? ANY_CALL)[1]}`

/** For a row with no heading of its own: "agent not created". */
export const undoneSays = (tool: string, undone: Undone): string =>
  `${(WHAT_IT_DOES[tool] ?? ANY_CALL)[0]} ${undoneWord(tool, undone)}`.trimStart()

export const asAHeading = (words: string): string => words.charAt(0).toUpperCase() + words.slice(1)

/**
 * What a row says of a call: "work updated" of one of this app's own that was carried out, and
 * "update work" while it runs, when it failed, or when the tool has no words yet. Another server's
 * tool goes by its readable name, and a tool of the provider keeps its own.
 */
export function callWords(item: ToolItem): string {
  if (item.undone !== undefined) return item.undone.says
  if (item.own === undefined) return item.toolSaid ?? item.name
  if (item.own === 'write_for_person' && item.result?.summary.startsWith(NOT_SENT_YET))
    return 'message written, not sent'
  const done = TOOL_OUTCOMES_DONE.includes(toolOutcome(item)) ? WHAT_IT_DOES[item.own] : undefined
  return done?.join(' ').trimStart() ?? toolWords(item.own)
}

/** {@link callWords}, for a row that begins with them. */
export const callHeading = (item: ToolItem): string =>
  item.own === undefined && item.undone === undefined
    ? callWords(item)
    : asAHeading(callWords(item))

/** The rules under which a call may have been carried out all the same. */
export const mayBeDone = (rail?: string): rail is 'that-server-may-have-it' | 'not-known' =>
  rail === 'that-server-may-have-it' || rail === 'not-known'

/**
 * What an answer of one of this app's tools says of a call that did nothing: refused, never
 * arrived, or lost on the way. All of them answer ok.
 */
export function undoneBy(
  item: Pick<ToolItem, 'result' | 'told' | 'refusalRail'>,
): Undone | undefined {
  if (item.result?.ok !== true) return undefined
  const answer = item.result.summary
  if (answer.startsWith(MAYBE_CARRIED_OUT) || mayBeDone(item.refusalRail)) return 'not-known'
  return answer.startsWith(NOT_CARRIED_OUT) ||
    item.told !== undefined ||
    hasDirectRefusalOpening(answer) ||
    answer.startsWith('refused (')
    ? 'not-done'
    : undefined
}
