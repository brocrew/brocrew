import type { TranscriptEvent } from '../../../shared/conversation-events'
import type { ResolveImagePath } from '../../archive/transcript-types'

import { wrapUnknown } from '@brobot2/runtime'
import { splitCodexMessage } from './codex-injected'
import { type ImportedEntry, type ImportedTranscript } from '../../archive/transcript-types'
import { isPlainRecord, readString, truncate } from '@brobot2/runtime/wire-values'

/**
 * A rollout is the CLI's own file, not the app-server protocol. `response_item` lines are read
 * because tool calls and their results are only there. `event_msg` repeats messages and
 * reasoning, so only its generated-image lines are read.
 */

type Record_ = Record<string, unknown>

function parseAt(record: Record_): number | null {
  const raw = record['timestamp']
  if (typeof raw !== 'string') return null
  const at = Date.parse(raw)
  return Number.isNaN(at) ? null : at
}

export function messageText(content: unknown): string {
  if (typeof content === 'string') return content
  if (!Array.isArray(content)) return ''
  let text = ''
  for (const block of content) {
    if (!isPlainRecord(block)) continue
    const type = block['type']
    if (type !== 'input_text' && type !== 'output_text' && type !== 'text') continue
    if (typeof block['text'] === 'string') text += block['text']
  }
  return text
}

/**
 * `content` is usually null and `encrypted_content` is opaque, so only `summary[].text` is shown.
 */
function reasoningText(payload: Record_): string {
  const summary = payload['summary']
  if (!Array.isArray(summary)) return ''
  let text = ''
  for (const part of summary) {
    if (isPlainRecord(part) && typeof part['text'] === 'string') text += part['text']
  }
  return text
}

/**
 * `arguments` is a JSON string; if it does not parse or has no `command`, the raw string is used.
 */
function callSummary(payload: Record_): string {
  // A freeform call carries its text as `input`.
  const input = readString(payload, 'input')
  if (input) return truncate(input)
  const raw = readString(payload, 'arguments')
  if (!raw) return ''
  try {
    const parsed: unknown = JSON.parse(raw)
    if (!isPlainRecord(parsed)) return raw
    const command = parsed['command']
    if (Array.isArray(command)) return command.filter((c) => typeof c === 'string').join(' ')
    if (typeof command === 'string') return command
    return raw
  } catch {
    return raw
  }
}

function outputSummary(payload: Record_): string {
  const raw = payload['output']
  if (Array.isArray(raw)) return messageText(raw)
  if (typeof raw !== 'string') return typeof raw === 'undefined' ? '' : JSON.stringify(raw)
  try {
    const parsed: unknown = JSON.parse(raw)
    if (isPlainRecord(parsed) && typeof parsed['output'] === 'string') return parsed['output']
    return raw
  } catch {
    return raw
  }
}

function lineEvents(payload: Record_): TranscriptEvent[] {
  switch (payload['type']) {
    case 'message': {
      const text = messageText(payload['content'])
      if (!text) return []

      if (payload['role'] === 'assistant') return [{ type: 'assistant_message', text }]

      const parts = splitCodexMessage(
        payload['role'],
        text,
        payload['internal_chat_message_metadata_passthrough'],
      )
      const events: TranscriptEvent[] = []

      if (parts.injected) {
        events.push(wrapUnknown('codex', payload, 'echo', 'injected context') as TranscriptEvent)
      }

      if (parts.said !== null) {
        events.push({ type: 'user_turn', text: parts.said, attribution: 'provider_transcript' })
      }
      return events
    }
    case 'reasoning': {
      const text = reasoningText(payload)
      // A reasoning item with nothing readable still says it thought, so it is marked redacted.
      return [{ type: 'thinking', phase: 'complete', ...(text ? { text } : { redacted: true }) }]
    }
    case 'function_call':
    case 'custom_tool_call': {
      const id = readString(payload, 'call_id')
      if (!id) return []
      return [
        {
          type: 'tool_call',
          id,
          name: readString(payload, 'name') || 'tool',
          summary: callSummary(payload),
        },
      ]
    }
    case 'function_call_output':
    case 'custom_tool_call_output': {
      const id = readString(payload, 'call_id')
      if (!id) return []
      // Success is not read from the line, so every result is marked ok.
      return [{ type: 'tool_result', id, summary: outputSummary(payload), ok: true }]
    }
    default:
      return []
  }
}

export interface CodexImportOptions {
  resolveImage?: ResolveImagePath | undefined
}

const MAX_IMAGE_ID_CHARS = 200

/**
 * `result` holds the whole image as base64 and is not read; the file is found from `call_id`
 * and `saved_path`.
 */
function imageEvent(payload: Record_, resolveImage?: ResolveImagePath): TranscriptEvent[] {
  const imageId = readString(payload, 'call_id')
  // An oversized id is refused, not truncated: a shortened id would name the wrong file.
  if (!imageId || imageId.length > MAX_IMAGE_ID_CHARS) return []
  const savedPath = readString(payload, 'saved_path')
  const path = resolveImage?.({ imageId, ...(savedPath ? { savedPath } : {}) }) ?? null
  const prompt = truncate(readString(payload, 'revised_prompt').trim())
  return [
    {
      type: 'image',
      imageId,
      ...(path ? { path } : {}),
      ...(prompt ? { prompt } : {}),
    },
  ]
}

/**
 * Codex writes a generated image as `image_generation_end` or as a completed `ImageGeneration`
 * item whose id is `id`; the item's `result` is left out.
 */
function generatedImage(payload: Record_): Record_ | null {
  if (payload['type'] === 'image_generation_end') return payload
  const item = payload['item']
  if (
    payload['type'] !== 'item_completed' ||
    !isPlainRecord(item) ||
    item['type'] !== 'ImageGeneration'
  )
    return null
  return {
    call_id: item['id'],
    saved_path: item['saved_path'],
    revised_prompt: item['revised_prompt'],
  }
}

/**
 * Lines before the first readable `timestamp` take `fallbackAt`. `unreadable` counts non-blank
 * lines that are not a JSON object.
 */
export function importCodexRollout(
  frames: string[],
  fallbackAt: number,
  options: CodexImportOptions = {},
): ImportedTranscript {
  const entries: ImportedEntry[] = []
  let unreadable = 0
  let lastAt = fallbackAt

  for (const frame of frames) {
    if (frame.trim() === '') continue
    let record: unknown
    try {
      record = JSON.parse(frame)
    } catch {
      unreadable += 1
      continue
    }
    if (!isPlainRecord(record)) {
      unreadable += 1
      continue
    }
    const at = parseAt(record)
    if (at !== null) lastAt = at
    const payload = record['payload']
    if (!isPlainRecord(payload)) continue
    // `event_msg` repeats `response_item` apart from generated images.
    if (record['type'] === 'event_msg') {
      const image = generatedImage(payload)
      if (image === null) continue
      for (const event of imageEvent(image, options.resolveImage))
        entries.push({ at: lastAt, event })
      continue
    }
    // Other line types (`session_meta`, `turn_context`) are configuration, not conversation.
    if (record['type'] !== 'response_item') continue
    for (const event of lineEvents(payload)) entries.push({ at: lastAt, event })
  }

  // Unlike the Claude importer, no edit state carries between calls.
  return { entries, unreadable, lastAt, edits: undefined }
}
