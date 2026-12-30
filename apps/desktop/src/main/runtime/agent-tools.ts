import { createListTasksTool } from './tool-families/work-board'
import { createReplyToParentTool, replyFields } from './tool-families/work-reply'
import { createAskQuestionTool, createWithdrawQuestionTool } from './tool-families/question-routing'
import { AGENT_TOOL_INSTRUCTIONS, AGENT_TOOL_SERVER, type ToolName } from './tool-families/catalog'
import { type AgentToolAnswer, type AgentToolDefinition, type AgentToolset } from '@brobot2/runtime'
import { type AgentToolHost } from './tool-families/host'
import type { ConnectionForAgents } from './connections-said'
import { type Caller, agentCallerId } from './conversation-caller'
import { type ListsAsLastRead, theEffortsSaid, theModelsSaid } from '../models/model-rails'
import { aLaunchRefused, aLaunchThatDidNotStart } from './tool-families/launch-failures'
import { answerInWords } from './agent-tool-answer-words'
import { createAnswerQuestionTool, createListQuestionsTool } from './tool-families/questions'
import { createCreateAgentTool, createGiveWorkTool } from './tool-families/launch'
import {
  createFindFilesTool,
  createReadDocumentTool,
  createReadTranscriptTool,
  createSearchPastWorkTool,
  pathSaid,
} from './tool-families/documents'
import {
  createGetAgentStatusTool,
  createListAgentsTool,
  createListProfilesTool,
  type ModelsOfAConnection,
} from './tool-families/directory'
import { createRenameConversationTool } from './tool-families/rename-conversation'
import {
  createCancelScheduleTool,
  createListSchedulesTool,
  createScheduleWorkTool,
} from './tool-families/scheduled-work'
import { createFindShownTool, createShowToPersonTool } from './tool-families/shown-to-person'
import {
  createAnswerForPersonTool,
  createChangeForPersonTool,
  createControlForPersonTool,
  createOpenInWindowTool,
  createPressForPersonTool,
  createWaitingForPersonTool,
  createWriteForPersonTool,
} from './tool-families/assistant'
import type { AsksWindow } from '../../shared/asked-of-window'
import { parseLinkTarget } from '../../shared/link-resolution'
import {
  createCompactAgentTool,
  createInterruptAgentTool,
  createMessageAgentTool,
} from './tool-families/messaging'
import {
  createSearchWorkTool,
  createTakeOnWorkTool,
  createUpdateWorkTool,
  createWithdrawTaskTool,
} from './tool-families/work'
import {
  createProposeAgentRulesTool,
  createReadAgentRulesTool,
  createReadOwnNotesTool,
  createWriteAgentRulesTool,
  createWriteOwnNotesTool,
} from './tool-families/knowledge'
import { createRequestActionTool, createRequestMcpServerTool } from './tool-families/requests'
import { readerFields } from './tool-families/reader-inputs'
import { answer, refusalAnswer } from './tool-families/answers'
import { shortFormOf, shortenedIfLong, writeTheFullReply } from './tool-families/long-replies'
import { refusalIn, refuseTool } from './tool-families/refusals'
import { transcribeRecordingTool } from '../dictation/agent-tool'
import { themeAgentTools } from '../themes/agent-tools'

/** What the person's assistant uses for most of what it is asked: it has these ready, not to look up. */
const NEVER_LOOKED_UP_FIRST: ReadonlySet<string> = new Set([
  'waiting_for_person',
  'open_in_window',
  'answer_for_person',
  'write_for_person',
  'press_for_person',
  'list_agents',
  'read_transcript',
])

