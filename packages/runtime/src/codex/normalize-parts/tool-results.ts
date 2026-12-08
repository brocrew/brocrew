import type { ProviderCommand } from '../../provider-commands'
import { isRecord, readField, readString, truncate } from '../../wire-values'
import type { DynamicToolCallOutputContentItem } from '../protocol/v2/DynamicToolCallOutputContentItem'

/**
 * What a tool row says when this file has no branch for its kind. It names no kind, so a protocol
 * discriminator never appears as content; `toolItemName` names the tool and `unknown{raw}` carries
 * unclassified items.
 */
export const UNSUMMARISED_TOOL_KIND = 'a tool call this app cannot describe yet'

/**
 * What a dynamic tool answered. `answerCodexToolCall` sends one prose text item, so the first
 * non-empty `inputText` is read; a payload-only answer with empty prose falls through to the next
 * readable item. Image and audio get a word from a `Record` keyed on the union, so a new member fails
 * to compile. `'done'` (Claude's word for a textless result) covers `contentItems: null`, which is
 * what `item/started` carries.
 */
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
 * What a row says about a non-text answer, one entry per non-text arm of
 * `DynamicToolCallOutputContentItem` so a new arm fails to compile. It names what arrived, never the
 * URL: `imageUrl` and `audioUrl` are base64 `data:` URLs and would bloat a one-line summary.
 */
const NON_TEXT_ANSWER: Readonly<
  Record<Exclude<DynamicToolCallOutputContentItem['type'], 'inputText'>, string>
> = {
  inputImage: 'an image',
  inputAudio: 'audio',
}

/** {@link truncate}'s default, named because {@link boundedSummary} has to state it on the row. */
const SUMMARY_CAP = 200

/**
 * The cap on what an MCP row carries. It states the remainder when it cuts, so a reader can tell 201
 * characters from ninety thousand. The bound is {@link truncate}'s; the count is of the
 * whitespace-collapsed string {@link oneLine} produced, which is what is on the row.
 */
function boundedSummary(text: string): string {
  if (text.length <= SUMMARY_CAP) return text
  return `${truncate(text, SUMMARY_CAP)} (${SUMMARY_CAP} of ${text.length} characters)`
}

/**
 * Collapse whitespace so a multi-line provider failure text fits the one-line row (`.tool-summary` is
 * `nowrap` with an ellipsis). No word is lost; applied only to the two provider strings put on one line.
 */
function oneLine(text: string): string {
  return text.replace(/\s+/g, ' ').trim()
}

/**
 * What the model asked the server to do: the arguments, as Claude's row shows for the same gesture.
 * Empty when there are none, so the row shows the qualified name alone; an empty object stays `'{}'`.
 */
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

/**
 * Which reading a result row shows, per tool kind. `mcpToolCall` (`result`/`error`) and
 * `dynamicToolCall` (`contentItems`) send an answer back; for a `commandExecution` the command is the
 * row, so repeating the call summary is right.
 */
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
 * What an MCP call answered and, on failure, what failed. The two failure shapes are disjoint: a tool
 * that threw has `status: failed`, `error: null` and the message in `content[0].text`; a transport
 * failure (such as `tool_timeout_sec`) has `error.message` and `result: null`. So both are read,
 * `error` first because a transport failure invalidates any partial result.
 *
 * `isError` is not on this wire: `McpToolCallResult` is `{content, structuredContent, _meta}`, and the
 * app-server reports it as `status: "failed"`, which {@link toolOutcome} reads. A bare-string `error`
 * is accepted, as {@link hasReportedError} does, so a non-conformant server's reason is not read as
 * `'done'`.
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
 * The whole of what a tool answered, in order: the text parts that {@link dynamicResultSummary} and
 * {@link mcpResultSummary} each cut to one line. Only `dynamicToolCall` and `mcpToolCall` have a
 * structured answer; a command's output already has its own surface (the command tail), and a second
 * copy of the same bytes could disagree. Non-text items contribute no part, since an image's
 * `imageUrl` is a base64 `data:` URL ({@link NON_TEXT_ANSWER} names them on the row instead).
 * `null` means the item is not a held tool answer: another kind, or a call with no result yet.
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
    // `structuredContent` goes last, as in {@link mcpResultSummary}, serialised because surfaces receive
    // characters. Named `machineHalf` so a mutation anchor on `structured` in `mcpResultSummary` stays unique.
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

/**
 * The readable half of an MCP result: `content[]`'s text blocks, joined. A copy of `claude/normalize.ts`'s
 * `joinText`, since the two normalizers share no runtime module by design.
 */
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
 * One `skills/list` row read as a {@link ProviderCommand}. `interface.shortDescription` comes first
 * because it is written for a person, while `description` is a trigger written for the model; the
 * trigger is the fallback for a skill with no interface. `argumentHint` and `aliases` are absent
 * because `SkillMetadata` declares neither.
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
