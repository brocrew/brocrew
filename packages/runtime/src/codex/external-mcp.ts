import { elicitationWords, type McpElicitation as CodexElicitation } from '../mcp-elicitation'
import { isPlainRecord, readString } from '../wire-values'
export {
  mcpElicitation as codexElicitation,
  elicitationContent,
  elicitationQuestions,
  elicitationWords,
  opensALink,
  serverAsks,
  SKIPPED,
  BOOLEAN_CHOICES,
  MAX_ELICITATION_URL,
  type McpElicitation as CodexElicitation,
} from '../mcp-elicitation'
import { MAX_PERMISSION_DETAIL_CHARS } from '../events'
import type { GrantRule, PermissionScope } from '../permission'
import type { ExternalMcpReach } from '../external-mcp'
import { wordsForACard } from '../words-on-a-card'
import { CORE_TOOL_WAIT_SECONDS } from './core-tool-deadline'
import { keptToolsEntry } from './approval-owners'
import type { KeptToolApproval } from './kept-tool-approvals'
import type { JsonValue } from './protocol/serde_json/JsonValue'

export function codexExternalMcpConfig(
  reach: ExternalMcpReach | undefined,

  kept: readonly KeptToolApproval[] = [],
): Record<string, JsonValue> | undefined {
  if (reach === undefined || reach.servers.length === 0) return undefined
  const servers: Record<string, JsonValue> = {}
  for (const one of reach.servers) {
    // As long as a call to BroCrew's own tools may take: left unsaid, Codex cuts it at 60 seconds.
    servers[one.name] = {
      url: one.via ?? one.url,
      tool_timeout_sec: CORE_TOOL_WAIT_SECONDS,
      ...keptToolsEntry(kept, { server: one.name, url: one.url }),
    }
  }
  return { mcp_servers: servers }
}

export function externalMcpElicitationPrompt(elicitation: CodexElicitation): string {
  const admission =
    `${elicitation.serverName} is asking you something. Codex names the server and not the ` +
    `call, so BroCrew cannot tell you which of this server\u2019s tools you are answering for.`

  return `${admission}${elicitationWords(elicitation)}`
}

export const CODEX_TOOL_APPROVAL_KIND = 'mcp_tool_call'

/** Codex's own name for the apps of a ChatGPT account. It uploads files for these, and for no other server. */
const CHATGPTS_APPS = 'codex_apps'

/**
 * What a yes covers beyond the card. "This once" lets Codex start the one call it sent and keeps
 * nothing, so a call shown whole has nothing more to say.
 */
export function beyondTheCard(
  approval: CodexToolApproval,
): Pick<PermissionScope, 'underDisclosed' | 'uploadsFilesTo'> {
  if (approval.serverName === CHATGPTS_APPS)
    return { underDisclosed: true, uploadsFilesTo: 'OpenAI' }
  return { underDisclosed: approval.toolParams === undefined }
}

export interface ToolParameter {
  readonly name: string
  readonly value: string
}

export interface CodexToolApproval {
  readonly serverName: string
  readonly tool: string | null
  readonly question: string
  readonly parameters: readonly ToolParameter[]
  readonly listsTheWholeCall: boolean
  readonly toolParams: JsonValue | undefined
  readonly offersSession: boolean
  readonly offersAlways: boolean
}

function displayValue(value: unknown): string {
  if (typeof value === 'string') return value
  return JSON.stringify(value) ?? ''
}

/** A value stays as it is, line breaks and all; only one with escapes or unseen signs is cleaned. */
function asItIsOrInWords(value: string): string | null {
  const words = wordsForACard(value)
  return words === value.replace(/\s+/g, ' ').trim() ? value : words
}

function displayedParameters(listed: unknown): ToolParameter[] {
  const entries: unknown[] = Array.isArray(listed) ? listed : []
  const kept: ToolParameter[] = []
  let used = 0
  for (const entry of entries) {
    if (!isPlainRecord(entry)) return kept
    const shown = readString(entry, 'display_name') || readString(entry, 'name')
    const said = displayValue(entry['value'])
    const name = shown === '' ? '' : wordsForACard(shown)
    const value = said === '' ? '' : asItIsOrInWords(said)
    if (name === null || value === null) return kept
    used += name.length + value.length
    if (used > MAX_PERMISSION_DETAIL_CHARS) return kept
    kept.push({ name, value })
  }
  return kept
}

/**
 * Whether the list a card shows is every parameter Codex sends, each with its value to the letter.
 * Codex's display list is its own choice of what to show.
 */
