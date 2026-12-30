import { z } from 'zod'
import { OUTCOME_SENSE, PERMISSION_OUTCOMES, type PermissionOutcome } from './permission-outcomes'

/**
 * `deny` declines and the turn goes on; `cancel` can also end the turn. `allow_all_for_session`
 * covers the whole tool whatever its arguments; `allow_always` is the provider's own rule that
 * outlives the conversation.
 */
export const permissionDecisionSchema = z.discriminatedUnion('outcome', [
  z.object({
    outcome: z.literal('allow'),
    /** Claude allow may rewrite the tool input before it runs. */
    updatedInput: z.record(z.string(), z.unknown()).optional(),
  }),
  z.object({
    outcome: z.literal('deny'),
    /** Message the model reads when the request is declined. */
    message: z.string().optional(),
  }),
  z.object({ outcome: z.literal('allow_for_session') }),
  z.object({ outcome: z.literal('allow_all_for_session') }),
  z.object({ outcome: z.literal('allow_always') }),
  z.object({ outcome: z.literal('cancel') }),
])

export type PermissionDecision = z.infer<typeof permissionDecisionSchema>

export const permissionOutcomeSchema = z.enum(PERMISSION_OUTCOMES)
export type { PermissionOutcome }

/**
 * Refusals both adapters accept whatever the request offered, so a person can still decline.
 * Producers add them through {@link publishedOffer}.
 */
export const ALWAYS_HONOURED: readonly PermissionOutcome[] = PERMISSION_OUTCOMES.filter(
  (outcome) => OUTCOME_SENSE[outcome] === 'refuses',
)

export function isAlwaysHonoured(outcome: PermissionOutcome): boolean {
  return ALWAYS_HONOURED.includes(outcome)
}

/** Appends the refusals, so a card with every positive withheld still has a control. */
export function publishedOffer(positives: readonly PermissionOutcome[]): PermissionOutcome[] {
  return [...positives.filter((outcome) => !isAlwaysHonoured(outcome)), ...ALWAYS_HONOURED]
}

/** Derived from the buttons offered, not from what the provider proposed. */
export function persistenceOf(offer: readonly PermissionOutcome[]): 'once' | 'session' | 'always' {
  if (offer.includes('allow_always')) return 'always'
  return offer.some(
    (outcome) => outcome === 'allow_for_session' || outcome === 'allow_all_for_session',
  )
    ? 'session'
    : 'once'
}

/**
 * Proposed by the provider and shown because it would widen standing permission; a card's Allow
 * does not apply it.
 */
const permissionAmendmentSchema = z.object({
  /** `exec` = auto-allow similar commands; `network` = allow/deny a host for later requests. */
  kind: z.enum(['exec', 'network']),
  detail: z.string(),
})
export type PermissionAmendment = z.infer<typeof permissionAmendmentSchema>

/**
 * `tool` with no `content` is the whole tool, and `server` names an MCP server where rules key
 * by server and tool. `mode` is a mode the grant switches into. `directory` adds a folder to the
 * working set. `command-prefix` is Codex's prefix_rule, matching commands whose argv starts with
 * `prefix`.
 */
const grantRuleSchema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('tool'),
    tool: z.string(),
    content: z.string().optional(),
    server: z.string().optional(),
    /** Exact identity used by the provider’s blanket-grant list, when known. */
    listedAs: z.string().optional(),
    /** A server's whole tool as a person reads it: "Speak, with ElevenLabs". */
    said: z.string().optional(),
  }),
  z.object({ kind: z.literal('mode'), mode: z.string() }),
  z.object({ kind: z.literal('directory'), path: z.string() }),
  z.object({ kind: z.literal('command-prefix'), prefix: z.array(z.string()) }),
])
export type GrantRule = z.infer<typeof grantRuleSchema>

/** Absent means unknown. Claude's `allow_always` also installs `allow_for_session`. */
const permissionGrantsSchema = z.object({
  allow_for_session: z.array(grantRuleSchema).optional(),
  allow_all_for_session: z.array(grantRuleSchema).optional(),
  allow_always: z.array(grantRuleSchema).optional(),
  /** Where `allow_always` is kept: Claude's project local settings, Codex's provider home. */
  alwaysFile: z.string().optional(),
  /** Whom that file reaches: whoever works in this folder, or this agent wherever it works. */
  alwaysFor: z.enum(['this-folder', 'this-agent']).optional(),
})
export type PermissionGrants = z.infer<typeof permissionGrantsSchema>

/**
 * Provider-neutral consequence of approving a `permission_request`; carries no raw provider
 * payload.
 */
