import { z } from 'zod'
import {
  permissionScopeSchema,
  PLAN_CONSENTS,
  userInputPermissionSchema,
  userInputQuestionSchema,
} from './permission'

/**
 * A command/file approval. Answer via `respondPermission(id, decision)`; leaving it unanswered
 * hangs the provider.
 *   - Claude: `canUseTool` (id = `toolUseID`, action = tool name).
 *   - Codex:  `item/commandExecution/requestApproval` (`kind: 'command'`) or
 *             `item/fileChange/requestApproval` (`kind: 'file'`); id = RPC id.
 */
/**
 * The visible ceiling on a permission card's disclosure: 64 Ki characters, the same order as
 * {@link MAX_UNKNOWN_RAW_BYTES}. Exceeding it is marked, never silent. No real approval comes near it.
 */
export const MAX_PERMISSION_DETAIL_CHARS = 64 * 1024

/** A disclosure and, when the bound bit, how much of it is missing. */
export interface BoundedDetail {
  detail: string
  detailOmitted?: number
}

/**
 * Apply {@link MAX_PERMISSION_DETAIL_CHARS}, saying so when it bites. Truncates rather than drops:
 * the kept part is the true start of what will run, but it must never pass as whole.
 */
export function boundPermissionDetail(detail: string): BoundedDetail {
  if (detail.length <= MAX_PERMISSION_DETAIL_CHARS) return { detail }
  // Never cut a surrogate pair in half; the omitted count comes from what was kept.
  const cut = isHighSurrogate(detail.charCodeAt(MAX_PERMISSION_DETAIL_CHARS - 1))
    ? MAX_PERMISSION_DETAIL_CHARS - 1
    : MAX_PERMISSION_DETAIL_CHARS
  return { detail: detail.slice(0, cut), detailOmitted: detail.length - cut }
}

/** The leading half of a surrogate pair. See {@link isLowSurrogate} for the other one. */
function isHighSurrogate(code: number): boolean {
  return code >= 0xd800 && code <= 0xdbff
}

export const permissionRequestSchema = z.object({
  type: z.literal('permission_request'),
  id: z.string(),
  kind: z.enum(['command', 'file']),
  action: z.string(),
  /**
   * What approving authorizes, in full. An adapter must put the whole disclosure here, or say how
   * much is missing in `detailOmitted`.
   */
  detail: z.string(),
  /**
   * How many characters of {@link detail} are not here; absent means whole. A fact on the event, so
   * the card can mark it in its own chrome and a model cannot forge it by writing "(truncated)".
   */
  detailOmitted: z.number().int().positive().optional(),
  /**
   * The provider's own one-sentence rendering of the request, when it sends one. A label beside the
   * disclosure, never instead of it.
   */
  summary: z.string().optional(),
  /**
   * Provider-neutral security scope: the full consequence of approving. Carries no raw provider
   * payload. See {@link permissionScopeSchema}.
   */
  scope: permissionScopeSchema,
  /**
   * The provider said this ask must offer no "don't ask again". Present only as `true`. The adapter
   * already withholds and refuses session grants; this lets a surface say why there is no such button.
   */
  suppressAlwaysAllowRule: z.literal(true).optional(),
  /**
   * The provider said "no" is this ask's default. Present only as `true`; a card draws Deny as its
   * primary answer.
   */
  defaultToNo: z.literal(true).optional(),
  /**
   * The provider's own reason for an ask it marked, cleaned of terminal escapes but never reworded.
   * Present only beside {@link suppressAlwaysAllowRule}, {@link defaultToNo} or
   * {@link providerReasonFrom}. Never carries our own guard hook's words, which the provider echoes
   * back on unmarked asks. Dropped, not cut, when longer than {@link MAX_PERMISSION_DETAIL_CHARS}.
   */
  providerReason: z.string().optional(),
  /**
   * Marks {@link providerReason} as a Codex exec-policy rule's text. Present only beside a
   * `providerReason` on that one shape. Codex gives no field separating a policy stop from a model
   * escalation, so a model that wrote the same sentence would be labelled a rule.
   */
  providerReasonFrom: z.literal('a-policy-rule').optional(),
  /**
   * The model's own justification for this ask, carried under its author's name. Present only on a
   * Codex command escalated with a justification (offered prefix rule, no network context,
   * `approvalId` or `additionalPermissions`). Never the disclosure and never the provider's words;
   * cleaned, never reworded.
   */
  agentReason: z.string().optional(),
  /**
   * The provider asks before an external MCP server's tool runs.
   * - `server`: the name as Codex sent it.
   * - `tool`: the tool named by Codex's own running tool-call item, never read from a question
   *   alone (a server can send a form wearing Codex's marker).
   * - `parameters`: display name and value, cleaned; a display only, {@link detail} is the whole call.
   * - `parametersOmitted`: how many were left out to stay inside {@link MAX_PERMISSION_DETAIL_CHARS}.
   */
  mcpToolCall: z
    .object({
      server: z.string(),
      tool: z.string(),
      parameters: z.array(z.object({ name: z.string(), value: z.string() })),
      parametersOmitted: z.number().int().positive().optional(),
    })
    .optional(),
  /**
   * This card's Cancel asks no turn to stop. Present only as `true`; the adapter sends the provider
   * no `turn/interrupt` for it, and the host records no ask.
   */
  cancelStopsNothing: z.literal(true).optional(),
  /**
   * An MCP server, not the agent, is asking the person. A surface uses it to say who is asking and
   * what each button does; the question channel refuses it. `server` is the name the provider sent.
   */
  mcpServerAsks: z
    .object({
      server: z.string(),
      /** The page a server's `url` request asks the person to open, as sent. */
      url: z.string().optional(),
    })
    .optional(),
})

