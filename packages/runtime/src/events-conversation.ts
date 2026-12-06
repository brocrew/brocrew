import { z } from 'zod'
import { nativeRunSchema } from './native-run'
import { isMessageAct } from './message-act'
import { MAX_FILE_DIFF_BYTES } from './file-change'
import { MAX_BACKGROUND_ID } from './background-work'

/**
 * A coalesced chunk of streamed assistant text. Adapters coalesce raw token deltas, then emit one
 * authoritative `assistant_message`.
 *
 * It has no `parentToolCallId` on purpose: measured stream frames never carry a non-null parent,
 * so a child's prose arrives only as the authoritative message.
 */
export const assistantDeltaSchema = z.object({
  type: z.literal('assistant_delta'),
  text: z.string(),
})

/**
 * An authoritative assistant message block, the text the UI should render in place of any
 * delta-accumulated text. Preceding deltas are best-effort and need not concatenate to this text.
 */
export const assistantMessageSchema = z.object({
  type: z.literal('assistant_message'),
  text: z.string(),
  /** The provider explicitly marked this message's role. Absent on older recordings. */
  phase: z.enum(['commentary', 'final']).optional(),
  /** Correlates confirmations of the same provider message without matching its text. */
  messageId: z.string().optional(),
  /**
   * The tool call that dispatched the child who said this; kept so child speech is not shown as the
   * parent's. Absent means the main agent said it.
   */
  parentToolCallId: z.string().optional(),
  /**
   * Questions the agent asked without waiting for the answer (Codex async user input). The `text`
   * already carries them; this lets a surface draw the options. Nothing waits on them, and an
   * answer is an ordinary reply. Bounded by {@link ASKED_QUESTION_LIMITS}.
   */
  questions: z
    .array(z.object({ title: z.string(), options: z.array(z.string()).optional() }))
    .optional(),
})

/**
 * How much of an asked question an event carries. Past a count the rest is dropped; past a length
 * a string is cut with an ellipsis. The message `text` keeps the whole.
 */
export const ASKED_QUESTION_LIMITS = {
  questions: 10,
  options: 10,
  titleChars: 2000,
  optionChars: 500,
} as const

/**
 * Longest memory target a row may carry. Much shorter than a model-written path limit because this
 * one is derived by the app, is a filename inside one directory, and the full path stays in `summary`.
 */
export const MAX_MEMORY_PATH = 512

/** The agent invoked a tool. `id` correlates with the matching `tool_result`. */
export const toolCallSchema = z.object({
  type: z.literal('tool_call'),
  run: nativeRunSchema.optional(),
  /** Claude tool_use id / Codex itemId — correlates to `tool_result`. */
  id: z.string(),
  name: z.string(),
  /** Presentation only; absent on older calls, whose recorded name remains the label. */
  displayName: z.string().optional(),
  summary: z.string(),
  /** The sub-agent's dispatch tool-use id; absent for the main agent. Forwarded child calls
   * must stay on their own card instead of appearing as the parent's work. */
  parentToolCallId: z.string().optional(),
  /**
   * The id this provider accepts to list or stop the work this call started. Presence is not a
   * running claim; see {@link toolResultSchema}'s field of the same name.
   */
  backgroundId: z.string().max(MAX_BACKGROUND_ID).optional(),
  /**
   * This call's target inside the profile's memory store, relative to it, read only off a declared
   * path field (never from a shell command string). It does not claim the call succeeded, and
   * `summary` keeps the full path. Absent means nothing said the target was in the store.
   */
  memoryPath: z.string().max(MAX_MEMORY_PATH).optional(),
})

/** A tool finished. `ok` from Claude's error marker / Codex terminal status. */
export const toolResultSchema = z.object({
  type: z.literal('tool_result'),
  /** Updates the command opened by this call id; carries no new run identity. */
  run: nativeRunSchema.pick({ result: true }).optional(),
  id: z.string(),
  summary: z.string(),
  ok: z.boolean(),
  /** The app's message receipt identity, echoed by this exact provider tool result. */
  messageAct: z.string().max(48).refine(isMessageAct).optional(),
  /** Same attribution as {@link toolCallSchema}, carried so a result can be routed without
   *  depending on its call having been seen first. */
  parentToolCallId: z.string().optional(),
  /**
   * This receipt is a detachment, not a completion: the work is still running. `ok` stays true
   * because detaching succeeded. Read this flag, not the receipt wording, which is the provider's
   * and can change. Absent means not backgrounded as far as the provider has said.
   */
  backgrounded: z.boolean().optional(),
  /**
   * The id this provider accepts to list or stop the work this tool started (Claude's `task_id`,
   * Codex's `processId`). Presence is not a claim the work is backgrounded; {@link backgrounded}
   * is, since Codex puts a `processId` on foreground commands too.
   */
  backgroundId: z.string().max(MAX_BACKGROUND_ID).optional(),
  /**
   * How long the tool took, in milliseconds, as the provider measured it. Prefer it over a
   * duration derived from delivery stamps, and show only one. Zero is a value. Absent for a
   * detached call and for providers that do not report it, which never means instantaneous.
   */
  durationMs: z.number().finite().nonnegative().optional(),
})

