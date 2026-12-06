import { z } from 'zod'

/**
 * A decision object for answering a `permission_request`. Provider mapping:
 *   - `allow`: Claude allow (may carry `updatedInput`); Codex `accept`.
 *   - `deny`: Claude deny with a `message` the model reads; Codex `decline`. What UI "Deny" maps to;
 *     the turn continues. Never `cancel`.
 *   - `allow_for_session`: the provider's own rule for this ask, held to the conversation (Codex
 *     `acceptForSession`; Claude the CLI's own `suggestions` with `destination: 'session'`, never a
 *     narrower rule of this app's). A session grant that still re-prompted would push users to turn
 *     everything on permanently.
 *   - `allow_all_for_session`: every future use of the tool this session, whatever its arguments.
 *     A different grant from the one above, offered only on an under-disclosed card and only as a
 *     separate button: a card states a command it does not decompose, so a wide grant must be asked
 *     for, never inferred (approving one `Bash` command for the session let `rm -f` run unprompted).
 *   - `allow_always`: the provider's own choice that outlives the conversation, kept where its CLI
 *     keeps it (Codex: the conversation's provider home; Claude: the project's
 *     `.claude/settings.local.json`). Offered only where the provider offered it.
 *   - `cancel`: the provider's own cancel with the CLI's effect. Codex's command/file cancel ends
 *     the turn; an elicitation cancel cancels only that request; Claude denies with
 *     `interrupt: true`. Distinct from `deny`, never emitted for UI "Deny". This app adds no stop.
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
  /** The provider's own choice that outlives the conversation. */
  z.object({ outcome: z.literal('allow_always') }),
  z.object({ outcome: z.literal('cancel') }),
])

export type PermissionDecision = z.infer<typeof permissionDecisionSchema>

/**
 * The neutral outcomes a user can choose for a `permission_request`. A card offers only what its
 * `scope.availableDecisions` lists, and adapters validate answers against it, except for
 * {@link ALWAYS_HONOURED}. A producer must not build an offer as if that exemption did not exist.
 */
export const permissionOutcomeSchema = z.enum([
  'allow',
  'allow_for_session',
  'allow_all_for_session',
  'allow_always',
  'deny',
  'cancel',
])
export type PermissionOutcome = z.infer<typeof permissionOutcomeSchema>

/**
 * The outcomes both adapters honour whatever the request offered, so declining always stays
 * possible. It puts no button anywhere (a surface draws `scope.availableDecisions`); producers add
 * it through {@link publishedOffer}. Both are refusals, so it widens nothing.
 */
export const ALWAYS_HONOURED: readonly PermissionOutcome[] = ['deny', 'cancel']

/**
 * Whether {@link ALWAYS_HONOURED} covers this outcome. A function rather than an exported `Set`, so
 * a caller cannot mutate the floor.
 */
export function isAlwaysHonoured(outcome: PermissionOutcome): boolean {
  return ALWAYS_HONOURED.includes(outcome)
}

/**
 * What a request publishes: the producer's positives in its own order, then
 * {@link ALWAYS_HONOURED} (not drawn twice). Without it a fail-closed card, where every positive is
 * withheld on purpose, would show no control at all. It widens nothing. A surface must not add
 * refusals itself; the floor belongs to whoever publishes the request.
 */
export function publishedOffer(positives: readonly PermissionOutcome[]): PermissionOutcome[] {
  return [...positives.filter((outcome) => !isAlwaysHonoured(outcome)), ...ALWAYS_HONOURED]
}

/**
 * A card's `persistence` is what its buttons can grant, never what the provider merely proposed:
 * `always` if an offered button outlives the conversation, `session` if one grants beyond this
 * action, else `once`.
 */
export function persistenceOf(offer: readonly PermissionOutcome[]): 'once' | 'session' | 'always' {
  // A button that outlives the conversation is the widest thing the card can grant.
  if (offer.includes('allow_always')) return 'always'
  return offer.some(
    (outcome) => outcome === 'allow_for_session' || outcome === 'allow_all_for_session',
  )
    ? 'session'
    : 'once'
}

/**
 * A policy amendment the provider proposed for future actions, disclosed because it would widen
 * standing permission. Proposed, not applied: it takes effect only through an `allow_always` the
 * provider offers; a card's Allow is the plain accept.
 */
const permissionAmendmentSchema = z.object({
  /** `exec` = auto-allow similar commands; `network` = allow/deny a host for later requests. */
  kind: z.enum(['exec', 'network']),
  /** Human-readable amendment scope (the command pattern, or e.g. `allow api.example.com`). */
  detail: z.string(),
})
export type PermissionAmendment = z.infer<typeof permissionAmendmentSchema>

