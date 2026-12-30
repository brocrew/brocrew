import { z } from 'zod'
import { nativeRunSchema } from './native-run'
import { isMessageAct } from './message-act'
import { MAX_FILE_DIFF_BYTES } from './file-change'
import { MAX_BACKGROUND_ID } from './background-work'

/**
 * Streamed assistant text; the authoritative text follows as `assistant_message`. No
 * parentToolCallId: a child's text is attributed on its assistant_message.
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
  /** The provider's own commentary/final marking, when it gave one. */
  phase: z.enum(['commentary', 'final']).optional(),
  /** Correlates confirmations of the same provider message without matching its text. */
  messageId: z.string().optional(),
  /**
   * The tool call that dispatched the child who said this; kept so child speech is not shown as the
   * parent's. Absent means the main agent said it.
   */
  parentToolCallId: z.string().optional(),
  /**
   * Questions asked without waiting (already in `text`), so a surface can draw options; a reply is
   * an ordinary message. The adapter caps them with ASKED_QUESTION_LIMITS.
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

/** Shorter than other path caps: this path is app-derived and relative to the memory store. */
export const MAX_MEMORY_PATH = 512

export const toolCallSchema = z.object({
  type: z.literal('tool_call'),
  run: nativeRunSchema.optional(),
  /** Claude tool_use id / Codex itemId — correlates to `tool_result`. */
  id: z.string(),
  name: z.string(),
  /** Display only; when absent, `name` is the label. */
  displayName: z.string().optional(),
  /** A server's tool as a person reads it: "Speak, with ElevenLabs". This app puts it there. */
  toolSaid: z.string().optional(),
  summary: z.string(),
  /** The dispatching tool-use id for a sub-agent's call; absent for the main agent. */
  parentToolCallId: z.string().optional(),
  /**
   * The id this provider accepts to list or stop the work this call started. Presence is not a
   * running claim; see {@link toolResultSchema}'s field of the same name.
   */
  backgroundId: z.string().max(MAX_BACKGROUND_ID).optional(),
  /**
   * Target relative to the profile's memory store, read off a declared path field rather than a
   * shell command. It does not say the call succeeded.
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
   * A detachment, not a completion: the work still runs. Read this flag, not the provider's
   * wording.
   */
  backgrounded: z.boolean().optional(),
  /**
   * The id this provider accepts to list or stop the work this tool started (Claude's `task_id`,
   * Codex's `processId`). Presence is not a claim the work is backgrounded; {@link backgrounded}
   * is, since Codex puts a `processId` on foreground commands too.
   */
  backgroundId: z.string().max(MAX_BACKGROUND_ID).optional(),
  /**
   * As the provider or its host measured it; prefer over delivery-stamp durations. Absence does
   * not mean instantaneous.
   */
  durationMs: z.number().finite().nonnegative().optional(),
})

/**
 * `text` is often absent (Claude gives only a token estimate; Codex gives a summary when asked).
 * `redacted` without text means it thought; do not show it as not thinking.
 */
export const thinkingEventSchema = z.object({
  type: z.literal('thinking'),
  phase: z.enum(['delta', 'complete']),
  text: z.string().optional(),
  /** True when reasoning happened but its text was withheld — never inferred from silence. */
  redacted: z.boolean().optional(),
  /** Reasoning tokens, as the provider counts them. Claude's is an estimate. */
  tokens: z.number().optional(),
})

/**
 * The current phase pill, replaced as it changes and cleared by `turn`; a main-thread
 * `compaction` also ends `compacting`.
 */
export const activityEventSchema = z.object({
  type: z.literal('activity'),
  phase: z.enum(['thinking', 'tool', 'waiting', 'compacting']),
  detail: z.string().optional(),
})

/**
 * Carried as a file path, not bytes, so nothing large crosses IPC. Without `path`, say the
 * image is missing.
 */