/**
 * The model's own reasoning. The text is usually not ours to show: Claude reports only a token
 * estimate (so `tokens` and `redacted` are set and `text` is absent), and Codex delivers a summary
 * only when the turn asks for one, never the raw chain of thought.
 *
 * `text` absent with `redacted: true` means it thought and we cannot show what; the UI must not
 * treat that as "did not think".
 */
export const thinkingEventSchema = z.object({
  type: z.literal('thinking'),
  /** `delta` while it accumulates; `complete` when the block is closed. */
  phase: z.enum(['delta', 'complete']),
  /** The reasoning text, when the provider actually supplies words. Absent is normal. */
  text: z.string().optional(),
  /** True when reasoning happened but its text was withheld — never inferred from silence. */
  redacted: z.boolean().optional(),
  /** Reasoning tokens, as the provider counts them. Claude's is an estimate. */
  tokens: z.number().optional(),
})

/**
 * What the agent is doing right now: one pill, replaced as the phase changes and cleared by the
 * `turn` event. A `compaction` event also ends a `compacting` phase.
 *
 * Both providers raise `compacting` while a compaction is under way; nothing raises it for a
 * boundary already crossed. No turn id here: stale notifications are dropped by the adapters
 * before normalization.
 */
export const activityEventSchema = z.object({
  type: z.literal('activity'),
  phase: z.enum(['thinking', 'tool', 'waiting', 'compacting']),
  /** A short human-readable qualifier (a tool name, say). Optional by design. */
  detail: z.string().optional(),
})

/**
 * An image the agent produced, carried as a file path, never as bytes, so nothing large crosses IPC.
 *
 * `path` is checked by the adapter and absent when no file was found, for example because the
 * model moved it into the workspace. A consumer without a `path` should say the image is not there.
 */
export const imageEventSchema = z.object({
  type: z.literal('image'),
  /** The provider's own id for the item. Codex names the file after it. */
  imageId: z.string(),
  /**
   * Absolute path to the image on disk, resolved and checked by the adapter. Absent when the
   * file could not be found where the provider said it was.
   */
  path: z.string().optional(),
  /**
   * The prompt the image was actually generated from, used for a caption and `alt`. Capped here as
   * well as in the adapter because an imported bundle reaches the ledger without passing an adapter.
   */
  prompt: z.string().max(4096).optional(),
})

/**
 * One line of the agent's checklist. Provider statuses map onto these three one-for-one. Claude's
 * `deleted` is not here: a deleted task is removed from {@link planUpdateEventSchema}'s `steps`,
 * because showing it as done would be false.
 */
const planStepSchema = z.object({
  text: z.string(),
  status: z.enum(['pending', 'active', 'done']),
})

export type PlanStep = z.infer<typeof planStepSchema>

/**
 * The agent's working checklist. `steps` replaces the list and never appends; the Claude adapter
 * keeps its incremental todo list and restates it in full.
 *
 * `note` is a sentence about the plan, never a step. `body` is a plan document, unpopulated today.
 * `supersedes` lists the todo tool-call ids this event absorbed (only those it absorbed itself),
 * so they are not shown twice. No turn id, as for {@link activityEventSchema}.
 */
export const planUpdateEventSchema = z.object({
  type: z.literal('plan_update'),
  run: nativeRunSchema.optional(),
  steps: z.array(planStepSchema),
  note: z.string().optional(),
  body: z.string().optional(),
  supersedes: z.array(z.string()).optional(),
})

/**
 * The agent dispatched an agent of its own: one card per sub-agent, from `started` through
 * `progress` to `ended`. Both providers dispatch sub-agents.
 *
 * `agentId` is the identity every phase carries and the fold correlates on. `parentToolCallId`
 * nests the card under the dispatching tool row; it is optional because `task_updated` omits it,
 * and a card with no matching row stays top-level until one appears.
 *
 * `outcome` is set only from a status the provider reported. A sub-agent that ends without one is
 * shown as ended with no outcome, which is different from succeeded; `interrupted` is its own
 * answer and is never rounded to `failed`. No turn id, as for {@link activityEventSchema}.
 */
