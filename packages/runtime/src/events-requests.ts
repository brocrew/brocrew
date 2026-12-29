import { z } from 'zod'
import { askedFileChangeSchema } from './asked-file-changes'
import {
  permissionScopeSchema,
  PLAN_CONSENTS,
  userInputPermissionSchema,
  userInputQuestionSchema,
} from './permission'

/** Bound on a permission card's disclosure, in UTF-16 code units. */
export const MAX_PERMISSION_DETAIL_CHARS = 64 * 1024

export interface BoundedDetail {
  detail: string
  detailOmitted?: number
}

/**
 * Truncates rather than drops, reporting the cut in `detailOmitted` so a partial disclosure
 * never passes as whole.
 */
export function boundPermissionDetail(detail: string): BoundedDetail {
  if (detail.length <= MAX_PERMISSION_DETAIL_CHARS) return { detail }
  // Never cut a surrogate pair in half; the omitted count comes from what was kept.
  const cut = isHighSurrogate(detail.charCodeAt(MAX_PERMISSION_DETAIL_CHARS - 1))
    ? MAX_PERMISSION_DETAIL_CHARS - 1
    : MAX_PERMISSION_DETAIL_CHARS
  return { detail: detail.slice(0, cut), detailOmitted: detail.length - cut }
}

function isHighSurrogate(code: number): boolean {
  return code >= 0xd800 && code <= 0xdbff
}

/**
 * An MCP server, not the agent, is asking the person. A surface uses it to say who is asking and
 * what each button does; the question channel refuses it. `server` is the name the provider sent.
 */
const mcpServerAsks = z
  .object({
    server: z.string(),
    /** The page a server's `url` request asks the person to open, as sent. */
    url: z.string().optional(),
  })
  .optional()

/**
 * What an approval surely lets the agent do, named by the adapter. The surfaces have the words. A
 * command stays a command, whatever it reads or changes. Absent: the adapter cannot tell.
 */
const PERMISSION_ASKS = [
  'run-a-command',
  'read-a-file',
  'write-a-file',
  'change-files',
  'read-a-web-page',
  'hand-over-files',
] as const
export type PermissionAsks = (typeof PERMISSION_ASKS)[number]

export const permissionRequestSchema = z.object({
  type: z.literal('permission_request'),
  id: z.string(),
  /** The call that waits on this answer, where it is not {@link id} and the provider says it. */
  toolCallId: z.string().optional(),
  kind: z.enum(['command', 'file']),
  asks: z.enum(PERMISSION_ASKS).optional(),
  /**
   * What the call does, in words of the plugin whose tool it is; they complete "BroBot wants to".
   * The tool's own name stays in {@link action}.
   */
  wantsTo: z.string().optional(),
  /** A server's tool as a person reads it, whether or not its plugin says what the call does. */
  toolSaid: z.string().optional(),
  action: z.string(),
  detail: z.string(),
  /**
   * A field, not text in `detail`, so the card marks the cut in its own chrome and the
   * disclosure cannot fake it.
   */
  detailOmitted: z.number().int().positive().optional(),
  /**
   * What the command asks its shell to run, when that is all it does. For the answered row only;
   * {@link detail} stays whole.
   */
  shellCommand: z.string().optional(),
  /** The files the agent wants to change, with their lines, where the provider sent them. */
  fileChanges: z.array(askedFileChangeSchema).optional(),
  /** A label from the provider, shown beside the disclosure and never instead of it. */
  summary: z.string().optional(),
  /**
   * Provider-neutral security scope: the full consequence of approving. Carries no raw provider
   * payload. See {@link permissionScopeSchema}.
   */
  scope: permissionScopeSchema,
  /** The provider forbade a "don't ask again" here; the scope already leaves it out. */
  suppressAlwaysAllowRule: z.literal(true).optional(),
  /** The provider made "no" this ask's default; a card leads with its refusals. */
  defaultToNo: z.literal(true).optional(),
  /**
   * The provider's reason for an ask it marked, cleaned but not reworded; dropped rather than
   * cut when too long. Present only beside {@link suppressAlwaysAllowRule}, {@link defaultToNo}
   * or {@link providerReasonFrom}.
   */
  providerReason: z.string().optional(),
  /**
   * Marks {@link providerReason} as a Codex exec-policy rule's text. Present only beside a
   * `providerReason` on that one shape. Codex gives no field separating a policy stop from a model
   * escalation, so a model that wrote the same sentence would be labelled a rule.
   */
  providerReasonFrom: z.literal('a-policy-rule').optional(),
  /**
   * The model's justification, shown under its author's name; cleaned, not reworded. Codex
   * commands only, on the shape `theModelWroteTheReason` accepts.
   */
  agentReason: z.string().optional(),
  /**
   * Set on a Codex approval for an external MCP server's tool. `parameters` is cleaned for
   * display; {@link detail} is the whole call.
   * `listsTheWholeCall`: every parameter of the call is listed, with its value.
   */
  mcpToolCall: z
    .object({
      server: z.string(),
      tool: z.string(),
      parameters: z.array(z.object({ name: z.string(), value: z.string() })),
      listsTheWholeCall: z.literal(true).optional(),
    })
    .optional(),
  /** Cancel on this card refuses the request without stopping the turn. Present only as `true`. */
  cancelStopsNothing: z.literal(true).optional(),
  /** The provider ends the turn when this request is denied. Present only as `true`. */
  denyEndsTheTurn: z.literal(true).optional(),
  mcpServerAsks,
})

/**
 * Answer with `respondUserInput(id, response)`; an unanswered request hangs the provider,
 * and `{ kind: 'reject' }` is the safe answer.
 */
export const userInputRequestSchema = z.object({
  type: z.literal('user_input_request'),
  id: z.string(),
  prompt: z.string(),
  questions: z.array(userInputQuestionSchema),
  /** The requested scope of a permission-grant request (Codex permissions requestApproval). */
  permission: userInputPermissionSchema.optional(),
  /**
   * Which way approving moves plan mode, from the same `PLAN_GESTURES` entry that moves it.
   * Absent means not stated.
   */
  consent: z.enum(PLAN_CONSENTS).optional(),
  /** Codex's own flag, data only: Codex waits for the answer either way. */
  isBlocking: z.boolean().optional(),
  mcpServerAsks,
})

/**
 * A pending request was settled without the person's answer; the adapter refuses later
 * answers, so the UI stops offering it.
 */
export const requestResolvedSchema = z.object({
  type: z.literal('request_resolved'),
  id: z.string(),
})
