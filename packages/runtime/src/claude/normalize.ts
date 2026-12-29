import { splitQualified } from '@brobot2/shared/tool-naming'
import { CLAUDE_TOOL_NAMING } from './tool-naming'
import { providerBlockPresentation } from '../provider-block'
import type { SDKMessage } from '@anthropic-ai/claude-agent-sdk'
import type { NonContentMessageType, StreamEventType, BlockDeltaType } from './message-types'
import { wrapUnknown, type RuntimeEvent, type UnknownCategory } from '../events'
import { assistantErrorWords, claudeGaveUp, isCredentialFailure } from './assistant-error'
import { AnnouncedCli, isTheClisNotice, recognisedRefusal } from './provider-refusal'
import { BackgroundTasks } from './background-tasks'
import { boundCommands, type ProviderCommand } from '../provider-commands'
import { CLAUDE_COMMAND_PREFIX } from './command-prefix'
import { takeAssistantNotice } from './assistant-notice'
import { assistantPieces, isFinalAssistantMessage } from './assistant-content'
import { decodeClaudeLimitFrame, rateLimitNotice } from './limit-frame'
import { summarizeToolInput, summarizeToolResult, textParts } from './tool-summary'
import { FileEdits } from './file-edits'
import { summaryEvents } from './summary-events'
import { ClaudeMemoryStore } from './memory-store'
import { ClaudeContextWindow } from './context-window'
import { SubAgentTasks } from './sub-agent-tasks'
import { ToolAnswers } from '../tool-answer'
import type { ClaudeMessageReceipts } from './message-receipts'
import { WorkflowTasks } from './workflow-tasks'
import type { ClaudeFinalAnswers } from './final-answers'
import { isRecord, readField, readNumber, readString } from '../wire-values'
import { backgroundWorkEvents } from './normalize-parts/background-work-events'
import { subAgentEvent, workflowRunEvent } from './normalize-parts/task-events'
import { KEPT_BY_THE_APP } from './own-notices'
import {
  informationalLevel,
  informationalWarning,
  aRepositoryChange,
  apiRetryMessage,
  claudeBlock,
  refusalNotice,
  claudeUnanswered,
} from './normalize-parts/system-notices'
import {
  messageTypeCategory,
  hasRequiredStreamFields,
  streamEventCategory,
  blockDeltaCategory,
  systemCategory,
} from './normalize-parts/message-categories'

export { TOOL_SUMMARY_MAX } from './tool-summary'
export { claudeBlock } from './normalize-parts/system-notices'
export {
  claudeSessionRef,
  claudeConversationReset,
  refAfterReset,
  ClaudeLimitWatch,
  ClaudeRefusalWatch,
  claudeResultOutcome,
} from './normalize-parts/turn-outcome'