/**
 * A grant's provider-native rule:
 *  - `tool`: a permission rule as the provider spells it; no `content` means the whole tool;
 *    `server` names an MCP server where the rule is keyed by server and tool.
 *  - `mode`: a mode the grant switches the conversation into (Claude's `acceptEdits`).
 *  - `directory`: a folder added to the conversation's working set.
 *  - `command-prefix`: Codex's `prefix_rule`: every command whose argv starts with `prefix`.
 */
const grantRuleSchema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('tool'),
    tool: z.string(),
    content: z.string().optional(),
    server: z.string().optional(),
    /** Exact identity used by the provider’s blanket-grant list, when known. */
    listedAs: z.string().optional(),
  }),
  z.object({ kind: z.literal('mode'), mode: z.string() }),
  z.object({ kind: z.literal('directory'), path: z.string() }),
  z.object({ kind: z.literal('command-prefix'), prefix: z.array(z.string()) }),
])
export type GrantRule = z.infer<typeof grantRuleSchema>

/**
 * What each standing button on a card installs, keyed by the button's own outcome, plus the file
 * where a grant that outlives the conversation is kept. Absent means the adapter cannot say, not
 * that the grant covers nothing.
 */
const permissionGrantsSchema = z.object({
  /** What `allow_for_session` installs for this conversation: the provider's own rule. */
  allow_for_session: z.array(grantRuleSchema).optional(),
  /** What `allow_all_for_session` installs for this conversation: the whole tool. */
  allow_all_for_session: z.array(grantRuleSchema).optional(),
  /**
   * What `allow_always` keeps beyond this conversation. On Claude, pressing it also installs what
   * `allow_for_session` lists.
   */
  allow_always: z.array(grantRuleSchema).optional(),
  /** Where `allow_always` is kept: Claude's project local settings, Codex's provider home. */
  alwaysFile: z.string().optional(),
})
export type PermissionGrants = z.infer<typeof permissionGrantsSchema>

/**
 * Provider-neutral security scope of a `permission_request`: the full consequence of approving, so
 * a user cannot approve materially more than the card showed. Never embeds raw provider JSON; the
 * adapter keeps the original request by id to answer on.
 */
export const permissionScopeSchema = z.object({
  /** Working directory the action runs in, if known. */
  cwd: z.string().optional(),
  /**
   * Filesystem paths the action would read/write/affect. Entries are either access-labelled
   * (prefixed `read `, `write ` or `restrict ` for a sandbox deny entry, from a requested
   * permission) or bare (a best-effort hint parsed from the action). The target may be a path,
   * `glob:<pattern>` or `special:<kind>`, so render entries as text, not as paths to stat.
   */
  paths: z.array(z.string()),
  /** Network hosts the action would reach. */
  networkHosts: z.array(z.string()),
  /**
   * `once` = this action only; `session` = a session-wide grant; `always` = a button on the card
   * installs a rule that outlives the conversation. See {@link persistenceOf}.
   */
  persistence: z.enum(['once', 'session', 'always']),
  /** What each standing button installs; see {@link permissionGrantsSchema}. */
  grants: permissionGrantsSchema.optional(),
  /** A session-wide filesystem grant root the request asks to open, if any. */
  grantRoot: z.string().optional(),
  /** Policy amendments the provider proposed for future actions — see {@link permissionAmendmentSchema}. */
  amendments: z.array(permissionAmendmentSchema),
  /** The outcomes the provider actually offers for this request (drives decision validation). */
  availableDecisions: z.array(permissionOutcomeSchema),
  /**
   * Why this request offers no way to allow it; present only when it offers none. Written rather
   * than inferred, because {@link publishedOffer} always fills `availableDecisions` with refusals.
   * Carries a word; the surface carries the sentence.
   *  - `could-not-describe-the-grant`: accepting would grant something this app cannot display
   *    faithfully, so every positive is withheld. Says that, never what.
   *  - `could-not-represent-the-answers`: the provider offered a way to accept that has no neutral
   *    outcome here.
   *  - `none-was-offered`: the provider enumerated no way to allow.
   * Absent means a way to allow is offered.
   */
  noPositiveBecause: z
    .enum(['could-not-describe-the-grant', 'could-not-represent-the-answers', 'none-was-offered'])
    .optional(),
  /**
   * True when the adapter could not fully represent the request's scope in this neutral shape (a
   * broader/opaque request — e.g. extra permission profiles, or a decision option we can't map).
   * The UI must treat it as broad; it is surfaced, never silently dropped.
   */
  underDisclosed: z.boolean(),
  /**
   * The session's approval mode. In `auto` a card is rare, and labelling it tells the user that
   * everything else in the session runs unprompted. Claude's plan-mode asks still reach the person
   * in `auto`. Absent means `ask`.
   */
  approvalMode: z.enum(['ask', 'auto']).optional(),
})
export type PermissionScope = z.infer<typeof permissionScopeSchema>

