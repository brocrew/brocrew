import { resolve } from 'node:path'
import { boundPermissionDetail, type RuntimeEvent } from '../events'
import type { PermissionAsks } from '../events-requests'
import {
  persistenceOf,
  publishedOffer,
  type PermissionDecision,
  type PermissionOutcome,
  type UserInputQuestion,
  type UserInputResponse,
} from '../permission'
import { qualifyWith } from '../tool-inventory'
import { isRecord, readOptionalString, readString } from '../wire-values'
import { OPENCODE_TOOL_NAMING } from './tool-naming'

/** The suffix OpenCode gives the field for a typed answer beside a list of choices. */
const CUSTOM = '_custom'

/** An ACP `session/request_permission` as the app's card. */
export function permissionCard(
  id: string,
  params: Record<string, unknown>,
  cwd: string,
  mcpTool: (name: string) => { server: string; tool: string } | undefined,
): RuntimeEvent {
  const call = isRecord(params['toolCall']) ? params['toolCall'] : {}
  // OpenCode also offers "always", which it saves as a rule of its own that this app cannot list
  // or withdraw, so a card offers this once.
  const offered: PermissionOutcome[] = ['allow']
  const input = isRecord(call['rawInput']) ? call['rawInput'] : {}
  const name = readString(call, 'name') || readString(call, 'title')
  const mcp = mcpTool(name)
  const locations = Array.isArray(call['locations']) ? call['locations'] : []
  const paths = locations.map((one) => readString(one, 'path')).filter((path) => path !== '')
  const toolCallId = readString(call, 'toolCallId')
  return {
    type: 'permission_request',
    id,
    ...(toolCallId ? { toolCallId } : {}),
    kind: call['kind'] === 'edit' ? 'file' : 'command',
    ...asksOf(call, input, mcp !== undefined),
    action: mcp === undefined ? name : qualifyWith(OPENCODE_TOOL_NAMING, mcp.server, mcp.tool),
    ...boundPermissionDetail(detailOf(call, input)),
    ...(readOptionalString(call, 'title') && { summary: readString(call, 'title') }),
    ...(mcp && {
      mcpToolCall: {
        ...mcp,
        parameters: Object.entries(input).map(([key, value]) => ({
          name: key,
          value: typeof value === 'string' ? value : JSON.stringify(value),
        })),
        ...(isRecord(call['rawInput']) ? { listsTheWholeCall: true as const } : {}),
      },
    }),
    // OpenCode stops its loop at a rejected permission; Claude Code and Codex tell the model and go on.
    denyEndsTheTurn: true,
    scope: {
      cwd: resolve(cwd, readString(input, 'workdir')),
      paths,
      networkHosts: [],
      persistence: persistenceOf(offered),
      amendments: [],
      availableDecisions: publishedOffer(offered),
      underDisclosed: false,
      approvalMode: 'ask',
    },
  }
}

/** What the call surely does, by the kind ACP gives it and the argument that proves it. */
function asksOf(
  call: Record<string, unknown>,
  input: Record<string, unknown>,
  ofAServer: boolean,
): { asks?: PermissionAsks } {
  if (ofAServer) return {}
  switch (call['kind']) {
    case 'edit':
      return { asks: 'change-files' }
    case 'execute':
      return readOptionalString(input, 'command') === undefined ? {} : { asks: 'run-a-command' }
    case 'fetch':
      return readOptionalString(input, 'url') === undefined ? {} : { asks: 'read-a-web-page' }
    default:
      return {}
  }
}

/** The command, the change, or the arguments: what the person is being asked to allow. */
function detailOf(call: Record<string, unknown>, input: Record<string, unknown>): string {
  const command = readOptionalString(input, 'command') ?? readOptionalString(input, 'url')
  if (command !== undefined) return command
  const content = Array.isArray(call['content']) ? call['content'] : []
  const diffs = content.flatMap((part) =>
    isRecord(part) && part['type'] === 'diff'
      ? [`${readString(part, 'path')}\n${readString(part, 'newText')}`]
      : [],
  )
  return diffs.length > 0 ? diffs.join('\n\n') : JSON.stringify(input)
}

