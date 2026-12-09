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
 * A dynamic workflow run: one event per provider frame. The transcript fold merges a run's
 * frames into one card keyed by `taskId`. `source` is the provider's own signal name.
 */
export const workflowRunEventSchema = z.object({
  type: z.literal('workflow_run'),
  run: nativeRunSchema.optional(),
  /** The provider's `task_id`, the key all of a run's frames share. */
  taskId: z.string().max(200),
  /** The `Workflow` tool call the run hangs off, from the first frame that names one. */
  toolUseId: z.string().max(200).optional(),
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
        // Epoch milliseconds, as the provider sent them.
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
  /** `unknown` is still an ending: closed with a status other than completed or failed. */
  outcome: z.enum(['completed', 'failed', 'unknown']).optional(),
  /** Where the run wrote its answer; the event does not carry the content. */
  outputFile: z.string().max(4096).optional(),
  /** Agents past {@link MAX_WORKFLOW_AGENTS}; the run card shows the count. */
  droppedAgents: z.number().int().nonnegative().optional(),
  source: z.string().max(120),
})

const scheduleText = z.string().min(1).max(MAX_SCHEDULE_TEXT)
const anInstant = z.number().int().nonnegative()

const receiptBase = {
  run: nativeRunSchema.optional(),
  nominalAt: anInstant.optional(),
  toolUseId: scheduleText,
  /**
   * When the provider was about to run the call, on this host's wall clock. Omitted when the
   * call's start is unknown or wall and monotonic time disagree.
   */
  calledAt: anInstant.optional(),
  /** When the provider reported the call's result, on this host's clock. */
  answeredAt: anInstant,
  /** The sub-agent the call ran inside; absent for the conversation's own calls. */
  childId: scheduleText.optional(),
  /** Added by the host as it keeps the receipt: its calendar identity and zone-data version. */
  stamp: z.object({ calendar: scheduleText, version: z.string().min(1).max(16_384) }).optional(),
}

/**
 * One scheduling call the provider ran, read at its tool hooks (see `claude/scheduling-calls.ts`).
 * `result` is absent when the answer did not have the published shape.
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
        /** Rows not carried: past the cap or without a usable id. */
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
        /** Epoch milliseconds, as the provider said. */
        scheduledFor: anInstant,
        stopped: z.boolean().optional(),
        cancelledWakeups: z.number().int().nonnegative().optional(),
      })
      .optional(),
  }),
])

/**
 * Work listed as scheduled for this session; see `scheduled-work.ts`. The provider states the
 * level on its `Stop` hook and the host writes levels of its own. `jobs` absent means the row
 * states no level; `[]` means nothing is scheduled.
 */
export const scheduledWorkSchema = z.object({
  type: z.literal('scheduled_work'),
  /** Replaces the previous level; never merged. */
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
   * Rows the level carried that this event does not: past {@link MAX_SCHEDULED_JOBS} or without an
   * id.
   */
  dropped: z.number().int().nonnegative().optional(),
  /** A row with a receipt states no level (`jobs` absent). */
  receipt: scheduleReceiptSchema.optional(),
  /**
   * Written by the app when the provider began a new conversation under this session; states no
   * level.
   */
  reset: z.literal(true).optional(),
  source: z.string().max(120),
})

/**
 * Each event replaces the whole list. `commands` is required so "not told" is the absence of
 * the event, not an empty field.
 */
export const providerCommandsSchema = z.object({
  type: z.literal('provider_commands'),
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
  /** Rows past {@link MAX_PROVIDER_COMMANDS} or with no usable name. */
  dropped: z.number().int().nonnegative().optional(),
  source: z.string().max(120),
})

/**
 * The tools this conversation has; see `tool-inventory.ts`. Each event replaces the last;
 * no event means nobody has said.
 */
export const toolInventorySchema = z.object({
  type: z.literal('tool_inventory'),
  /** How this provider qualifies a server's tool name, so a renderer need not guess it. */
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
 * The agent's claim that it used a memory source (Codex `memoryCitation`), not an observed read:
 * paths are shown, never opened. Claude emits none, so a missing row means nothing either way.
 */
export const memoryRecallSchema = z.object({
  type: z.literal('memory_recall'),
  /** In the model's order of importance. No event is emitted when no entry survives. */
  entries: z
    .array(
      z.object({
        /** As the model cited it, meant relative to the memory base path; not a path to open. */
        path: z.string().max(MAX_RECALL_PATH),
        /** Set together with `lineEnd` or not at all. */
        lineStart: z.number().int().finite().nonnegative().optional(),
        lineEnd: z.number().int().finite().nonnegative().optional(),
        /** The model's own words for how it used this file, clipped when too long. */
        note: z.string().max(MAX_RECALL_NOTE).optional(),
      }),
    )
    .max(MAX_RECALL_ENTRIES),
  /** Entries the citation named that this event does not carry, so a cap is never silent. */
  dropped: z.number().int().nonnegative().optional(),
  /**
   * Ids of earlier sessions the model says it drew on, transcribed by the model; nothing here
   * resolves one to a conversation.
   */
  threadIds: z.array(z.string().max(MAX_THREAD_ID)).max(MAX_RECALL_THREADS).optional(),
  /** Each too-long id, plus distinct ids past the cap; blank ids are not counted. */
  threadsDropped: z.number().int().nonnegative().optional(),
  source: z.string().max(120),
})