/**
 * The object half of {@link userInputOptionSchema}: what an option is once the legacy string form
 * has been coerced into it.
 */
const userInputOptionObject = z.object({
  /** What the user picks, and what the answer is made of; forwarded to the provider verbatim. */
  label: z.string(),
  /**
   * Why the model offered it. Both providers require it; it is optional here only because stored
   * rows from older string-form options have none, and an absent one renders as nothing. `preview`
   * is deliberately not carried: it is a separate panel, not a line under a label.
   */
  description: z.string().optional(),
})

/**
 * One offered choice on a {@link userInputQuestionSchema}. A union because stored rows hold options
 * as bare strings; the string branch coerces to `{label}`. Replay does not run Zod, so it must go
 * through {@link storedQuestionsParsed}, or legacy string options render blank.
 */
const userInputOptionSchema = z.union([
  z.string().transform((label): UserInputOption => ({ label })),
  userInputOptionObject,
])
export type UserInputOption = z.infer<typeof userInputOptionObject>

/**
 * One structured question on a `user_input_request`, built from a Claude `AskUserQuestion` or Codex
 * `item/tool/requestUserInput` question; carries no raw provider payload.
 */
export const userInputQuestionSchema = z.object({
  /** Stable id to answer against (Codex question id, or a positional `q{n}`). */
  id: z.string(),
  /** The question text. */
  prompt: z.string(),
  /**
   * The compact label both providers send and bound (Claude: max 12 chars). Nothing here
   * truncates; an over-long one is shown as sent. Optional because older stored rows have none.
   */
  header: z.string().optional(),
  /** Available choices; empty = free-form answer. */
  options: z.array(userInputOptionSchema),
  /**
   * This question also takes an answer that is not on the list. Both providers guarantee a
   * free-form escape on ordinary questions, so a card must not draw a text field only when there
   * are no options. Codex states it per question; Claude's is unconditional, so it is set from
   * whether options exist. {@link answerToForward} enforces it. Absent means labels only.
   */
  allowOther: z.boolean().optional(),
  /**
   * What the user types here must not be shown as they type it. Codex declares `isSecret` per
   * question; Claude has no equivalent. It masks only the free-form input and is a display rule:
   * answer values are never persisted.
   */
  secret: z.boolean().optional(),
  /**
   * This question takes several answers. Claude declares `multiSelect` on every question, and one
   * call can mix them; Codex has no such flag, so its questions are single-select. Optional
   * because stored rows predate it and replay does not run Zod, so no default is applied. Absent
   * means unknown, and a card renders it as single-select.
   */
  multiSelect: z.boolean().optional(),
})
export type UserInputQuestion = z.infer<typeof userInputQuestionSchema>

/**
 * Parse the questions of a stored `user_input_request`, which replay otherwise casts without
 * parsing. Parsing with the live schema coerces legacy string options to `{label}` (adding nothing
 * else) and throws on malformed shapes, so the row is skipped rather than replayed as something
 * else. Takes `unknown` to force the check.
 *
 * It validates shape only and deliberately does not call {@link duplicateAnswerKey}: that defect is
 * about delivery, and rejecting a readable stored row would drop a card that really happened.
 */
export function storedQuestionsParsed(questions: unknown): readonly UserInputQuestion[] {
  return z.array(userInputQuestionSchema).parse(questions)
}

/**
 * The first key that appears twice, or `null` when every one is distinct.
 *
 * A question set whose answers cannot be told apart must never become a card: two questions sharing
 * the provider's answer key would overwrite one answer with the other on the way out. The caller
 * passes the key the provider uses (Codex: the question id; Claude: the question text, since its
 * neutral ids are positional). The remedy is to fail the call closed before anything is shown.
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
 * Returns the first option label made only of whitespace, or `null`. Such an option is a dead
 * control (picking it reads as nothing chosen), so the whole call is refused before a card is
 * published. Labels are never trimmed, renamed or filtered; a non-breaking space counts as whitespace.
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
 * The two consent cards that move plan mode, named by what approving does rather than by the
 * provider's tool name. Closed, because the sentence a person reads is keyed by it.
 * `start-planning` appears only on older stored rows, which must still parse.
 */
export const PLAN_CONSENTS = ['start-planning', 'stop-planning'] as const

/**
 * Which way approving a zero-question consent card moves the conversation. See
 * {@link PLAN_CONSENTS}; absent on every request that is not one of those two.
 */