export const imageEventSchema = z.object({
  type: z.literal('image'),
  /** The provider's own id for the item. Codex names the file after it. */
  imageId: z.string(),
  /** Absolute path checked by the adapter; absent when the file was not found. */
  path: z.string().optional(),
  /** Capped here as well as in the adapter: imported bundles skip the adapter. */
  prompt: z.string().max(4096).optional(),
})

/** Claude's `deleted` has no status: a deleted task is removed from `steps`, not shown as done. */
const planStepSchema = z.object({
  text: z.string(),
  status: z.enum(['pending', 'active', 'done']),
})

export type PlanStep = z.infer<typeof planStepSchema>

/**
 * `steps` replaces the list, never appends. `supersedes` lists the todo tool-call ids this
 * event absorbed, so they are not shown twice.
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
 * One card per sub-agent, correlated on `agentId`. `outcome` comes only from a provider status;
 * ended without one is not success, and `interrupted` is not `failed`.
 */
export const subAgentEventSchema = z.object({
  type: z.literal('sub_agent'),
  run: nativeRunSchema.optional(),
  /** Claude's `task_id`, Codex's `agentThreadId`. Stable across every phase — the correlation key. */
  agentId: z.string(),
  /**
   * `task` (Claude, nothing to open) or `thread` (Codex, its own rollout); on the wire so
   * renderers need not infer it from the provider.
   */
  idKind: z.enum(['task', 'thread']).optional(),
  phase: z.enum(['started', 'progress', 'ended']),
  /**
   * Dispatch tool-use id for nesting; absent on `task_updated`. A card without a matching row
   * stays top-level.
   */
  parentToolCallId: z.string().optional(),
  /** What kind of agent: Claude's `subagent_type` (`general-purpose`, `Explore`, …), or Codex's
   *  `agentPath` — a name the model coined for this one child (`workspace_mapper`). */
  kind: z.string().optional(),
  /**
   * `announced` (its dispatcher told us) or `observed` (seen only through its own thread status;
   * the parent is unknown, so do not guess it).
   */
  origin: z.enum(['announced', 'observed']).optional(),
  /** The dispatch's `description`: what this sub-agent was asked to do. */
  title: z.string().optional(),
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

/** The model a reading is of, where its size is not named with every reading. */
const readingModel = z.string().max(200).optional()

/**
 * `windowSource` says where a proportional window came from; stored readings may lack it, or name
 * `model-table` for a size that was written into the app.
 */
export const contextReadingSchema = z.object({
  type: z.literal('context_reading'),
  reading: z.discriminatedUnion('kind', [
    z.object({
      kind: z.literal('tokens'),
      used: z.number().finite().nonnegative(),
      model: readingModel,
    }),
    z.object({
      kind: z.literal('proportional'),
      used: z.number().finite().nonnegative(),
      window: z.number().finite().positive(),
      windowSource: z.enum(['reported', 'model-table']).optional(),
      model: readingModel,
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
 * Magnitudes are optional because Codex reports none. `compactionId` dedupes Codex's doubled
 * item.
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
  /** Claude reports it; for Codex, only a compaction this app requested is marked `manual`. */
  trigger: z.enum(['manual', 'auto']).optional(),
  /** The provider's own signal name — `compact_boundary`, `contextCompaction`. */
  source: z.string().max(120),
})

/**
 * A replacement, not a delta: the fold keeps the latest record per path. `changes` may be empty
 * with `underDisclosed`. `source` is the Codex method or the Claude tool name.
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
  /** Files named beyond MAX_CHANGED_FILES. */
  dropped: z.number().int().nonnegative().optional(),
  source: z.string().max(120),
})

export const codeChangePublishedSchema = z.object({
  type: z.literal('code_change_published'),
  provider: z.string().regex(/\S/),
  url: z.url({ protocol: /^https?$/ }),
  repo: z.string().regex(/\S/),
  identifier: z.string().regex(/\S/),
  action: z.string().regex(/\S/),
})