export const permissionScopeSchema = z.object({
  /** The folder this runs in, as the provider says it. */
  cwd: z.string().optional(),
  /** The conversation's folder, where the provider names none: a shell may have moved since. */
  agentFolder: z.string().optional(),
  /**
   * Entries are either access-labelled (`read `, `write `, `restrict ` for a sandbox deny) or bare
   * best-effort hints. Targets may be `glob:` or `special:` labels, so render them as text, not
   * paths to stat.
   */
  paths: z.array(z.string()),
  networkHosts: z.array(z.string()),
  /** The widest grant a button on the card offers; see {@link persistenceOf}. */
  persistence: z.enum(['once', 'session', 'always']),
  grants: permissionGrantsSchema.optional(),
  /** A session-wide filesystem grant root the request asks to open, if any. */
  grantRoot: z.string().optional(),
  amendments: z.array(permissionAmendmentSchema),
  /** Built with {@link publishedOffer}, so it includes the refusals. */
  availableDecisions: z.array(permissionOutcomeSchema),
  /**
   * Why no positive is offered. Stated rather than inferred, because {@link publishedOffer} always
   * adds refusals to `availableDecisions`.
   */
  noPositiveBecause: z
    .enum(['could-not-describe-the-grant', 'could-not-represent-the-answers', 'none-was-offered'])
    .optional(),
  /** The adapter could not fully represent the request's scope, so the card is treated as broad. */
  underDisclosed: z.boolean(),
  /** Whom a yes may also send the files a request names, where the adapter knows it. */
  uploadsFilesTo: z.string().optional(),
  /** Absent means `ask`. */
  approvalMode: z.enum(['ask', 'auto']).optional(),
})
export type PermissionScope = z.infer<typeof permissionScopeSchema>

const userInputOptionObject = z.object({
  label: z.string(),
  /** `preview` is not carried: it is a separate panel, not a line under a label. */
  description: z.string().optional(),
})

/**
 * Stored rows may hold bare-string options; the string branch coerces them to `{label}`. Replay
 * must parse through {@link storedQuestionsParsed}.
 */
const userInputOptionSchema = z.union([
  z.string().transform((label): UserInputOption => ({ label })),
  userInputOptionObject,
])
export type UserInputOption = z.infer<typeof userInputOptionObject>

export const userInputQuestionSchema = z.object({
  id: z.string(),
  prompt: z.string(),
  header: z.string().optional(),
  /** Available choices; empty = free-form answer. */
  options: z.array(userInputOptionSchema),
  /** Also takes an answer not on the list. */
  allowOther: z.boolean().optional(),
  /**
   * Optional because older stored rows lack it and replay applies no default; absent counts as
   * single-select.
   */
  multiSelect: z.boolean().optional(),
})
export type UserInputQuestion = z.infer<typeof userInputQuestionSchema>

/**
 * Coerces legacy string options and throws on a malformed shape. Does not apply
 * {@link duplicateAnswerKey}: that guards delivery, and a card that was shown should still replay.
 */
export function storedQuestionsParsed(questions: unknown): readonly UserInputQuestion[] {
  return z.array(userInputQuestionSchema).parse(questions)
}

/**
 * Two questions sharing the provider's answer key would overwrite each other's answer, so callers
 * refuse the call before a card is shown. Codex keys by id, Claude by question text.
 */
export function duplicateAnswerKey(
  questions: readonly UserInputQuestion[],
  keyOf: (question: UserInputQuestion) => string,
): string | null {
  const seen = new Set<string>()
  for (const question of questions) {
    const key = keyOf(question)
    if (seen.has(key)) return key
    seen.add(key)
  }
  return null
}

/**
 * A whitespace-only option reads as nothing chosen, so callers refuse the call before publishing
 * a card.
 */
export function unanswerableOptionLabel(questions: readonly UserInputQuestion[]): string | null {
  for (const question of questions) {
    for (const option of question.options ?? []) {
      if (option.label.trim() === '') return option.label
    }
  }
  return null
}

/**
 * Named by what approving does, not by tool name. `start-planning` stays so older stored rows
 * parse.
 */
export const PLAN_CONSENTS = ['start-planning', 'stop-planning'] as const

export type PlanConsent = (typeof PLAN_CONSENTS)[number]

/**
 * The requested scope of a permission-grant `user_input_request` (Codex
 * `item/permissions/requestApproval`) — neutral, no raw payload.
 */
