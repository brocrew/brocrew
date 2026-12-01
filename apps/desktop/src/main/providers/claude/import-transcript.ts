import type { TranscriptEvent } from '../../../shared/conversation-events'
import type { ImportedEntry, ImportedTranscript } from '../../archive/transcript-types'
import {
  assistantErrorWords,
  ClaudeToolRuns,
  FileEdits,
  summarizeToolInput,
  summarizeToolResult,
  takeAssistantNotice,
  THE_CLIS_OWN_MODEL,
} from '@brobot2/runtime/claude'
import { wrapUnknown, type RuntimeEvent } from '@brobot2/runtime'
import { isPlainRecord, isRecord } from '@brobot2/runtime/wire-values'
import { textOf } from '../../archive/turn-reading'
import { isHandedOver } from './turn-reading'

type Record_ = Record<string, unknown>

interface ImportState {
  edits: FileEdits
  runs: ClaudeToolRuns
}

export function importClaudeTranscript(
  frames: string[],
  fallbackAt: number,
  carry?: object,
): ImportedTranscript {
  const entries: ImportedEntry[] = []
  let unreadable = 0
  let at = fallbackAt
  const state = (carry as ImportState | undefined) ?? {
    edits: new FileEdits(),
    runs: new ClaudeToolRuns(),
  }

  for (const frame of frames) {
    let record: unknown
    try {
      record = JSON.parse(frame)
    } catch {
      record = undefined
    }
    // A line that parses but is no record is as unreadable as one that does not parse.
    if (!isPlainRecord(record)) {
      unreadable++
      continue
    }
    at = recordTime(record) ?? at
    for (const event of recordToEvents(record, state)) entries.push({ at, event })
  }

  return { entries, unreadable, lastAt: at, edits: state }
}

function recordTime(record: Record_): number | null {
  const raw = record['timestamp']
  if (typeof raw !== 'string') return null
  const parsed = Date.parse(raw)
  return Number.isFinite(parsed) ? parsed : null
}

function recordToEvents(record: Record_, state: ImportState): TranscriptEvent[] {
  switch (record['type']) {
    case 'assistant':
      return assistantEvents(record, state)
    case 'user':
      return userEvents(record, state)
    case 'queue-operation':
    case 'last-prompt':
      return [chatter(record, 'lifecycle')]
    case 'ai-title':
    case 'attachment':
      return [chatter(record, 'activity')]
    default:
      return [chatter(record, 'unrecognized')]
  }
}

function assistantEvents(record: Record_, state: ImportState): TranscriptEvent[] {
  const events: TranscriptEvent[] = []
  const content = messageContent(record)
  const message = record['message']
  const final =
    isRecord(message) &&
    message['stop_reason'] === 'end_turn' &&
    record['error'] === undefined &&
    record['aborted'] !== true &&
    (typeof content === 'string' ||
      (Array.isArray(content) &&
        !content.some((block) => isRecord(block) && block['type'] === 'tool_use')))
  let run = ''
  const flush = (): void => {
    if (run)
      events.push({
        type: 'assistant_message',
        text: run,
        ...(final ? { phase: 'final' as const } : {}),
      })
    run = ''
  }

  if (typeof content === 'string') {
    run = content
  } else if (Array.isArray(content)) {
    for (const block of content) {
      if (!isRecord(block)) continue
      if (block['type'] === 'text' && typeof block['text'] === 'string') {
        run += block['text']
      } else if (block['type'] === 'tool_use' && typeof block['id'] === 'string') {
        flush()
        const name = typeof block['name'] === 'string' ? block['name'] : 'tool'
        const runFacts = state.runs.called(block['id'], name, block['input'])
        events.push({
          type: 'tool_call',
          ...(runFacts?.kind === 'command' ? { run: runFacts } : {}),
          id: block['id'],
          name,
          summary: summarizeToolInput(name, block['input']),
        })
        state.edits.called(block['id'], name, block['input'])
      }
    }
  }
  flush()

  const error = isRecord(message) ? record['error'] : undefined
  const theClis = isRecord(message) && message['model'] === THE_CLIS_OWN_MODEL
  const theClisNotice =
    theClis && (typeof error === 'string' || record['isApiErrorMessage'] === true)
  if (typeof error === 'string' || theClisNotice) {
    const notice = theClisNotice ? takeAssistantNotice(events) : ''
    events.push({
      type: 'error',
      message: notice.trim()
        ? notice
        : assistantErrorWords(typeof error === 'string' ? error : 'unknown'),
      fatal: false,
    })
  }
  return events
}

function userEvents(record: Record_, state: ImportState): TranscriptEvent[] {
  const content = messageContent(record)

  if (typeof content === 'string') {
    return content.trim() === '' ? [] : [userTurn(record, content)]
  }
  if (!Array.isArray(content)) return []
  // Text beside an image is the person's own prompt, read as live turn reading reads it.
  if (isHandedOver(record)) return [userTurn(record, textOf(content))]

  const events: TranscriptEvent[] = []
  let injected = false
  for (const block of content) {
    if (!isRecord(block)) continue
    if (block['type'] === 'tool_result' && typeof block['tool_use_id'] === 'string') {
      const ok = block['is_error'] !== true
      const run = state.runs.resultFor(block['tool_use_id'], block['content'], ok)
      state.runs.releaseCall(block['tool_use_id'])
      events.push({
        type: 'tool_result',
        ...(run ? { run } : {}),
        id: block['tool_use_id'],
        summary: summarizeToolResult(block['content']),
        ok,
      })
      const edit = state.edits.settled(block['tool_use_id'], ok)
      if (edit) events.push({ type: 'file_change', changes: [edit.change], source: edit.tool })
    } else if (block['type'] === 'text' && typeof block['text'] === 'string') {
      injected = true
    }
  }
  if (injected) events.unshift(chatter(record, 'echo'))
  return events
}

function userTurn(record: Record_, text: string): TranscriptEvent {
  return record['isMeta'] === true
    ? chatter(record, 'echo')
    : { type: 'user_turn', text, attribution: 'provider_transcript' }
}

function chatter(
  record: Record_,
  category: 'lifecycle' | 'activity' | 'echo' | 'unrecognized',
): Extract<RuntimeEvent, { type: 'unknown' }> {
  const label = typeof record['type'] === 'string' ? record['type'] : 'record'
  return wrapUnknown('claude', record, category, label) as Extract<
    RuntimeEvent,
    { type: 'unknown' }
  >
}

function messageContent(record: Record_): unknown {
  const message = record['message']
  return isRecord(message) ? message['content'] : undefined
}
