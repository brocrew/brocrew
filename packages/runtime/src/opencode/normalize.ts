import { isDeepStrictEqual } from 'node:util'
import type { PlanStep, RuntimeEvent } from '../events'
import { wrapUnknown } from '../events'
import { ToolAnswers, type ToolAnswer } from '../tool-answer'
import { MAX_CHANGED_FILES, type FileChange } from '../file-change'
import { qualifyWith } from '../tool-inventory'
import {
  clip,
  isRecord,
  readField,
  readNumber,
  readOptionalString,
  readString,
} from '../wire-values'
import { howItFailed } from './model-failure'
import { mcpToolOf, OPENCODE_TOOL_NAMING } from './tool-naming'

/** Set on the updates of a sub-agent's own session, which arrive in the same stream. */
const CHILD_META = 'opencode/child-session'
/** Set on an update that says a request failed and is tried again. */
const RETRY_META = 'opencode/retry'
const SUMMARY_CHARS = 200

interface Tool {
  name: string
  input: Record<string, unknown>
  said: boolean
}

/** A `message_agent` call's receipt, with what identifies the call it answered. */
export interface MessageReceipt {
  readonly args: unknown
  readonly answer: string
  readonly messageAct: string
}

/**
 * One session's `session/update` notifications as normalized events. Streamed text is joined
 * into one message per provider message id; a tool is announced once its arguments are known,
 * which OpenCode does not send with its first frame.
 */
export class OpencodeNormalizer {
  private message: { id: string; text: string } | null = null
  private thinking = false
  private readonly tools = new Map<string, Tool>()
  private readonly answers = new ToolAnswers()
  /** Receipts of `message_agent` calls, which ACP's tool results have no place for. */
  private receipts: MessageReceipt[] = []

  constructor(
    /** MCP servers declared to the child, so their tools can be named the way the app reads them. */
    private readonly mcpServers: readonly string[],
    /** The model server by the name a person knows. */
    private readonly service: string,
  ) {}

  noteReceipt(receipt: MessageReceipt): void {
    this.receipts.push(receipt)
  }

  /**
   * Sends made together finish in any order, and a refused one has no receipt, so a result is
   * matched by what was sent and what was answered. The tool server is not told the call's id.
   */
  private receiptFor(tool: Tool, answer: string | undefined): string | undefined {
    if (!tool.name.endsWith('__message_agent')) return undefined
    const at = this.receipts.findIndex(
      (one) => one.answer === answer && isDeepStrictEqual(one.args, tool.input),
    )
    return at < 0 ? undefined : this.receipts.splice(at, 1)[0]!.messageAct
  }

  toolAnswer(toolCallId: string): ToolAnswer | null {
    return this.answers.read(toolCallId)
  }

  apply(update: unknown): RuntimeEvent[] {
    if (!isRecord(update)) return [wrapUnknown('opencode', update)]
    const kind = readString(update, 'sessionUpdate')
    const child = isRecord(update['_meta']) && update['_meta'][CHILD_META] !== undefined
    switch (kind) {
      case 'agent_message_chunk':
        // A sub-agent's prose is not this conversation's answer.
        return child ? [] : this.text(update)
      case 'agent_thought_chunk': {
        const text = textOf(update['content'])
        if (child || text === '') return []
        const events = this.endMessage()
        this.thinking = true
        return [...events, { type: 'thinking', phase: 'delta', text }]
      }
      case 'tool_call':
      case 'tool_call_update':
        return this.tool(update)
      case 'usage_update': {
        const used = readNumber(update, 'used')
        const window = readNumber(update, 'size')
        if (used === undefined || window === undefined || window <= 0) return []
        return [
          {
            type: 'context_reading',
            reading: { kind: 'proportional', used, window, windowSource: 'reported' },
            source: 'opencode/usage_update',
          },
        ]
      }
      case 'compaction_update':
        return this.compaction(update)
      case 'session_info_update':
        return child ? [] : this.triesAgain(readField(update['_meta'], RETRY_META))
      // An echo of the input, a summary the app does not show, and settings the handle reads itself.
      case 'user_message_chunk':
      case 'compaction_summary_chunk':
      case 'config_option_update':
      case 'current_mode_update':
      case 'available_commands_update':
        return []
      default:
        return [wrapUnknown('opencode', update, 'unrecognized', kind)]
    }
  }

  private triesAgain(retry: unknown): RuntimeEvent[] {
    const error = readField(retry, 'error')
    const how = howItFailed(error)
    if (how === undefined) return []
    const message = readString(error, 'message')
    const unanswered = { ...how, from: this.service, attempt: readNumber(retry, 'attempt') }
    return [{ type: 'error', message, fatal: false, unanswered }]
  }

  /** Close what is still streaming, at the end of a turn. */
  flush(): RuntimeEvent[] {
    this.receipts = []
    return this.endMessage()
  }

  private text(update: Record<string, unknown>): RuntimeEvent[] {
    const text = textOf(update['content'])
    if (text === '') return []
    const id = readString(update, 'messageId')
    const events = this.message !== null && this.message.id !== id ? this.endMessage() : []
    events.push(...this.endThinking(), { type: 'assistant_delta', text })
    this.message = { id, text: (this.message?.text ?? '') + text }
    return events
  }

