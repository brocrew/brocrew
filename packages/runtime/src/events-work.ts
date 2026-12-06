import { z } from 'zod'
import { nativeRunSchema } from './native-run'
import { MAX_WORKFLOW_AGENTS, MAX_WORKFLOW_DESCRIPTION, MAX_WORKFLOW_TEXT } from './workflow-run'
import {
  MAX_SCHEDULED_JOBS,
  MAX_SCHEDULE_PROMPT,
  MAX_SCHEDULE_TEXT,
  NOT_STARTED_BECAUSE,
} from './scheduled-work'
import {
  MAX_COMMAND_ALIASES,
  MAX_COMMAND_NAME,
  MAX_COMMAND_TEXT,
  MAX_SKILL_PATH,
  MAX_SKILL_SCOPE,
  MAX_PROVIDER_COMMANDS,
} from './provider-commands'
import {
  MAX_DECLARED_TOOLS,
  MAX_PUBLISHED_SERVERS,
  MAX_PUBLISHED_TOOLS,
  MAX_STATUS_WORD,
  MAX_TOOL_NAME,
  MAX_TOOL_PARAMETERS,
  MAX_TOOL_TEXT,
} from './tool-inventory'
import {
  MAX_RECALL_ENTRIES,
  MAX_RECALL_NOTE,
  MAX_RECALL_PATH,
  MAX_RECALL_THREADS,
  MAX_THREAD_ID,
} from './memory-recall'

export { backgroundWorkSchema } from './background-work'

/**
 * A dynamic workflow run: one event per wire frame, merged in place onto the anchoring `Workflow`
 * tool call so frames add no transcript rows. See `workflow-run.ts` for the measured shape.
 *
 * `agents: []` and no `agents` key differ and the fold reads them differently, so the field is
 * not defaulted. `source` is the provider's own signal name, opaque here.
 */
export const workflowRunEventSchema = z.object({
  type: z.literal('workflow_run'),
  run: nativeRunSchema.optional(),
  /** `task_id`. The correlation key, and the ONLY one `task_updated` carries. */
  taskId: z.string().max(200),
  /** The `Workflow` tool call this hangs off. Absent on `task_updated`, which sends no id at all. */
  toolUseId: z.string().max(200).optional(),
  /**
   * Fields a producer writes use `MAX_WORKFLOW_TEXT`, since the normalizer's truncation appends an
   * ellipsis and a tighter bound would reject it. Identifiers are not capped this way: a truncated
   * id is a wrong id.
   */
  name: z.string().max(MAX_WORKFLOW_TEXT).optional(),
  description: z.string().max(MAX_WORKFLOW_DESCRIPTION).optional(),
  phases: z
    .array(
      z.object({
        index: z.number().int().finite().nonnegative(),
        title: z.string().max(MAX_WORKFLOW_TEXT),
      }),
    )
    .optional(),
  agents: z
    .array(
      z.object({
        agentId: z.string().max(200),
        label: z.string().max(MAX_WORKFLOW_TEXT),
        phaseIndex: z.number().int().finite().nonnegative(),
        state: z.enum(['queued', 'running', 'done', 'failed', 'unknown']),
        model: z.string().max(MAX_WORKFLOW_TEXT).optional(),
        // Epoch milliseconds as the provider sent them; only compared and displayed, never divided.
        queuedAt: z.number().finite().optional(),
        startedAt: z.number().finite().optional(),
        attempt: z.number().int().finite().positive().optional(),
        lastTool: z.string().max(MAX_WORKFLOW_TEXT).optional(),
        lastToolSummary: z.string().max(MAX_WORKFLOW_TEXT).optional(),
        tokens: z.number().finite().nonnegative().optional(),
        toolCalls: z.number().finite().nonnegative().optional(),
        durationMs: z.number().finite().nonnegative().optional(),
      }),
    )
    .max(MAX_WORKFLOW_AGENTS)
    .optional(),
  usage: z
    .object({
      tokens: z.number().finite().nonnegative().optional(),
      toolCalls: z.number().finite().nonnegative().optional(),
      ms: z.number().finite().nonnegative().optional(),
    })
    .optional(),
  /** `unknown` is a real ending: the provider closed the run with a status we could not read. */
  outcome: z.enum(['completed', 'failed', 'unknown']).optional(),
  /** Absolute path the run wrote its answer to. Opened on request; never inlined. */
  outputFile: z.string().max(4096).optional(),
  /** Agents past {@link MAX_WORKFLOW_AGENTS}. Absent or 0 normally; non-zero is said out loud. */
  droppedAgents: z.number().int().nonnegative().optional(),
  source: z.string().max(120),
})