export function normalizeMessage(
  message: SDKMessage,
  tasks: SubAgentTasks = new SubAgentTasks(),
  edits: FileEdits = new FileEdits(),
  runs: WorkflowTasks = new WorkflowTasks(),
  background: BackgroundTasks = new BackgroundTasks(),
  memory: ClaudeMemoryStore = new ClaudeMemoryStore(),
  answers: ToolAnswers = new ToolAnswers(),
  announced: AnnouncedCli = new AnnouncedCli(),
  receipts?: ClaudeMessageReceipts,
  finalAnswers?: ClaudeFinalAnswers,
  context = new ClaudeContextWindow(),
  limitFrame = decodeClaudeLimitFrame(message),
): RuntimeEvent[] {
  const finalAnswer = finalAnswers?.observe(message)
  memory.noteInit(message)
  announced.noteInit(message)
  switch (message.type) {
    case 'assistant': {
      const events: RuntimeEvent[] = []
      const content = message.message.content
      const parent = subAgentParent(message)
      const final = isFinalAssistantMessage({
        stopReason: message.message.stop_reason,
        error: message.error,
        aborted: message.aborted,
        content,
      })
      const credential = typeof message.error === 'string' && isCredentialFailure(message.error)
      const messageId = finalAnswers?.messageId(message)
      for (const piece of assistantPieces(content)) {
        if (piece.kind === 'text') {
          events.push({
            type: 'assistant_message',
            text: piece.text,
            ...(final ? { phase: 'final' as const } : {}),
            ...(messageId === undefined ? {} : { messageId }),
            ...(parent ? { parentToolCallId: parent } : {}),
          })
          continue
        }
        const { id, name, input } = piece
        receipts?.called(id, name, message.parent_tool_use_id)
        const runFacts = background.called(id, name, input)
        const memoryPath = memory.target(input)
        const displayName = splitQualified(CLAUDE_TOOL_NAMING, name)?.tool
        events.push({
          type: 'tool_call',
          ...(runFacts?.kind === 'command' ? { run: runFacts } : {}),
          id,
          name,
          ...(displayName === undefined ? {} : { displayName }),
          summary: summarizeToolInput(name, input),
          ...(memoryPath === null ? {} : { memoryPath }),
          ...(parent ? { parentToolCallId: parent } : {}),
        })
        edits.called(id, name, input)
      }
      const theClisNotice = isTheClisNotice(message)
      if (typeof message.error === 'string' || theClisNotice) {
        const notice = theClisNotice ? takeAssistantNotice(events) : ''
        const said = notice.trim() ? notice : assistantErrorWords(message.error ?? 'unknown')
        if (credential) {
          events.push({ type: 'error', message: said, fatal: true, cause: 'auth_stale' })
        } else {
          const refusal = notice.trim() ? recognisedRefusal(notice, announced) : null
          const unanswered = parent ? undefined : claudeGaveUp(notice)
          events.push({
            type: 'error',
            message: said,
            fatal: false,
            ...(refusal === null ? {} : { refusal }),
            ...(message.error === 'billing_error' ? { billingRefused: true as const } : {}),
            ...(unanswered && { unanswered }),
          })
        }
      }
      return finalAnswer == null ? events : [...events, finalAnswer]
    }

    case 'stream_event': {
      const event: unknown = message.event
      if (!isRecord(event) || typeof event['type'] !== 'string') {
        return [wrapUnknown('claude', message, 'unrecognized', 'malformed stream frame')]
      }
      if (event['type'] === 'ping') return [aPassingFragment(message, 'lifecycle', 'ping')]
      const eventType = event['type'] as StreamEventType
      if (!hasRequiredStreamFields(eventType, event))
        return [wrapUnknown('claude', message, 'unrecognized', `${eventType} (incomplete)`)]
      if (eventType !== 'content_block_delta') {
        return [
          ...contextReading(message, eventType, event, context),
          ...(finalAnswer == null ? [] : [finalAnswer]),
          aPassingFragment(message, streamEventCategory(eventType), eventType),
        ]
      }
      const delta = event['delta']
      if (!isRecord(delta) || typeof delta['type'] !== 'string') {
        return [wrapUnknown('claude', message, 'unrecognized', 'content_block_delta (malformed)')]
      }
      const deltaType = delta['type'] as BlockDeltaType
      if (deltaType === 'text_delta') {
        const text = delta['text']
        if (typeof text !== 'string')
          return [wrapUnknown('claude', message, 'unrecognized', 'text_delta (malformed)')]
        if (!text) return []
        // A child's words reach its card with its completed message; its delta is not the parent's.
        if (subAgentParent(message)) return [aPassingFragment(message, 'activity', deltaType)]
        return [{ type: 'assistant_delta', text }]
      }
      const thinkingInWords =
        deltaType === 'thinking_delta' &&
        typeof delta['thinking'] === 'string' &&
        delta['thinking'] !== ''
      return [
        ...compactingActivity(message, deltaType),
        thinkingInWords
          ? wrapUnknown('claude', message, blockDeltaCategory(deltaType), deltaType)
          : aPassingFragment(message, blockDeltaCategory(deltaType), deltaType),
      ]
    }

    case 'user': {
      const events: RuntimeEvent[] = []
      const content = message.message.content
      const parent = subAgentParent(message)
      if (Array.isArray(content)) {
        for (const block of content) {
          if (!isRecord(block)) continue
          if (block['type'] === 'tool_result' && typeof block['tool_use_id'] === 'string') {
            const ok = block['is_error'] !== true
            const detachedAs = background.detachedAs(block['tool_use_id'])
            const parts = textParts(block['content'])
            const run = !detachedAs
              ? background.resultFor(block['tool_use_id'], block['content'], ok)
              : undefined
            if (!detachedAs) background.releaseCall(block['tool_use_id'])
            answers.write(block['tool_use_id'], parts)
            const soleResult =
              content.filter((part) => isRecord(part) && part['type'] === 'tool_result').length ===
              1
            const machineReply = block['content']
            const textOnly =
              Array.isArray(machineReply) &&
              machineReply.every((part: unknown) => isRecord(part) && part['type'] === 'text')
            const messageAct = receipts?.settled(
              block['tool_use_id'],
              message.parent_tool_use_id,
              ok && soleResult && textOnly,
              message.tool_use_result,
              parts,
            )
            events.push({
              type: 'tool_result',
              ...(run ? { run } : {}),
              id: block['tool_use_id'],
              summary: summarizeToolResult(block['content']),
              ok,
              ...(messageAct === undefined ? {} : { messageAct }),
              ...(parent ? { parentToolCallId: parent } : {}),
              ...(detachedAs ? { backgrounded: true, backgroundId: detachedAs } : {}),
            })
            const edit = edits.settled(block['tool_use_id'], ok)
            if (edit)
              events.push({ type: 'file_change', changes: [edit.change], source: edit.tool })
          }
        }
      }
      return events
    }

    case 'system': {
      const summary = summaryEvents(message)
      if (summary !== null) return summary
      if (message.subtype === 'init') {
        if (!subAgentParent(message)) context.selectModel(message.model)
        if (!background.processRestarted()) return []
        return [{ type: 'background_work', running: [], source: message.subtype }]
      }
      if (message.subtype === 'api_retry') {
        return [
          {
            type: 'error',
            message: apiRetryMessage(message),
            fatal: false,
            ...claudeUnanswered(message),
          },
        ]
      }
      if (message.subtype === 'session_writes_lost') {
        const lost = message.lost
          .map((part) => (part === 'transcript' ? 'conversation history' : 'global settings'))
          .join(' and ')
        const reason =
          message.error_code === 'EDQUOT' ? 'the disk quota was used up' : 'the disk was full'
        return [
          {
            type: 'error',
            message:
              `Claude Code couldn't save ${lost} because ${reason}.` +
              (message.lost.includes('transcript')
                ? ' Resuming affected conversations may miss part of their history.'
                : ''),
            fatal: false,
          },
          wrapUnknown('claude', message, 'lifecycle', message.subtype),
        ]
      }
      if (message.subtype === 'model_refusal_no_fallback') {
        return [
          {
            type: 'error',
            message: refusalNotice(message),
            fatal: false,
            presentation: providerBlockPresentation(claudeBlock(message)),
          },
        ]
      }
      // The app kept Claude's own notice, so there is nothing here to tell anybody.
      if (
        message.subtype === 'informational' &&
        readString(message, 'content').includes(KEPT_BY_THE_APP)
      )
        return []
      if (message.subtype === 'informational' && informationalLevel(message) === 'warning') {
        return [{ type: 'error', message: informationalWarning(message), fatal: false }]
      }
      if (message.subtype === 'thinking_tokens') {
        const tokens = readNumber(message, 'estimated_tokens')
        return [
          {
            type: 'thinking',
            phase: 'delta',
            redacted: true,
            ...(tokens !== undefined ? { tokens } : {}),
          },
          { type: 'activity', phase: 'thinking' },
        ]
      }
      const status = readString(message, 'status')
      if (message.subtype === 'status' && status === 'requesting') {
        return [{ type: 'activity', phase: 'waiting' }]
      }
      if (message.subtype === 'status' && status === 'compacting' && !subAgentParent(message)) {
        return [{ type: 'activity', phase: 'compacting' }]
      }
      if (message.subtype === 'compact_boundary') {
        const meta = readField(message, 'compact_metadata')
        const before = readNumber(meta, 'pre_tokens')
        const after = readNumber(meta, 'post_tokens')
        const trigger = readString(meta, 'trigger')
        const parent = subAgentParent(message)
        return [
          {
            type: 'compaction',
            ...(parent ? { parentToolCallId: parent } : {}),
            ...(before !== undefined ? { before } : {}),
            ...(after !== undefined ? { after } : {}),
            ...(trigger === 'manual' || trigger === 'auto' ? { trigger } : {}),
            source: message.subtype,
          },
          ...(after !== undefined && !subAgentParent(message)
            ? [
                {
                  type: 'context_reading' as const,
                  reading: context.reading(after),
                  source: message.subtype,
                },
              ]
            : []),
        ]
      }
      if ((message as { readonly subtype: string }).subtype === 'vcs_state_changed') {
        return [wrapUnknown('claude', message, 'lifecycle', aRepositoryChange(message))]
      }
      const background_ = [
        ...backgroundWorkEvents(message, background),
        ...providerCommandsEvents(message),
      ]
      const ran = workflowRunEvent(message, runs, background)
      if (ran) return [...background_, ran]
      const dispatched = subAgentEvent(message, tasks, background)
      if (dispatched) return [...background_, dispatched]
      const category = systemCategory(message.subtype)
      return [...background_, wrapUnknown('claude', message, category, message.subtype)]
    }

    case 'result': {
      const reading = context.learn(readField(message, 'modelUsage'))
      return reading === null ? [] : [{ type: 'context_reading', reading, source: 'result' }]
    }

    case 'rate_limit_event': {
      const notice = limitFrame === null ? null : rateLimitNotice(limitFrame)
      const said =
        notice ?? wrapUnknown('claude', message, messageTypeCategory(message.type), message.type)
      const readings = limitFrame?.readings ?? []
      return readings.length === 0 ? [said] : [said, { type: 'provider_usage', readings }]
    }

    default:
      break
  }
  if ((message as { readonly type: string }).type === 'command_lifecycle') {
    return [wrapUnknown('claude', message, 'lifecycle', 'command_lifecycle')]
  }
  return [
    wrapUnknown(
      'claude',
      message,
      messageTypeCategory(message.type as NonContentMessageType),
      message.type,
    ),
  ]
}