  private endThinking(): RuntimeEvent[] {
    if (!this.thinking) return []
    this.thinking = false
    return [{ type: 'thinking', phase: 'complete' }]
  }

  private endMessage(): RuntimeEvent[] {
    const events = this.endThinking()
    if (this.message === null) return events
    const { id, text } = this.message
    this.message = null
    events.push({ type: 'assistant_message', text, ...(id && { messageId: id }) })
    return events
  }

  private tool(update: Record<string, unknown>): RuntimeEvent[] {
    const id = readOptionalString(update, 'toolCallId')
    if (id === undefined) return [wrapUnknown('opencode', update)]
    const events = this.endMessage()
    const tool = this.tools.get(id) ?? { name: 'tool', input: {}, said: false }
    this.tools.set(id, tool)
    const name = readOptionalString(update, 'name')
    if (name !== undefined) tool.name = this.named(name)
    const input = update['rawInput']
    if (isRecord(input) && Object.keys(input).length > 0) tool.input = input
    const status = readString(update, 'status')
    if (status === 'pending' || status === '') return events
    if (!tool.said) {
      tool.said = true
      events.push({ type: 'tool_call', id, name: tool.name, summary: summaryOf(tool) })
    }
    const content = Array.isArray(update['content']) ? update['content'] : []
    const words = content.map((part) => (isRecord(part) ? textOf(part['content']) : ''))
    const text = words.filter((part) => part !== '')
    if (status === 'in_progress') return events
    const ok = status === 'completed'
    this.tools.delete(id)
    this.answers.write(id, text)
    const receipt = ok ? this.receiptFor(tool, text[0]) : undefined
    events.push({
      type: 'tool_result',
      id,
      ok,
      summary: firstLine(text[0] ?? (ok ? 'Done' : 'Failed')),
      ...(receipt && { messageAct: receipt }),
    })
    if (ok) events.push(...fileChanges(content), ...planOf(tool))
    return events
  }

  /** `server_tool` as the app names an MCP tool, `mcp__server__tool`, like the other providers. */
  private named(name: string): string {
    const mcp = mcpToolOf(this.mcpServers, name)
    return mcp === undefined ? name : qualifyWith(OPENCODE_TOOL_NAMING, mcp.server, mcp.tool)
  }

  private compaction(update: Record<string, unknown>): RuntimeEvent[] {
    const status = readString(update, 'status')
    if (status === 'in_progress') return [{ type: 'activity', phase: 'compacting' }]
    if (status === 'completed') {
      const compactionId = readOptionalString(update, 'compactionId')
      return [
        {
          type: 'compaction',
          source: 'opencode/compaction_update',
          ...(compactionId && { compactionId }),
        },
      ]
    }
    if (status !== 'failed') return []
    const error = update['error']
    const message = typeof error === 'string' ? error : 'Compaction failed'
    return [{ type: 'error', message, fatal: false }]
  }
}

function textOf(content: unknown): string {
  return isRecord(content) && content['type'] === 'text' ? readString(content, 'text') : ''
}

function firstLine(text: string): string {
  return clip(text.trim().split('\n', 1)[0] ?? '', SUMMARY_CHARS)
}

/** The argument that says what the call is about, or all of them. */
function summaryOf({ name, input }: Tool): string {
  const told =
    readOptionalString(input, 'command') ??
    readOptionalString(input, 'path') ??
    readOptionalString(input, 'url') ??
    readOptionalString(input, 'pattern') ??
    (Object.keys(input).length > 0 ? JSON.stringify(input) : name)
  return firstLine(told)
}

/** The diffs a finished edit carries, as the files it changed. */
function fileChanges(content: readonly unknown[]): RuntimeEvent[] {
  const changes: FileChange[] = content.flatMap((part) => {
    if (!isRecord(part) || part['type'] !== 'diff') return []
    const path = readOptionalString(part, 'path')
    if (path === undefined) return []
    return [{ path, status: part['oldText'] === null ? 'added' : 'modified' } as const]
  })
  if (changes.length === 0) return []
  return [
    {
      type: 'file_change',
      changes: changes.slice(0, MAX_CHANGED_FILES),
      source: 'opencode/tool_call_update',
    },
  ]
}

/** OpenCode keeps its plan in a tool, `todowrite`, whose arguments are the whole list. */
function planOf({ name, input }: Tool): RuntimeEvent[] {
  if (name !== 'todowrite' || !Array.isArray(input['todos'])) return []
  const steps: PlanStep[] = input['todos'].flatMap((todo) => {
    const text = isRecord(todo) ? readOptionalString(todo, 'content') : undefined
    if (!isRecord(todo) || text === undefined || todo['status'] === 'cancelled') return []
    const status =
      todo['status'] === 'completed'
        ? 'done'
        : todo['status'] === 'in_progress'
          ? 'active'
          : 'pending'
    return [{ text, status }]
  })
  return [{ type: 'plan_update', steps }]
}