const scheduleText = z.string().min(1).max(MAX_SCHEDULE_TEXT)
const anInstant = z.number().int().nonnegative()

/** What every receipt carries: the call, when it ran, and the sub-agent it ran inside, if any. */
const receiptBase = {
  run: nativeRunSchema.optional(),
  nominalAt: anInstant.optional(),
  toolUseId: scheduleText,
  /**
   * When the provider was about to run the call, on this host's clock. Absent when it was not seen,
   * or when the clock moved between this and {@link answeredAt}, so the two cannot be compared.
   */
  calledAt: anInstant.optional(),
  /** When the provider reported the call's result, on this host's clock. */
  answeredAt: anInstant,
  /** The sub-agent the call ran inside; absent for the conversation's own calls. */
  childId: scheduleText.optional(),
  /**
   * The app's calendar as it kept the receipt: which one, and the version of its zone data. A
   * job's time is placed only on the calendar it was created under.
   */
  stamp: z.object({ calendar: scheduleText, version: z.string().min(1).max(16_384) }).optional(),
}

/**
 * One scheduling call the provider ran and what it answered, read at its `PostToolUse` hook.
 * `result` is absent when the answer did not have the published shape. A failed call runs no such
 * hook, so it has no receipt. The create receipt retains its prompt for the scheduled job.
 */
const scheduleReceiptSchema = z.discriminatedUnion('action', [
  z.object({
    ...receiptBase,
    action: z.literal('create'),
    input: z
      .object({
        cron: scheduleText,
        prompt: z.string().optional(),
        recurring: z.boolean().optional(),
        durable: z.boolean().optional(),
      })
      .optional(),
    result: z
      .object({ id: scheduleText, recurring: z.boolean(), durable: z.boolean().optional() })
      .optional(),
  }),
  z.object({
    ...receiptBase,
    action: z.literal('cancel'),
    input: z.object({ id: scheduleText }).optional(),
    result: z.object({ id: scheduleText }).optional(),
  }),
  z.object({
    ...receiptBase,
    action: z.literal('list'),
    result: z
      .object({
        jobs: z
          .array(
            z.object({
              id: scheduleText,
              cron: scheduleText.optional(),
              recurring: z.boolean().optional(),
              durable: z.boolean().optional(),
            }),
          )
          .max(MAX_SCHEDULED_JOBS),
        /** Jobs the list carried that this receipt does not: past the cap, or with no id. */
        dropped: z.number().int().nonnegative().optional(),
      })
      .optional(),
  }),
  z.object({
    ...receiptBase,
    action: z.literal('wakeup'),
    input: z
      .object({
        delaySeconds: z.number().nonnegative().optional(),
        stop: z.boolean().optional(),
        prompt: z.string().optional(),
      })
      .optional(),
    result: z
      .object({
        /** When the wake-up will come, in epoch milliseconds, as the provider said; 0 on a stop. */
        scheduledFor: anInstant,
        stopped: z.boolean().optional(),
        cancelledWakeups: z.number().int().nonnegative().optional(),
      })
      .optional(),
  }),
])

