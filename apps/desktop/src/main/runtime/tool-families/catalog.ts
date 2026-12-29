import { TASK_OUTCOMES } from '../../../shared/task-contracts'
import {
  CHANGES,
  CONTROLS,
  OPENS_IN_WINDOW,
  PRESSES,
  SETTINGS,
  SIDE_PANELS,
} from '../../../shared/asked-of-window'
import { PAST_WORK_TRANSCRIPT_INPUT } from '../../../shared/past-work-search'
import type { QuestionRecipient } from '../../../shared/question-contracts'
import {
  OFFERED_PROVIDERS,
  type Provider,
  providerDescriptor,
  providerRecord,
} from '@brobot2/shared'
import { QUESTION_RECIPIENTS, RECIPIENT_MEANS } from '../../../shared/questions'
import { THEME_TOOL_NAMES } from '../../themes/tool-words'
import { type ToolsToldInText } from '../factory-text'
import { agentToolHandlerInput, agentToolStringEnum } from '@brobot2/runtime'
import { z } from 'zod'
import { TASK_RECORD_SECTIONS } from '../task-record-pages'

/**
 * External MCP servers may not take this name, and the digest recognises this app's tool calls by
 * it.
 */
export const AGENT_TOOL_SERVER = 'brobot'

export const AGENT_TOOL_INSTRUCTIONS =
  'These tools reach the app you are running inside. A conversation’s address is the label of its first task (W1.2), or its existing id if it has no task; any of its task labels reaches it. Tools that act on a task take that task’s label. create_agent brings a new agent profile into existence, optionally with standing rules; give_work gives an existing profile a task in the conversation named by to, or starts a new conversation with to: "new"; for a service, use its address or give by profile alone; when the person asks for something to be done, take_on_work takes it on as a piece of your conversation’s own work, so the person can see it and what you give out for it hangs under it; update_work says where a piece stands and keeps files for it — any piece you hold, your own conversation’s work included, or one you gave — titles your own conversation’s work or a piece you gave, and changes the brief of a piece you gave or took on for the person; a root’s brief stays as recorded. Any conversation can close or withdraw a named open piece under a conversation’s own work. A refusal is a successful call whose answer says what stopped it and how to go on. Read it before trying again. If the person would want to open something again, such as a progress page, a folder, a program or a link, show it with show_to_person: it shows in this conversation and, unless it is a web address, joins their Files. Show it again when something important changed, such as a finished step they are waiting for, or when they ask for it or where it is; a path or link in your message doesn\'t replace this. Don\'t show it for small edits. Before making a file for them, or when you need its current version, look with find_shown and edit what is there. Files for a piece of work or a question, including drafts or options to choose from, are attached there, not shown; ask with ask_question.'

/**
 * For a provider whose catalogue cannot hold the instructions (Codex), they go in the
 * conversation's text instead.
 */
export function toolsToldInTextFor(provider: Provider): ToolsToldInText | undefined {
  return providerDescriptor(provider).toolInstructionsInText
    ? { server: AGENT_TOOL_SERVER, instructions: AGENT_TOOL_INSTRUCTIONS }
    : undefined
}

/**
 * The complete published inventory, role-restricted tools included; tests check the offered
 * tools equal it.
 */
export const TOOL_NAMES = [
  'list_agents',
  'get_agent_status',
  'give_work',
  'message_agent',
  'read_document',
  /**
   * Takes no destination: a reply goes to the piece's giver, and REPLY_ADDRESSING_KEYS are refused.
   */
  'reply_to_parent',

  'list_tasks',

  'answer_question',
  'interrupt_agent',

  'list_questions',

  'create_agent',

  'withdraw_task',
  // New names go on the end: tests pin some names' indices.
  'ask_question',

  'list_profiles',

  'propose_agent_rules',

  'withdraw_question',
  'read_transcript',
  'update_work',
  'take_on_work',
  'search_work',
  'find_files',
  'request_mcp_server',
  'request_action',
  ...THEME_TOOL_NAMES,
  'search_past_work',
  'read_agent_rules',
  'write_agent_rules',
  'read_own_notes',
  'write_own_notes',
  'compact_agent',
  'rename_conversation',
  'schedule_work',
  'list_schedules',
  'cancel_schedule',
  'show_to_person',
  'find_shown',
  'transcribe_recording',
] as const