function listsEverything(kept: readonly ToolParameter[], listed: unknown, sent: unknown): boolean {
  if (!isPlainRecord(sent) || !Array.isArray(listed) || kept.length !== listed.length) return false
  const names = new Set(listed.map((entry) => readString(entry, 'name')))
  return (
    names.size === listed.length &&
    names.size === Object.keys(sent).length &&
    listed.every((entry, at) => {
      const name = readString(entry, 'name')
      return Object.hasOwn(sent, name) && kept[at]?.value === displayValue(sent[name])
    })
  )
}

export function codexToolApproval(params: unknown): CodexToolApproval | null {
  if (!isPlainRecord(params)) return null
  const meta = params['_meta']
  if (!isPlainRecord(meta) || meta['codex_approval_kind'] !== CODEX_TOOL_APPROVAL_KIND) return null
  const serverName = readString(params, 'serverName')
  if (serverName === '' || readString(params, 'mode') !== 'form') return null

  const schema = params['requestedSchema']
  const properties =
    isPlainRecord(schema) && isPlainRecord(schema['properties']) ? schema['properties'] : {}
  if (Object.keys(properties).length > 0) return null
  // Codex has a sentence of its own only for the apps of a ChatGPT account. For any other server it
  // only names the tool again, which the card says itself.
  const question = meta['source'] === 'connector' ? readString(params, 'message') : ''
  const tool = readString(meta, 'tool_name') || null
  const parameters = displayedParameters(meta['tool_params_display'])
  const persist = meta['persist']
  return {
    serverName,
    tool,
    question,
    parameters,
    listsTheWholeCall: listsEverything(
      parameters,
      meta['tool_params_display'],
      meta['tool_params'],
    ),
    toolParams: 'tool_params' in meta ? (meta['tool_params'] as JsonValue) : undefined,
    offersSession: Array.isArray(persist) && persist.includes('session'),
    offersAlways: Array.isArray(persist) && persist.includes('always'),
  }
}

export type ClaimedToolApproval = CodexToolApproval & {
  readonly tool: string
  /** The call that waits, where only one in flight can be the one asked about. */
  readonly callId?: string
}

export function codexToolApprovalDetail(approval: ClaimedToolApproval): string {
  const parameters =
    approval.toolParams === undefined
      ? '(Codex did not say which parameters)'
      : (JSON.stringify(approval.toolParams) ?? '(Codex did not say which parameters)')
  return `${approval.tool} ${parameters}`
}

/** A whole-tool rule and its identity in this adapter's blanket-grant list. */
export function codexToolGrant(server: string, tool: string) {
  return {
    kind: 'tool' as const,
    server,
    tool,
    listedAs: `mcp__${server}__${tool}`,
  } satisfies GrantRule
}

export class McpCallsInFlight {
  private readonly running = new Map<string, { server: string; tool: string; asked: boolean }>()

  private readonly granted: { server: string; tool: string }[] = []

  /** Feed every turn-scoped notification; only an `mcpToolCall` item's start and end are read. */
  note(method: string, params: unknown): void {
    if (method !== 'item/started' && method !== 'item/completed') return
    const item = isPlainRecord(params) ? params['item'] : undefined
    if (!isPlainRecord(item) || item['type'] !== 'mcpToolCall') return
    const id = readString(item, 'id')
    if (id === '') return
    if (method === 'item/completed') {
      this.running.delete(id)
      return
    }
    this.running.set(id, {
      server: readString(item, 'server'),
      tool: readString(item, 'tool'),
      asked: false,
    })
  }

  // The approval marker alone is forgeable; match a running, unasked call too.
  // Frames carry no call id, so simultaneous calls can only be claimed in order.
  claim(server: string, tool: string | null): { tool: string; callId?: string } | null {
    const unasked = [...this.running].filter(
      ([, call]) =>
        !call.asked &&
        call.server === server &&
        (tool === null || call.tool === tool) &&
        !this.isGranted(call.server, call.tool),
    )
    const first = tool === null && unasked.length !== 1 ? undefined : unasked[0]
    if (first === undefined) return null
    const [callId, call] = first
    call.asked = true
    return { tool: call.tool, ...(unasked.length === 1 && { callId }) }
  }

  grant(server: string, tool: string): void {
    if (!this.isGranted(server, tool)) this.granted.push({ server, tool })
  }

  get grants(): readonly string[] {
    return this.granted.map((one) => codexToolGrant(one.server, one.tool).listedAs)
  }

  private isGranted(server: string, tool: string): boolean {
    return this.granted.some((one) => one.server === server && one.tool === tool)
  }
}