/**
 * What this session has promised to do later; see `scheduled-work.ts`. The level arrives on the
 * `Stop` hook, not the message stream, and the app's host also states it from scheduling receipts.
 *
 * `jobs` absent means the frame did not state the level; `[]` means nothing is scheduled and clears
 * the registry. There is no `fired` field: a fired one-shot is simply gone from the next level.
 */
export const scheduledWorkSchema = z.object({
  type: z.literal('scheduled_work'),
  /** REPLACE, never merge. Every job that will wake this session, after this change. */
  jobs: z
    .array(
      z.object({
        id: z.string().max(MAX_SCHEDULE_TEXT),
        run: nativeRunSchema.optional(),
        schedule: z.string().max(MAX_SCHEDULE_TEXT).optional(),
        recurring: z.boolean().optional(),
        prompt: z.string().max(MAX_SCHEDULE_PROMPT).optional(),
        /** The minute it will next run, where the app knows it; only its own levels carry it. */
        nominalAt: anInstant.optional(),
        /** Why the app does not start its conversation for it; only its own levels carry it. */
        notStarted: z.enum(NOT_STARTED_BECAUSE).optional(),
      }),
    )
    .max(MAX_SCHEDULED_JOBS)
    .optional(),
  /**
   * Rows the level carried that this event does not, so a cap is never silent: entries past
   * {@link MAX_SCHEDULED_JOBS} plus entries with no id. Absent or 0 normally.
   */
  dropped: z.number().int().nonnegative().optional(),
  /**
   * One scheduling call the provider ran, read as it happened. A row that carries one states no
   * level (`jobs` absent): what it changed is the level's to say.
   */
  receipt: scheduleReceiptSchema.optional(),
  /**
   * The provider began a new conversation under this session just before this row (a
   * `conversation_reset`): written by the app, and it states no level. Whether a job from before
   * it is still scheduled is the provider's to say, in the next level it states.
   */
  reset: z.literal(true).optional(),
  source: z.string().max(120),
})

/**
 * What the running agent will answer to; see `provider-commands.ts`. `commands` is required because
 * this event has no other payload. It REPLACES the cached list, as the SDK instructs, so a command
 * removed mid-session does not linger.
 */
export const providerCommandsSchema = z.object({
  type: z.literal('provider_commands'),
  /** Every command the agent has, after this change. REPLACE, never merge. */
  commands: z
    .array(
      z.object({
        name: z.string().max(MAX_COMMAND_NAME),
        description: z.string().max(MAX_COMMAND_TEXT).optional(),
        argumentHint: z.string().max(MAX_COMMAND_TEXT).optional(),
        aliases: z.array(z.string().max(MAX_COMMAND_NAME)).max(MAX_COMMAND_ALIASES).optional(),
        skill: z
          .object({
            path: z.string().max(MAX_SKILL_PATH),
            scope: z.string().max(MAX_SKILL_SCOPE),
            description: z.string().max(MAX_COMMAND_TEXT).optional(),
          })
          .optional(),
      }),
    )
    .max(MAX_PROVIDER_COMMANDS),
  /** What a person types before a name (`/` for Claude, `$` for Codex); stated once per event. */
  prefix: z.string().max(4),
  /**
   * Rows the provider named that this event does not carry, so a cap is never silent: entries past
   * {@link MAX_PROVIDER_COMMANDS} plus entries with no usable name. Absent or 0 normally.
   */
  dropped: z.number().int().nonnegative().optional(),
  source: z.string().max(120),
})

/**
 * The tools this conversation has; see `tool-inventory.ts` for the two halves and the bounds.
 * Both payload fields are required and nullable so there are three states: no event (nobody has
 * said), `published: null` (the provider publishes no inventory, as Codex), or a published
 * inventory. REPLACE, never merge: Claude re-publishes on every init, and a merge would keep a
 * server that dropped out.
 */