export type PlanConsent = (typeof PLAN_CONSENTS)[number]

/**
 * The requested scope of a permission-grant `user_input_request` (Codex
 * `item/permissions/requestApproval`) — neutral, no raw payload.
 */
export const userInputPermissionSchema = z.object({
  /** Working directory the request applies to, if given. */
  cwd: z.string().optional(),
  /**
   * Written by no producer; old rows still carry it. It was the request's `reason` with no author,
   * which the model writes, so it would show as an unlabelled agent sentence. Kept so old rows parse.
   */
  reason: z.string().optional(),
  /**
   * The model's own words for this request, under its author's name; present only when the model
   * wrote some. Never a scope line: {@link paths} and {@link network} are what a grant authorizes.
   */
  agentReason: z.string().optional(),
  /**
   * Requested extra filesystem access, every entry access-labelled with a `read ` / `write ` /
   * `restrict ` prefix (`restrict ` marks a sandbox deny entry), covering both the legacy arrays and
   * the newer `entries` forms, so the UI sees everything a positive decision would grant. A request
   * that cannot be displayed truthfully is failed closed by the adapter rather than granted unseen.
   */
  paths: z.array(z.string()),
  /** Whether extra network access is requested. */
  network: z.boolean(),
})
export type UserInputPermission = z.infer<typeof userInputPermissionSchema>

/**
 * Response to a `user_input_request`. These are requests the provider blocks on, so `reject` is the
 * safe default: each adapter maps it to that method's documented denied/empty payload, never a
 * JSON-RPC error. The `answer` variant correlates answers by question id
 * (`{ answers: { [questionId]: string | string[] } }`); the array form is for multi-select
 * questions. A request with unanswered questions is failed closed, never partially forwarded; an
 * answer to an unknown id is ignored. {@link answerToForward} decides what is usable, for both
 * adapters.
 */
const answerValueSchema = z.union([z.string(), z.array(z.string())])

/**
 * The answers, keyed by ids the provider chose, rebuilt on a null-prototype object. Not `z.record`:
 * ids are unrestricted strings, so `__proto__` is legal; a plain object would swallow it as a
 * prototype write and Zod's record drops it, leaving the question unanswered. Downstream readers
 * still use `Object.hasOwn`, since the prototype does not survive IPC.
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
    /** Why it was declined, for a provider whose answer can carry it; absent when none was given. */
    reason: z.string().optional(),
  }),
])

export type UserInputResponse = z.infer<typeof userInputResponseSchema>

/**
 * What an answer becomes on the wire, or why it cannot go at all. `forwardable` carries the
 * canonical value of every question by neutral id: chosen labels, blank members dropped, in the
 * user's order, each verbatim. An adapter forwards only from this.
 */
export type AnswerToForward =
  | {
      readonly forwardable: true
      readonly values: ReadonlyMap<string, readonly string[]>
      /**
       * The answers that were typed rather than picked, by question id. Neither provider marks
       * these on the wire, so the distinction is drawn here, where the options are; it is what makes
       * {@link UserInputQuestion.allowOther} enforceable.
       */
      readonly typed: ReadonlyMap<string, readonly string[]>
    }
  /** Why not — an adapter diagnostic for the log, naming the question ids. Never UI copy. */
  | { readonly forwardable: false; readonly why: string }

/**
 * Whether a value is exactly one of the labels this question offers. Equality is exact, with no
 * trimming, and the card applies the same rule; the card cannot import this (the renderer takes
 * only types from the runtime), so a test drives the same fixture through both.
 */
export function isOfferedLabel(question: UserInputQuestion, value: string): boolean {
  return question.options.some((option) => option.label === value)
}

/**
 * Can this answer be told to a provider as a human's choice, and as what? Both adapters call it
 * when the answer is given and refuse there (`AnswerRefused('not-usable')`), so the ledger never
 * says `Answered` when the adapter denies. It returns the canonical values, so the value validated
 * is the value forwarded.
 *
 *  - Every question must be answered; an absent id fails closed.
 *  - Something must be chosen: `''`, `[]` and arrays of blanks say nothing.
 *  - Not several for a question that takes one (`multiSelect !== true`).
 *  - A value not among a question's labels is an `Other` answer, allowed only when
 *    {@link UserInputQuestion.allowOther} is true; a question with no options is free-form.
 *
 * Membership is exact. A typed value is never trimmed (it is the user's own words) and is reported
 * in `typed`; emptiness alone is decided on the trimmed value. An answer to an unknown id is
 * ignored, since the loop is over the questions. Uses `Object.hasOwn`, never `in`, because an id
 * like `constructor` would otherwise count as answered.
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