export const userInputPermissionSchema = z.object({
  cwd: z.string().optional(),
  /** No longer written; kept so stored rows parse. */
  reason: z.string().optional(),
  /** Shown under the agent's name. Not scope: `paths` and `network` are what a grant authorizes. */
  agentReason: z.string().optional(),
  /**
   * Each entry carries a `read `, `write ` or `restrict ` (sandbox deny) prefix. A request the
   * adapter cannot display faithfully is declined, not granted.
   */
  paths: z.array(z.string()),
  network: z.boolean(),
})
export type UserInputPermission = z.infer<typeof userInputPermissionSchema>

/**
 * The provider blocks on these requests, so `reject` maps to each method's denied or empty
 * payload, not a JSON-RPC error.
 */
const answerValueSchema = z.union([z.string(), z.array(z.string())])

/**
 * Rebuilt on a null-prototype object instead of `z.record`, so a `__proto__` id stays an ordinary
 * key. Readers still use `Object.hasOwn`, as the prototype does not survive IPC.
 */
const answerMapSchema = z.unknown().transform((value, ctx): Record<string, string | string[]> => {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    ctx.addIssue({ code: 'custom', message: 'answers must be an object keyed by question id' })
    return z.NEVER
  }
  const answers: Record<string, string | string[]> = Object.create(null)
  for (const key of Object.keys(value)) {
    const parsed = answerValueSchema.safeParse((value as Record<string, unknown>)[key])
    if (!parsed.success) {
      ctx.addIssue({
        code: 'custom',
        message: `the answer for '${key}' must be a string or a list of strings`,
      })
      return z.NEVER
    }
    answers[key] = parsed.data
  }
  return answers
})

export const userInputResponseSchema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('answer'),
    /** Answers keyed by the neutral question id (`UserInputQuestion.id`); value = one or many. */
    answers: answerMapSchema,
  }),
  z.object({
    kind: z.literal('reject'),
    reason: z.string().optional(),
  }),
])

export type UserInputResponse = z.infer<typeof userInputResponseSchema>

/**
 * Adapters forward only from this. `values` has each question's values, blanks dropped, in the
 * user's order.
 */
export type AnswerToForward =
  | {
      readonly forwardable: true
      readonly values: ReadonlyMap<string, readonly string[]>
      /**
       * Neither provider marks typed answers on the wire, so they are told apart here, where the
       * options are.
       */
      readonly typed: ReadonlyMap<string, readonly string[]>
    }
  /** For logs, not UI copy. */
  | { readonly forwardable: false; readonly why: string }

export function isOfferedLabel(question: UserInputQuestion, value: string): boolean {
  return question.options.some((option) => option.label === value)
}

/**
 * Both adapters refuse an unusable answer with `AnswerRefused('not-usable')` before sending, so
 * the value validated is the value forwarded. Typed values stay untrimmed; only blankness uses
 * the trimmed value. `Object.hasOwn`, not `in`, so an id like `constructor` does not count as
 * answered.
 */
export function answerToForward(
  questions: readonly UserInputQuestion[],
  answers: Record<string, string | string[]>,
): AnswerToForward {
  const values = new Map<string, readonly string[]>()
  const typed = new Map<string, readonly string[]>()
  const unanswered: string[] = []
  const unusable: string[] = []
  const notOffered: string[] = []
  for (const question of questions) {
    const value = Object.hasOwn(answers, question.id) ? answers[question.id] : undefined
    if (value === undefined) {
      unanswered.push(question.id)
      continue
    }
    // The `typeof` check is needed: callers include hand-built objects, not only Zod-parsed ones.
    const chosen = (Array.isArray(value) ? value : [value]).filter(
      (member) => typeof member === 'string' && member.trim() !== '',
    )
    if (chosen.length === 0 || (chosen.length > 1 && question.multiSelect !== true)) {
      unusable.push(question.id)
      continue
    }
    // A question with no options offers no labels, so every member misses: the free-form case.
    const free = chosen.filter((member) => !isOfferedLabel(question, member))
    if (free.length > 0 && question.options.length > 0 && question.allowOther !== true) {
      notOffered.push(question.id)
      continue
    }
    values.set(question.id, chosen)
    if (free.length > 0) typed.set(question.id, free)
  }
  if (unanswered.length === 0 && unusable.length === 0 && notOffered.length === 0) {
    return { forwardable: true, values, typed }
  }
  const why = [
    unanswered.length > 0 ? `unanswered: ${unanswered.join(', ')}` : '',
    unusable.length > 0
      ? `nothing chosen, or several for a question that takes one: ${unusable.join(', ')}`
      : '',
    notOffered.length > 0
      ? `not one of the offered options, on a question that takes no other: ${notOffered.join(', ')}`
      : '',
  ]
    .filter((part) => part !== '')
    .join('; ')
  return { forwardable: false, why }
}