export const toolInventorySchema = z.object({
  type: z.literal('tool_inventory'),
  /**
   * How this provider spells a server's tool (`mcp__` prefix and `__` separator on Claude, no
   * prefix on Codex). Stated by the adapter so a renderer never decides it from a provider name.
   */
  naming: z.object({
    prefix: z.string().max(MAX_TOOL_NAME),
    separator: z.string().min(1).max(MAX_TOOL_NAME),
  }),
  /** What BroBot handed this session: offered, never proof. `null` when no toolset was given. */
  declared: z
    .object({
      server: z.string().max(MAX_TOOL_NAME),
      instructions: z.string().max(MAX_TOOL_TEXT).optional(),
      tools: z
        .array(
          z.object({
            name: z.string().max(MAX_TOOL_NAME),
            description: z.string().max(MAX_TOOL_TEXT),
            parameters: z
              .array(
                z.object({
                  name: z.string().max(MAX_TOOL_NAME),
                  type: z.string().max(MAX_TOOL_NAME),
                  required: z.boolean(),
                  description: z.string().max(MAX_TOOL_TEXT).optional(),
                }),
              )
              .max(MAX_TOOL_PARAMETERS),
          }),
        )
        .max(MAX_DECLARED_TOOLS),
    })
    .nullable(),
  /**
   * What the child published about itself, the only evidence in this event. `null` means the
   * provider publishes no inventory, which is not the same as an empty one.
   */
  published: z
    .object({
      /** Model-visible names, verbatim and provider-qualified. Built-ins and MCP tools in one list. */
      tools: z.array(z.string().max(MAX_TOOL_NAME)).max(MAX_PUBLISHED_TOOLS),
      servers: z
        .array(
          z.object({
            name: z.string().max(MAX_TOOL_NAME),
            /** The provider's own word, not narrowed. */
            status: z.string().max(MAX_STATUS_WORD),
            connectionKind: z.string().max(MAX_STATUS_WORD).optional(),
          }),
        )
        .max(MAX_PUBLISHED_SERVERS),
    })
    .nullable(),
  /** Rows either half named that this event does not carry, so a cap is never silent. */
  dropped: z.number().int().nonnegative().optional(),
  source: z.string().max(120),
})

/**
 * The agent's claim that it read a memory source (Codex's `memoryCitation`). It says the agent
 * said it used this, not that the app saw a file read, so recall paths are displayed and never
 * opened; see `memory-recall.ts`.
 *
 * Only Codex publishes this, so a Claude session emits none and a missing row never means nothing
 * was consulted. A reply with a null citation emits no event.
 */
export const memoryRecallSchema = z.object({
  type: z.literal('memory_recall'),
  /**
   * The files the agent cited, in the model's own order of importance; never re-sorted. Never
   * empty: an event with nothing to name is not emitted.
   */
  entries: z
    .array(
      z.object({
        /** Relative to the profile's memory base path, and never resolved. See `memory-recall.ts`. */
        path: z.string().max(MAX_RECALL_PATH),
        /** 1-based, inclusive, and present only as a PAIR — a half range is not a range. */
        lineStart: z.number().int().finite().nonnegative().optional(),
        lineEnd: z.number().int().finite().nonnegative().optional(),
        /** The model's own words for how it used this file. Clipped, never dropped. */
        note: z.string().max(MAX_RECALL_NOTE).optional(),
      }),
    )
    .max(MAX_RECALL_ENTRIES),
  /** Entries the citation named that this event does not carry, so a cap is never silent. */
  dropped: z.number().int().nonnegative().optional(),
  /**
   * Ids of earlier sessions the model says it drew on. Carried but never drawn: the model
   * transcribes them and nothing here can resolve one to a conversation.
   */
  threadIds: z.array(z.string().max(MAX_THREAD_ID)).max(MAX_RECALL_THREADS).optional(),
  /** Ids past the cap. Absent or 0 normally. */
  threadsDropped: z.number().int().nonnegative().optional(),
  source: z.string().max(120),
})