/** Beside those offered to everyone, those only the person's assistant has. */
export type ToolName =
  | (typeof TOOL_NAMES)[number]
  | 'waiting_for_person'
  | 'open_in_window'
  | 'answer_for_person'
  | 'write_for_person'
  | 'press_for_person'
  | 'change_for_person'
  | 'control_for_person'

/**
 * The sentences record is keyed by the members, so a member without a sentence is a compile error.
 */
interface ToolInputVocabulary<Member extends string> {
  readonly members: readonly [Member, ...Member[]]
  readonly sentences: Readonly<Record<Member, string>>
}

const toolInputVocabulary = <const Members extends readonly [string, ...string[]]>(
  members: Members,
  sentences: Readonly<Record<Members[number], string>>,
): ToolInputVocabulary<Members[number]> => ({ members, sentences })

const AGENT_KIND_INPUT = toolInputVocabulary(['normal', 'service'] as const, {
  normal: '\'normal\' has a conversation per job, started by give_work with to: "new".',
  service:
    "'service' has one top-level conversation shared by the whole workspace, recorded when the agent is created. Give it work by address or profile name. You can ask it by profile name. It takes one request at a time, in order.",
})

/** Whose agents a server or a connection is for, or what an agent runs on. */
export const PROVIDER_OF_INPUT = toolInputVocabulary(
  OFFERED_PROVIDERS as [Provider, ...Provider[]],
  providerRecord((provider) => `'${provider}' is ${providerDescriptor(provider).displayName}.`),
)

const PROVIDER_INPUT = toolInputVocabulary(
  OFFERED_PROVIDERS as [Provider, ...Provider[]],
  providerRecord((provider) => providerDescriptor(provider).words.providerChoice),
)

export const FIND_WHERE_INPUT = toolInputVocabulary(['tree', 'everywhere'] as const, {
  tree: "'tree', the default, is the work you hold or gave and everything under it.",
  everywhere: "'everywhere' is every piece this app keeps files for, whoever made the file.",
})

const TRANSCRIPT_KIND_INPUT = toolInputVocabulary(['received', 'answers'] as const, {
  received: "'received' is only the messages the conversation received.",
  answers: "'answers' is only what it said back.",
})

export const LISTING_INPUT = toolInputVocabulary(['open', 'ended', 'all'] as const, {
  open: "'open', the default, is what is still open or waiting, with a count of the rest.",
  ended: "'ended' is only what is over, a line each, newest first.",
  all: "'all' is what is open, then what is over, a line each, newest first.",
})

const TASK_RECORD_SECTION_INPUT = toolInputVocabulary(TASK_RECORD_SECTIONS, {
  children: "'children' pages through the tasks under this task.",
  files: "'files' pages through the files kept for this task.",
  exchanges: "'exchanges' pages through the rest of the last exchange.",
})

const QUESTION_RECIPIENT_INPUT = toolInputVocabulary(
  QUESTION_RECIPIENTS as unknown as [QuestionRecipient, ...QuestionRecipient[]],
  RECIPIENT_MEANS,
)

const TASK_OUTCOME_INPUT = toolInputVocabulary(TASK_OUTCOMES, {
  done: "'done' says the work was completed.",
  blocked: "'blocked' says the work is not complete and somebody else may be able to unblock it.",
  failed: "'failed' says the work is not complete and the agent has nothing further to try.",
})

export const OPENS_IN_WINDOW_INPUT = toolInputVocabulary(OPENS_IN_WINDOW, {
  conversation: "'conversation' also opens an archived one, to read.",
  question: "'question' is anything that still waits for the person's answer or approval.",
  page: "'page' is one of the window's own pages, or a part of Settings.",
  agent: "'agent' is an agent's own page.",
  file: "'file' is a file or folder under Files, or a file kept with a task.",
})

export const SIDE_PANELS_INPUT = toolInputVocabulary(SIDE_PANELS, {
  agent: "'agent' has the agent, its settings and its current work.",
  work: "'work' has the work it gave to others.",
  files: "'files' has the files and changes in it.",
  info: "'info' has its folder, profile and memory.",
})