/** The option an app decision selects; `cancel` selects none. */
export function permissionAnswer(decision: PermissionDecision): Record<string, unknown> {
  if (decision.outcome === 'cancel') return { outcome: { outcome: 'cancelled' } }
  const optionId = decision.outcome === 'deny' ? 'reject' : 'once'
  return { outcome: { outcome: 'selected', optionId } }
}

/** A property's choices as a person reads them, each with the value its answer carries. */
function choicesOf(property: Record<string, unknown>) {
  const items = isRecord(property['items']) ? property['items'] : undefined
  const choices = Array.isArray(items?.['anyOf']) ? items['anyOf'] : property['oneOf']
  if (!Array.isArray(choices)) return undefined
  return choices.filter(isRecord).map((choice) => {
    const value = readString(choice, 'const')
    const description = readOptionalString(choice, 'description')
    return { value, label: readOptionalString(choice, 'title') || value, description }
  })
}

/** An ACP form `elicitation/create` as the app's questions. */
export function questionsOf(params: Record<string, unknown>): UserInputQuestion[] {
  const schema = isRecord(params['requestedSchema']) ? params['requestedSchema'] : {}
  const properties = isRecord(schema['properties']) ? schema['properties'] : {}
  return Object.entries(properties).flatMap(([id, property]) => {
    // The typed answer is the same question's, not a second one.
    if (!isRecord(property) || (id.endsWith(CUSTOM) && id.slice(0, -CUSTOM.length) in properties))
      return []
    const options =
      choicesOf(property)?.map(({ label, description }) => ({
        label,
        ...(description && { description }),
      })) ?? (property['type'] === 'boolean' ? [{ label: 'Yes' }, { label: 'No' }] : [])
    const header = readOptionalString(property, 'title')
    return [
      {
        id,
        prompt: readString(property, 'description') || (header ?? id),
        ...(header !== undefined && { header }),
        options,
        allowOther: options.length === 0 || `${id}${CUSTOM}` in properties,
        ...(property['type'] === 'array' && { multiSelect: true }),
      },
    ]
  })
}

/** The app's answers as the form's content, or a decline. */
export function elicitationAnswer(
  params: Record<string, unknown>,
  response: UserInputResponse,
): Record<string, unknown> {
  if (response.kind !== 'answer') return { action: 'decline' }
  const schema = isRecord(params['requestedSchema']) ? params['requestedSchema'] : {}
  const properties = isRecord(schema['properties']) ? schema['properties'] : {}
  const content: Record<string, unknown> = {}
  for (const question of questionsOf(params)) {
    const given = response.answers[question.id]
    if (given === undefined) continue
    const all = Array.isArray(given) ? given : [given]
    const typed = all.find((value) => !question.options.some((option) => option.label === value))
    const custom = `${question.id}${CUSTOM}`
    // A typed answer to a list of choices travels in the field beside it.
    if (typed !== undefined && custom in properties) content[custom] = typed
    const property = properties[question.id]
    const choices = isRecord(property) ? choicesOf(property) : undefined
    const chosen = (custom in properties ? all.filter((value) => value !== typed) : all).map(
      (label) => choices?.find((choice) => choice.label === label)?.value ?? label,
    )
    const type = readString(property, 'type')
    if (type === 'array') content[question.id] = chosen
    else if (chosen[0] !== undefined) content[question.id] = valueOf(type, chosen[0])
  }
  return { action: 'accept', content }
}

function valueOf(type: string, answer: string): unknown {
  if (type === 'boolean') return answer === 'Yes'
  if (type === 'number' || type === 'integer') return Number(answer)
  return answer
}