function aPassingFragment(
  message: SDKMessage,
  category: UnknownCategory,
  label: string,
): RuntimeEvent {
  const fragment = wrapUnknown('claude', message, category, label)
  return fragment.type === 'unknown' && category !== 'unrecognized'
    ? { ...fragment, passing: true }
    : fragment
}

function subAgentParent(message: SDKMessage): string {
  return readString(message, 'parent_tool_use_id')
}

function providerCommandsEvents(message: Extract<SDKMessage, { type: 'system' }>): RuntimeEvent[] {
  if (message.subtype !== 'commands_changed') return []
  const raw = readField(message, 'commands')
  if (!Array.isArray(raw)) return []
  const { commands, dropped } = boundCommands(raw.map(readCommand))
  return [
    {
      type: 'provider_commands',
      commands,
      prefix: CLAUDE_COMMAND_PREFIX,
      ...(dropped > 0 ? { dropped } : {}),
      source: message.subtype,
    },
  ]
}

export function readCommand(row: unknown): ProviderCommand {
  const aliases = readField(row, 'aliases')
  return {
    name: readString(row, 'name'),
    ...(readString(row, 'description') ? { description: readString(row, 'description') } : {}),
    ...(readString(row, 'argumentHint') ? { argumentHint: readString(row, 'argumentHint') } : {}),
    ...(Array.isArray(aliases)
      ? { aliases: aliases.filter((alias): alias is string => typeof alias === 'string') }
      : {}),
  }
}

