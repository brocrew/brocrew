import { z } from 'zod'
import { nativeRunSchema, type NativeRun } from './native-run'

/** Background work may be a command or another kind of task. Some providers omit its kind. */
export interface BackgroundWork {
  readonly run?: NativeRun
  /** The id this provider accepts to list or stop this work — Claude `task_id`, Codex `processId`. */
  readonly id: string
  /** Only attach a tool call when the provider names it. Snapshot order does not establish a link. */
  readonly toolCallId?: string
  readonly kind?: string
  readonly description?: string
}

/** An unrecognized provider status is an unknown ending. */
export interface BackgroundWorkEnding {
  readonly run?: Partial<NativeRun>
  readonly id: string
  readonly toolCallId?: string
  readonly outcome: 'completed' | 'failed' | 'stopped' | 'unknown'
  readonly summary?: string
  /** Open the work's output on request. */
  readonly outputFile?: string
  /** From the call that started it to this ending, where its host measured it. */
  readonly durationMs?: number
}

export const MAX_BACKGROUND_WORK = 200

/** The normalizer may emit 200 characters plus an ellipsis. */
export const MAX_BACKGROUND_TEXT = 201

/** Keep event and stop-command id bounds in sync so a displayed id can be stopped. */
export const MAX_BACKGROUND_ID = 200

export function backgroundOutcome(status: string): BackgroundWorkEnding['outcome'] {
  if (status === 'completed') return 'completed'
  if (status === 'failed') return 'failed'
  // ⚠️ Claude reports a task the user stopped as `killed` on `task_updated.patch.status` and as
  // `stopped` on `task_notification.status` — `Query.stopTask`'s own doc promises the latter. Both
  // are the same event to a reader, and both are mapped, because a word we recognise and drop is
  // indistinguishable downstream from a word we never saw.
  if (status === 'stopped' || status === 'killed') return 'stopped'
  return 'unknown'
}

/**
 * The provider reports running snapshots and individual endings independently.
 * An absent snapshot leaves the registry alone. An empty snapshot clears it.
 */
export const backgroundWorkSchema = z.object({
  type: z.literal('background_work'),
  /** Replace the full running set. */
  running: z
    .array(
      z.object({
        id: z.string().max(MAX_BACKGROUND_ID),
        run: nativeRunSchema.optional(),
        toolCallId: z.string().max(MAX_BACKGROUND_ID).optional(),
        kind: z.string().max(80).optional(),
        description: z.string().max(MAX_BACKGROUND_TEXT).optional(),
      }),
    )
    .max(MAX_BACKGROUND_WORK)
    .optional(),
  /** Updates presentation without changing which work is running. */
  progress: z
    .object({
      id: z.string().max(MAX_BACKGROUND_ID),
      toolCallId: z.string().max(MAX_BACKGROUND_ID).optional(),
      run: nativeRunSchema.pick({ kind: true, progress: true }).partial(),
    })
    .optional(),
  ended: z
    .object({
      id: z.string().max(MAX_BACKGROUND_ID),
      run: nativeRunSchema.partial().optional(),
      toolCallId: z.string().max(MAX_BACKGROUND_ID).optional(),
      outcome: z.enum(['completed', 'failed', 'stopped', 'unknown']),
      summary: z.string().max(MAX_BACKGROUND_TEXT).optional(),
      outputFile: z.string().max(4096).optional(),
      durationMs: z.number().finite().nonnegative().optional(),
    })
    .optional(),
  /** Counts entries beyond the cap and entries without an id. */
  dropped: z.number().int().nonnegative().optional(),
  source: z.string().max(120),
})
