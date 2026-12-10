import type { ProviderCommand } from '../../provider-commands'
import { isRecord, readField, readString, truncate } from '../../wire-values'
import type { DynamicToolCallOutputContentItem } from '../protocol/v2/DynamicToolCallOutputContentItem'

/** Names no kind, so an unrecognized item type never shows up as row content. */
export const UNSUMMARISED_TOOL_KIND = 'a tool call this app cannot describe yet'

/** `'done'` (Claude's word for a textless result) also covers `contentItems: null`. */
function dynamicResultSummary(item: Record<string, unknown>): string {
  const content = item['contentItems']
  if (!Array.isArray(content)) return 'done'
  let notWords = ''
  for (const one of content) {
    if (!isRecord(one)) continue
    const kind = one['type']
    if (kind === 'inputText') {
      const text = typeof one['text'] === 'string' ? oneLine(one['text']) : ''
      if (text) return boundedSummary(text)
      continue
    }
    // `Object.hasOwn`, not `in`: `'toString' in NON_TEXT_ANSWER` is true through the prototype chain.
    // The non-text word is remembered rather than returned, so a later readable text item still wins.
    if (!notWords && typeof kind === 'string' && Object.hasOwn(NON_TEXT_ANSWER, kind)) {
      notWords =
        NON_TEXT_ANSWER[kind as Exclude<DynamicToolCallOutputContentItem['type'], 'inputText'>]
    }
  }
  return notWords || 'done'
}

/**
 * Keyed on every non-text arm of `DynamicToolCallOutputContentItem`, so a new arm fails to
 * compile. Names what arrived, not its URL.
 */
const NON_TEXT_ANSWER: Readonly<
  Record<Exclude<DynamicToolCallOutputContentItem['type'], 'inputText'>, string>
> = {
  inputImage: 'an image',
  inputAudio: 'audio',
}

/** {@link truncate}'s default, named because {@link boundedSummary} has to state it on the row. */
const SUMMARY_CAP = 200

/** States the full length when it cuts, so a slightly long text differs from a huge one. */
function boundedSummary(text: string): string {
  if (text.length <= SUMMARY_CAP) return text
  return `${truncate(text, SUMMARY_CAP)} (${SUMMARY_CAP} of ${text.length} characters)`
}

/** Collapse whitespace so the text fits the one-line row (`.tool-summary` is nowrap). */
function oneLine(text: string): string {
  return text.replace(/\s+/g, ' ').trim()
}

/** Empty means the row shows the tool name alone. */
export function argumentsSummary(item: Record<string, unknown>): string {
  const args = item['arguments']
  if (args === undefined || args === null) return ''
  let json: string | undefined
  try {
    json = JSON.stringify(args)
  } catch {
    json = undefined // circular or otherwise unserializable — not something to guess at
  }
  return json === undefined ? '' : boundedSummary(json)
}

export function resultSummary(
  type: string,
  item: Record<string, unknown>,
  calledWith: string,
): string {
  if (type === 'mcpToolCall') return mcpResultSummary(item)
  if (type === 'dynamicToolCall') return dynamicResultSummary(item)
  return calledWith
}

/**
 * `error` is read first because a transport failure leaves no usable result. A bare-string
 * `error` is accepted, as {@link hasReportedError} does.
 */
function mcpResultSummary(item: Record<string, unknown>): string {
  const error = item['error']
  if (typeof error === 'string' && error) return boundedSummary(oneLine(error))
  const message = readString(error, 'message')
  if (message) return boundedSummary(oneLine(message))
  const result = readField(item, 'result')
  const text = mcpResultText(readField(result, 'content'))
  if (text) return boundedSummary(oneLine(text))
  // `structuredContent` second: the text blocks are the readable half, but a server that sends only
  // the structured half must still say something.
  const structured = readField(result, 'structuredContent')
  if (structured !== undefined && structured !== null) {
    try {
      const json = JSON.stringify(structured)
      if (json !== undefined) return boundedSummary(json)
    } catch {
      // Unserializable: fall through to the word below.
    }
  }
  // Claude's own word for a result with no text (`summarizeToolResult`).
  return 'done'
}

/**
 * Every text part of a dynamic or MCP tool answer, uncut, plus an MCP `structuredContent` as
 * JSON. Non-text items are left out. `null` when the item is another kind or has no result.
 */
export function codexToolAnswerParts(item: unknown): readonly string[] | null {
  if (!isRecord(item)) return null
  if (item['type'] === 'dynamicToolCall') {
    const content = item['contentItems']
    if (!Array.isArray(content)) return null
    const parts: string[] = []
    for (const one of content) {
      if (!isRecord(one) || one['type'] !== 'inputText') continue
      if (typeof one['text'] === 'string') parts.push(one['text'])
    }
    return parts
  }
  if (item['type'] === 'mcpToolCall') {
    const result = readField(item, 'result')
    if (result === undefined || result === null) return null
    const parts: string[] = []
    const content = readField(result, 'content')
    if (typeof content === 'string') parts.push(content)
    else if (Array.isArray(content)) {
      for (const block of content) {
        if (isRecord(block) && block['type'] === 'text' && typeof block['text'] === 'string') {
          parts.push(block['text'])
        }
      }
    }
    const machineHalf = readField(result, 'structuredContent')
    if (machineHalf !== undefined && machineHalf !== null) {
      try {
        const encoded = JSON.stringify(machineHalf)
        if (encoded !== undefined) parts.push(encoded)
      } catch {
        // Unserializable: the text blocks above are still the answer; no invented word.
      }
    }
    return parts
  }
  return null
}

function mcpResultText(content: unknown): string {
  if (typeof content === 'string') return content
  if (!Array.isArray(content)) return ''
  let out = ''
  for (const block of content) {
    if (isRecord(block) && block['type'] === 'text' && typeof block['text'] === 'string') {
      out += block['text']
    }
  }
  return out
}

/**
 * `interface.shortDescription` is written for a person; `description`, the model's trigger, is
 * the fallback. `SkillMetadata` has no argumentHint or aliases.
 */
export function readCodexSkill(skill: unknown): ProviderCommand {
  const short = readString(readField(skill, 'interface'), 'shortDescription')
  const described = short || readString(skill, 'description')
  const path = readString(skill, 'path')
  const full = readString(skill, 'description')
  return {
    name: readString(skill, 'name'),
    ...(described ? { description: described } : {}),
    // Its file, and the full description the model is given.
    ...(path
      ? {
          skill: {
            path,
            scope: readString(skill, 'scope'),
            ...(full ? { description: full } : {}),
          },
        }
      : {}),
  }
}