export const subAgentEventSchema = z.object({
  type: z.literal('sub_agent'),
  run: nativeRunSchema.optional(),
  /** Claude's `task_id`, Codex's `agentThreadId`. Stable across every phase — the correlation key. */
  agentId: z.string(),
  /**
   * What kind of identifier `agentId` is: `task` (Claude: work inside the parent's process, nothing
   * to open) or `thread` (Codex: a real thread with its own rollout). On the wire so a renderer
   * never decides this from a provider name. Absent on events persisted before it existed.
   */
  idKind: z.enum(['task', 'thread']).optional(),
  phase: z.enum(['started', 'progress', 'ended']),
  /** The dispatch tool-use id, for nesting. Optional because `task_updated` omits it. Codex always
   *  carries one — no ROW has ever borne that id, so the card stays top-level until one does. */
  parentToolCallId: z.string().optional(),
  /** What kind of agent: Claude's `subagent_type` (`general-purpose`, `Explore`, …), or Codex's
   *  `agentPath` — a name the model coined for this one child (`workspace_mapper`). */
  kind: z.string().optional(),
  /**
   * How this agent became known: `announced` (its dispatcher told us) or `observed` (only its own
   * thread's status did). `observed` means the parent is unknown and must be shown as such, never
   * guessed, and such a card is limited to status only. Absent means not stated and reads as
   * announced.
   */
  origin: z.enum(['announced', 'observed']).optional(),
  /** The dispatch's `description`: what this sub-agent was asked to do. */
  title: z.string().optional(),
  /** The tool it most recently ran, while it works. */
  lastTool: z.string().optional(),
  usage: z
    .object({
      tokens: z.number().optional(),
      toolCalls: z.number().optional(),
      ms: z.number().optional(),
    })
    .optional(),
  outcome: z.enum(['completed', 'failed', 'interrupted']).optional(),
  /** What it reported back. Claude sends the child's whole answer here. */
  summary: z.string().optional(),
})

/**
 * Context tokens and, when known, their window. The window must be positive to form a share.
 * `source` identifies the provider event; `windowSource` identifies where its denominator came
 * from. Older proportional readings have a valid window and may lack that provenance.
 */
export const contextReadingSchema = z.object({
  type: z.literal('context_reading'),
  reading: z.discriminatedUnion('kind', [
    z.object({ kind: z.literal('tokens'), used: z.number().finite().nonnegative() }),
    z.object({
      kind: z.literal('proportional'),
      used: z.number().finite().nonnegative(),
      window: z.number().finite().positive(),
      windowSource: z.enum(['reported', 'model-table']).optional(),
    }),
  ]),
  source: z.string().max(120),
  /**
   * Set by the adapter only when the reading is a model request's own usage: proof that the model
   * ran on the context as it stood. A reading a provider derives otherwise (a compaction's result)
   * leaves it out, and so does an adapter that cannot tell.
   */
  modelRequest: z.literal(true).optional(),
})

/**
 * Context was dropped: a compaction, kept as a durable transcript row and never filtered.
 *
 * Every magnitude is optional because Codex reports none; a row without numbers says only that a
 * compaction happened. `compactionId` is the dedup key, since Codex reports its item twice.
 */
export const compactionEventSchema = z.object({
  type: z.literal('compaction'),
  compactionId: z.string().max(200).optional(),
  /** The sub-agent call whose own context was compacted; absent for the conversation's own. */
  parentToolCallId: z.string().optional(),
  /** Tokens in context BEFORE, when the provider said. Claude's `pre_tokens`. */
  before: z.number().finite().nonnegative().optional(),
  /** Tokens in context AFTER, when the provider said. Claude's `post_tokens`, itself optional. */
  after: z.number().finite().nonnegative().optional(),
  /**
   * Whether a human asked for it. Claude reports this; Codex does not, except for a compaction
   * BroBot itself requested, which its adapter marks `manual`.
   */
  trigger: z.enum(['manual', 'auto']).optional(),
  /** The provider's own signal name — `compact_boundary`, `contextCompaction`. */
  source: z.string().max(120),
})

/**
 * The agent changed files. One event per report, carrying every file it named, as a replacement
 * and not a delta: the fold keeps the latest record per path.
 *
 * `changes` may be empty when `underDisclosed` is set (a change happened, contents unknown); no
 * path or count is invented for it. `dropped` counts files beyond {@link MAX_CHANGED_FILES} so a cap
 * is never silent. `source` is the provider's own signal name (`turn/diff/updated` for Codex, the
 * tool name for Claude).
 */
export const fileChangeEventSchema = z.object({
  type: z.literal('file_change'),
  changes: z.array(
    z.object({
      path: z.string().max(4096),
      status: z.enum(['added', 'modified', 'deleted', 'renamed', 'touched']),
      oldPath: z.string().max(4096).optional(),
      added: z.number().int().nonnegative().optional(),
      removed: z.number().int().nonnegative().optional(),
      // Bytes, not `.max()`: that counts UTF-16 units, so an imported CJK diff could pass the byte bound.
      diff: z
        .string()
        .refine((text) => Buffer.byteLength(text, 'utf8') <= MAX_FILE_DIFF_BYTES, {
          message: `diff exceeds ${MAX_FILE_DIFF_BYTES} bytes`,
        })
        .optional(),
      oversize: z.boolean().optional(),
      crowdedOut: z.boolean().optional(),
    }),
  ),
  /** True when a change is known to have happened and the provider did not say which files. */
  underDisclosed: z.boolean().optional(),
  /** Files the report named beyond the cap. Absent or 0 normally. */
  dropped: z.number().int().nonnegative().optional(),
  source: z.string().max(120),
})

/** A provider-reported published change, mapped into a neutral transcript fact. */
export const codeChangePublishedSchema = z.object({
  type: z.literal('code_change_published'),
  provider: z.string().regex(/\S/),
  url: z.url({ protocol: /^https?$/ }),
  repo: z.string().regex(/\S/),
  identifier: z.string().regex(/\S/),
  action: z.string().regex(/\S/),
})