export { CONVERSATIONS_LISTED } from './agent-directory'
export { agentCallerId, sessionSpeakingAs } from './conversation-caller'
export { AGENT_TOOL_SERVER } from './tool-families/catalog'
export { AGENT_TOOL_INSTRUCTIONS } from './tool-families/catalog'
export { toolsToldInTextFor } from './tool-families/catalog'
export { TOOL_NAMES } from './tool-families/catalog'
export { type ToolName } from './tool-families/catalog'
export { TOOL_REFUSALS } from '../../shared/refusals'
export { type ToolRefusal } from '../../shared/refusals'
export { TOOL_INPUT_ENUMS } from './tool-families/catalog'
export { TOOL_PERMANENCE } from './tool-families/refusals'
export { toolRemedyOf } from './tool-families/refusals'
export { anEndedPieceSaid } from './tool-families/delivery'
export { refuseTool } from './tool-families/refusals'
export { aLaunchThatDidNotStart } from './tool-families/launch-failures'
export { aWakeThatDidNotHappen } from './tool-families/launch-failures'
export { A_FOLDER_COULD_NOT_BE_MADE } from './tool-families/launch-failures'
export { A_WAKE_WHOSE_PROGRAM_COULD_NOT_RUN } from './tool-families/launch-failures'
export { A_WAKE_WHOSE_FOLDER_IS_GONE } from './tool-families/launch-failures'
export { A_PROVIDER_REFUSED_THE_START } from './tool-families/launch-failures'
export { A_WAKE_ITS_PROVIDER_REFUSED } from './tool-families/launch-failures'
export { A_WAKE_WHOSE_FOLDER_COULD_NOT_BE_MADE } from './tool-families/launch-failures'
export { A_REFUSED_ROW_SHOWS } from './tool-families/launch-failures'
export { aStartItsLoginOrSettingsRefused } from './tool-families/launch-failures'
export { REPLY_ADDRESSING_KEYS } from './tool-families/catalog'
export { ENDED_LISTED } from './tool-families/listings'
export { type AgentToolHost } from './tool-families/host'
export { THIS_APP_CANNOT_NAME_IT } from './tool-families/directory'
export { refusalIn } from './tool-families/refusals'