function contextReading(
  message: SDKMessage,
  eventType: StreamEventType,
  event: Record<string, unknown>,
  context: ClaudeContextWindow,
): RuntimeEvent[] {
  if (subAgentParent(message)) return []
  if (eventType === 'message_start')
    context.startMessage(readString(readField(event, 'message'), 'model'))
  const usage =
    eventType === 'message_start'
      ? readField(readField(event, 'message'), 'usage')
      : eventType === 'message_delta'
        ? readField(event, 'usage')
        : undefined
  if (!isRecord(usage)) return []
  const input = [
    readNumber(usage, 'input_tokens'),
    readNumber(usage, 'cache_creation_input_tokens'),
    readNumber(usage, 'cache_read_input_tokens'),
  ]
  if (!input.some((part) => part !== undefined)) return []
  const used = [...input, readNumber(usage, 'output_tokens')].reduce<number>(
    (sum, part) => sum + (part ?? 0),
    0,
  )
  return [
    {
      type: 'context_reading',
      reading: context.reading(used),
      source: eventType,
      modelRequest: true,
    },
  ]
}

function compactingActivity(
  message: SDKMessage,
  type: Exclude<BlockDeltaType, 'text_delta'>,
): RuntimeEvent[] {
  if (subAgentParent(message)) return []
  return type === 'compaction_delta' ? [{ type: 'activity', phase: 'compacting' }] : []
}