export const PRESSES_INPUT = toolInputVocabulary(PRESSES, {
  'cancel-scheduled':
    "'cancel-scheduled' cancels a coming reminder or scheduled work for good, whoever set it.",
  'dismiss-reminder': "'dismiss-reminder' clears one due time of a reminder.",
  archive:
    "'archive' stops a conversation and the helpers below it and takes them out of the lists.",
  restore: "'restore' brings an archived one back, with those archived below it.",
  star: "'star' marks a conversation as a favourite.",
  unstar: "'unstar' takes that mark away.",
})

export const CHANGES_INPUT = toolInputVocabulary(CHANGES, {
  'open-workspace': "'open-workspace' opens another workspace in a window of its own.",
  'create-workspace': "'create-workspace' makes a new workspace and opens it.",
  'rename-workspace': "'rename-workspace' renames the workspace this window is in, and no other.",
  'unlist-workspace':
    "'unlist-workspace' takes a workspace whose folder is gone off the list. It deletes nothing.",
  'check-updates':
    "'check-updates' looks for a new version of BroCrew, and says where an update stands.",
  'download-update':
    "'download-update' downloads the version found and answers once all of it is there; asked again, it waits for a download under way.",
  'update-when-quiet':
    "'update-when-quiet' restarts into the downloaded version once nothing is running, your own turn included. Take this one unless they want it now.",
  'update-now':
    "'update-now' stops everyone at work in every open workspace, you included, and restarts at once; so say what you are doing first. Only a Mac has it.",
  'cancel-update': "'cancel-update' takes back a restart that still waits.",
  'check-by-itself': "'check-by-itself' lets BroCrew look for new versions by itself.",
  'stop-checking-by-itself':
    "'stop-checking-by-itself' turns that off again; 'check-updates' still looks when asked.",
  'add-server':
    "'add-server' adds a Linux server for a provider's agents and sets it up, which can take minutes.",
  'rename-connection': "'rename-connection' renames a server or another connection in Providers.",
  'remove-server':
    "'remove-server' removes a server; its conversations stop until its address is added again.",
  'add-key-connection':
    "'add-key-connection' opens the form where the person types a provider's API key; never ask for a key.",
  'update-plugin':
    "'update-plugin' updates a plugin at once if its publisher and what it may reach stay the same. Otherwise it only opens the update for the person to approve.",
  'install-plugin':
    "'install-plugin' gets a plugin ready and shows the person what it may reach. They press Install themselves.",
  'set-up-plugin':
    "'set-up-plugin' opens the plugin's own page, where the person types keys and signs in.",
  'start-phone-access':
    "'start-phone-access' lets the person's phone in and opens the page with the QR code they scan. You never see the code or its link.",
  'stop-phone-access': "'stop-phone-access' turns that off again, so no phone gets in.",
  'choose-who-speaks':
    "'choose-who-speaks' chooses who reads aloud and speaks for agents on this computer.",
  'choose-who-writes-down':
    "'choose-who-writes-down' chooses what turns the person's speech into text on this computer.",
  'rename-agent':
    "'rename-agent' changes the name an agent is shown with; without a new name it goes back to its profile's name.",
  'set-agent-provider':
    "'set-agent-provider' sets an agent's default provider; without a provider it takes that choice away.",
  'turn-skill-on': "'turn-skill-on' turns a shared skill on for every agent.",
  'turn-skill-off': "'turn-skill-off' turns it off for every agent.",
  'set-goal':
    "'set-goal' sets another conversation's current goal, which its agent reads every turn.",
  'clear-goal': "'clear-goal' takes it away.",
  'export-conversation':
    "'export-conversation' writes a conversation to a file that 'import-conversation' can bring back.",
  'export-provider-file': "'export-provider-file' copies the provider's own file of it instead.",
  'import-conversation':
    "'import-conversation' brings back a conversation from an exported file, to read only.",
  'bring-in-conversation':
    "'bring-in-conversation' brings in a conversation the person had in Claude Code or Codex outside BroCrew.",
})