/**
 * A server-initiated request that is not a plain command/file approval: Claude `AskUserQuestion`,
 * Codex `item/tool/requestUserInput` or `item/permissions/requestApproval`. It must be answered via
 * `respondUserInput(id, response)`; `{ kind: 'reject' }` is the safe default so the provider cannot
 * hang. Carries typed questions and, for a permission grant, `permission`; no raw provider payload.
 */
export const userInputRequestSchema = z.object({
  type: z.literal('user_input_request'),
  id: z.string(),
  prompt: z.string(),
  /** Structured questions to answer (empty for a pure permission-grant request). */
  questions: z.array(userInputQuestionSchema),
  /** The requested scope of a permission-grant request (Codex permissions requestApproval). */
  permission: userInputPermissionSchema.optional(),
  /**
   * Which way approving a zero-question consent card moves the conversation. Read from the same map
   * that moves the plan mode, so card and effect cannot differ. Absent means nobody said, not
   * "neither direction"; a card with neither this nor `permission` is a consent this app cannot name.
   */
  consent: z.enum(PLAN_CONSENTS).optional(),
  /**
   * Codex's own `isBlocking`, carried as data only. It does not mean the turn continues without the
   * answer: Codex waits either way, so the conversation is "waiting on you" whatever it says.
   */
  isBlocking: z.boolean().optional(),
  /**
   * An MCP server, not the agent, is asking the person. A surface uses it to say who is asking and
   * what each button does; the question channel refuses it. `server` is the name the provider sent.
   */
  mcpServerAsks: z
    .object({
      server: z.string(),
      /** The page a server's `url` request asks the person to open, as sent. */
      url: z.string().optional(),
    })
    .optional(),
})

/**
 * A pending `permission_request` / `user_input_request` was resolved or cleared by the provider, not
 * this app. The adapter has already retired it (answering it is refused), so the UI must stop
 * offering it. `id` is the same neutral request id the card carries.
 */
export const requestResolvedSchema = z.object({
  type: z.literal('request_resolved'),
  id: z.string(),
})