export function agentToolsFor(
  host: AgentToolHost,
  sessionId: string,
  /** Each provider's list as the app last read it, named in give_work's and create_agent's fields. */
  lists: ListsAsLastRead = {},
  connections: () => readonly ConnectionForAgents[] = () => [],
  modelsOf: ModelsOfAConnection = () => undefined,
  /** Only the assistant has it. */
  askWindow?: AsksWindow,
): AgentToolset {
  const by: Caller = { ownerId: agentCallerId(sessionId) }
  const me = sessionId
  const theModels = theModelsSaid(lists)
  const theEfforts = theEffortsSaid(lists)

  /**
   * **657 · `give_work`'s own classification of a launch that did not complete** — see
   * {@link aLaunchThatDidNotStart}. Per tool and by type: what it does not recognise it rethrows.
   */
  const launchedOrSaid = async (
    args: Record<string, unknown>,
    run: () => Promise<AgentToolAnswer>,
  ): Promise<AgentToolAnswer> => {
    try {
      return await run()
    } catch (error) {
      const failed = aLaunchThatDidNotStart(error)
      if (failed === null) throw error
      // **The host's own text goes to the log and nowhere else.** The model gets the closed reason;
      // the precise diagnostic — which can name a path — used to reach the transcript as *"<tool>
      // failed: …"*, and without this line it would now be recorded nowhere (review of `657`).
      console.warn(
        `give_work: the launch did not start (${failed.because}): ${
          error instanceof Error ? error.message : String(error)
        }`,
      )
      return refusalAnswer(
        aLaunchRefused(failed, {
          ...(typeof args['profile'] === 'string' ? { profile: args['profile'] } : {}),
          because: failed.because,
        }),
      )
    }
  }

  /** The advertised reply fields also supply the vocabulary of its diagnostics. */
  const replyInput = replyFields()

  /**
   * **`ToolName`, not `string`** (405). Every definition below is now the thing
   * {@link RuntimeHost.noteRefusal} is handed the name of, and typing the array is what makes that
   * a compile check rather than a cast: a tool whose `name` is not in {@link TOOL_NAMES} — the list
   * `347`'s *"a negative needs a search shape"* census is measured against — no longer builds.
   */
  const { readerInputs, readerFieldRefusal } = readerFields()

  const tools: (AgentToolDefinition & { readonly name: ToolName })[] = [
    createListAgentsTool(host, by, me, readerInputs, readerFieldRefusal),
    createGetAgentStatusTool(
      host,
      by,
      me,
      readerInputs,
      readerFieldRefusal,
      askWindow !== undefined,
    ),
    createGiveWorkTool(host, by, theModels, theEfforts, launchedOrSaid),
    createMessageAgentTool(host, by, me),
    createReadDocumentTool(host, readerInputs, readerFieldRefusal),
    createReplyToParentTool(host, by, me, replyInput),
    createListTasksTool(host, by, me, readerInputs, readerFieldRefusal),
    createAnswerQuestionTool(host, by, me),
    createInterruptAgentTool(host, by, me),
    createListQuestionsTool(host, me, readerInputs, readerFieldRefusal),
    createCreateAgentTool(host, by, me),
    createWithdrawTaskTool(host, by),
    createAskQuestionTool(host, by),
    createListProfilesTool(host, by, me, connections, modelsOf),
    createProposeAgentRulesTool(host, by, me),
    createWithdrawQuestionTool(host, by),
    createReadTranscriptTool(host, by, me, readerInputs, readerFieldRefusal),
    createUpdateWorkTool(host, by),
    createTakeOnWorkTool(host, by),
    createSearchWorkTool(host, me),
    createFindFilesTool(host, me, readerInputs, readerFieldRefusal),
    createRequestMcpServerTool(host, me),
    createRequestActionTool(host, by),
  ]

  const recordsWhatItRefused = (
    one: AgentToolDefinition & { readonly name: ToolName },
  ): AgentToolDefinition => ({
    ...one,
    call: async (args: Record<string, unknown>): Promise<AgentToolAnswer> => {
      const answered = await one.call(args)
      // **AFTER the call and never around it.** A row written before the door answered would say
      // a rule refused something no rule had looked at yet, and a `try`/`finally` would write one
      // for a handler that threw — which is a BROKEN TOOL and deliberately not a refusal (307).
      let said = answerInWords(answered, {
        me,
        addressOf: (conversation) => host.addressOf(conversation),
        readAt: Date.now(),
      })
      const refused = refusalIn(one.name, answered.structured, said.text)
      if (refused !== null) {
        host.noteRefusal(me, one.name, refused)
        const structured = { ...said.structured }
        delete structured.permanence
        delete structured.retryable
        delete structured.remedy
        said = { ...said, structured }
      }
      return shortenedIfLong(one.name, said, shortFormOf(answered))
    },
  })

  return {
    server: AGENT_TOOL_SERVER,
    instructions: AGENT_TOOL_INSTRUCTIONS,
    tools: [
      ...tools,
      ...themeAgentTools(
        () => host.themes,
        () => host.whatToCallTheConversation(me),
        (rail, detail) => refusalAnswer(refuseTool(rail, detail)),
        (answer) =>
          answerInWords(answer, {
            me,
            addressOf: (conversation) => host.addressOf(conversation),
            readAt: Date.now(),
          }),
      ),
      createSearchPastWorkTool(host, me),
      createReadAgentRulesTool(host, by, me),
      createWriteAgentRulesTool(host, by, me),
      createReadOwnNotesTool(host, by, me),
      createWriteOwnNotesTool(host, by, me),
      createCompactAgentTool(host, by, me),
      createRenameConversationTool(host, me),
      createScheduleWorkTool(host, by),
      createListSchedulesTool(host, by, askWindow !== undefined),
      createCancelScheduleTool(host, by),
      createShowToPersonTool(host, me),
      createFindShownTool(host, me),
      ...(askWindow === undefined
        ? []
        : [
            createWaitingForPersonTool(askWindow),
            createOpenInWindowTool(askWindow),
            createAnswerForPersonTool(askWindow),
            createWriteForPersonTool(askWindow, me),
            createPressForPersonTool(askWindow, me),
            createChangeForPersonTool(askWindow),
            createControlForPersonTool(
              askWindow,
              (conversation) => {
                const link = parseLinkTarget(conversation)
                const named = link === null ? conversation : 'label' in link ? link.label : link.id
                return host.whatThePersonCanEnd(
                  host.theConversationAddressed(named, by, me, 'reading'),
                )
              },
              me,
            ),
          ]),
      transcribeRecordingTool(() => host.textOfRecording, {
        said: answer,
        malformed: (problems) => refusalAnswer(refuseTool('malformed-request', { problems })),
        inAFile: (text) => {
          const path = writeTheFullReply('transcribe_recording', text)
          return { path, said: pathSaid(path) }
        },
      }),
    ].map((definition) => {
      const tool = recordsWhatItRefused(
        askWindow !== undefined && NEVER_LOOKED_UP_FIRST.has(definition.name)
          ? { ...definition, readyFromTheStart: true }
          : definition,
      )
      if (
        definition.name !== 'read_agent_rules' &&
        definition.name !== 'write_agent_rules' &&
        definition.name !== 'read_own_notes' &&
        definition.name !== 'write_own_notes'
      )
        return tool
      return {
        ...tool,
        call: (args: Record<string, unknown>) => host.runAgentKnowledgeTool(() => tool.call(args)),
      }
    }),
  }
}
