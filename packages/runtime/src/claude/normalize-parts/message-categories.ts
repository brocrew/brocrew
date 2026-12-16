import type {
  SystemSubtype,
  NonContentMessageType,
  StreamEventType,
  BlockDeltaType,
} from '../message-types'
import type { UnknownCategory } from '../../events'
import { isRecord } from '../../wire-values'

export function messageTypeCategory(type: NonContentMessageType): UnknownCategory {
  switch (type) {
    case 'tool_progress':
    case 'tool_use_summary':
      return 'activity'
    case 'rate_limit_event':
    case 'auth_status':
    case 'conversation_reset':
      return 'lifecycle'
    case 'prompt_suggestion':
      return 'echo'
    default:
      return assertMessageTypeExhaustive(type)
  }
}

function assertMessageTypeExhaustive(type: never): UnknownCategory {
  void type
  return 'unrecognized'
}

export function hasRequiredStreamFields(
  type: StreamEventType,
  event: Record<string, unknown>,
): boolean {
  const hasIndex = typeof event['index'] === 'number'
  switch (type) {
    case 'message_start':
      return isRecord(event['message'])
    case 'message_delta':
      return isRecord(event['delta'])
    case 'message_stop':
      return true
    case 'content_block_start':
      return hasIndex && isRecord(event['content_block'])
    case 'content_block_delta':
      return hasIndex && isRecord(event['delta'])
    case 'content_block_stop':
      return hasIndex
    default:
      return assertStreamFieldsExhaustive(type)
  }
}

function assertStreamFieldsExhaustive(type: never): boolean {
  void type
  return false
}

export function streamEventCategory(
  type: Exclude<StreamEventType, 'content_block_delta'>,
): UnknownCategory {
  switch (type) {
    case 'message_start':
    case 'message_delta':
    case 'message_stop':
    case 'content_block_start':
    case 'content_block_stop':
      return 'lifecycle'
    default: {
      // Exhaustive: a stream-event type this switch does not name is a compile error here.
      const unnamed: never = type
      void unnamed
      return 'unrecognized'
    }
  }
}

export function blockDeltaCategory(type: Exclude<BlockDeltaType, 'text_delta'>): UnknownCategory {
  switch (type) {
    case 'thinking_delta':
      return 'reasoning'
    case 'input_json_delta':
    case 'citations_delta':
      return 'activity'
    case 'signature_delta':
    case 'compaction_delta':
      return 'lifecycle'
    default:
      return assertBlockDeltaExhaustive(type)
  }
}

function assertBlockDeltaExhaustive(type: never): UnknownCategory {
  void type
  return 'unrecognized'
}

export function systemCategory(
  subtype: Exclude<SystemSubtype, 'init' | 'compact_boundary' | 'session_writes_lost'>,
): UnknownCategory {
  switch (subtype) {
    case 'thinking_tokens':
      return 'reasoning'
    case 'session_state_changed':
    case 'worker_shutting_down':
    case 'files_persisted':
    case 'commands_changed':
    case 'background_tasks_changed':
    case 'plugin_install':
    case 'api_retry':
      return 'lifecycle'
    case 'status':
    case 'task_started':
    case 'task_updated':
    case 'task_progress':
    case 'task_notification':
    case 'hook_started':
    case 'hook_progress':
    case 'hook_response':
    case 'control_request_progress':
    case 'local_command_output':
    case 'memory_recall':
    case 'elicitation_complete':
    case 'notification':
    case 'permission_denied':
    case 'mirror_error':
    case 'model_refusal_fallback':
    case 'model_refusal_no_fallback':
    case 'informational':
      return 'activity'
    default:
      return assertSubtypeExhaustive(subtype)
  }
}

function assertSubtypeExhaustive(subtype: never): UnknownCategory {
  void subtype
  return 'unrecognized'
}