export const CONTROLS_INPUT = toolInputVocabulary(CONTROLS, {
  model: "'model' sets the model or effort of a conversation from its next message.",
  'plan-first':
    "'plan-first' makes a conversation plan before it works, from its next message. Letting it begin the work stays with the person.",
  'leave-planning':
    "'leave-planning' takes that back while there is no plan yet. It approves and sends nothing. If a plan waits, it only opens the conversation, for the person to decide.",
  'take-back':
    "'take-back' cancels one of their own messages that still waits to go out. It stays in the conversation, where they can put it back in the message box.",
  'stop-background':
    "'stop-background' asks one helper or command to stop that runs in the background of a conversation.",
  pause:
    "'pause' lets no agent start anything new, you too. 'resume' still works for the rest of this turn. After it, only they can end the pause, by pressing Paused at the top of the window. Tell them.",
  resume: "'resume' ends a pause while your turn still runs.",
  'stop-now':
    "'stop-now' pauses and stops every agent, you too. Say first that you do it: your turn can end before you hear how it went.",
  'emergency-stop': "'emergency-stop' does the same and ends their programs and commands.",
  setting: "'setting' sets one thing on the page General in Settings.",
})

export const SETTINGS_INPUT = toolInputVocabulary(SETTINGS, {
  attention: "'attention' is Show when something needs you.",
  debug: "'debug' is Debug mode.",
  'dock-label': "'dock-label' is the label on the Dock icon, on a Mac.",
  'dock-label-name': "'dock-label-name' is what that label says.",
  'dock-label-colour': "'dock-label-colour' is its colour.",
})

/**
 * A test compares this with the enums in the registered tool schemas and checks every
 * member's sentence is in the description.
 */
export const TOOL_INPUT_ENUMS = {
  'schedule_work:kind': toolInputVocabulary(['reminder', 'work'], {
    reminder: 'A reminder delivers a note.',
    work: 'Work delivers a task or a to-do.',
  }),
  'reply_to_parent:outcome': TASK_OUTCOME_INPUT,
  'create_agent:provider': PROVIDER_INPUT,
  'give_work:provider': PROVIDER_INPUT,
  'create_agent:kind': AGENT_KIND_INPUT,
  'ask_question:who_answers': QUESTION_RECIPIENT_INPUT,
  'find_files:where': FIND_WHERE_INPUT,
  'read_transcript:kind': TRANSCRIPT_KIND_INPUT,
  'list_tasks:more': TASK_RECORD_SECTION_INPUT,
  'list_tasks:state': LISTING_INPUT,
  'list_questions:state': LISTING_INPUT,
  'search_past_work:in': toolInputVocabulary(['transcripts'], PAST_WORK_TRANSCRIPT_INPUT),
} as const

/**
 * Advertise the members on both providers while preserving the app's structured malformed-request
 * answer for an unknown value. See {@link agentToolStringEnum} for the measured adapter boundary.
 */
export function documentedToolEnum<Member extends string>(
  vocabulary: ToolInputVocabulary<Member>,
  before: string,
  after = '',
): z.ZodType<unknown> {
  const memberSentences = vocabulary.members.map((member) => vocabulary.sentences[member]).join(' ')
  return agentToolStringEnum(vocabulary.members).describe(
    `${before} One of ${vocabulary.members.join(', ')}. ${memberSentences}${after === '' ? '' : ` ${after}`}`,
  )
}

/** A tool's published input: each of its fields as the handler receives it. */
export function agentToolInput(fields: Readonly<Record<string, z.core.$ZodType>>) {
  return Object.fromEntries(
    Object.entries(fields).map(([field, schema]) => [field, agentToolHandlerInput(schema)]),
  )
}

/**
 * Refused by name so the refusal can explain addressing; camelCase and snake_case both,
 * since providers teach either.
 */
export const REPLY_ADDRESSING_KEYS = [
  'to',
  'parent',
  'parent_id',
  'parentId',
  'parent_session',
  'parent_session_id',
  'parentSessionId',
  'session',
  'session_id',
  'sessionId',
  'recipient',
  'agent',
  'agent_id',
  'agentId',
] as const
