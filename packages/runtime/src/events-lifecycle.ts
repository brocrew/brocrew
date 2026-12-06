import { z } from 'zod'
import { providerSchema, sessionStatusSchema } from '@brobot2/shared'
import { MAX_BACKGROUND_ID, MAX_BACKGROUND_WORK } from './background-work'
import { MAX_SCHEDULE_PROMPT, MAX_SCHEDULE_TEXT } from './scheduled-work'
import { sessionRefSchema } from './session-ref'
import { providerRefusalSchema } from './provider-refusal'
import { providerBlockSchema } from './provider-block'

/**
 * Provider-session lifecycle. `ended` is reserved for the provider session actually closing,
 * not for a turn finishing: turn boundaries are the `turn` event plus `status: idle`.
 */
export const sessionEventSchema = z.object({
  type: z.literal('session'),
  state: z.enum(['started', 'resumed', 'ended']),
  ref: sessionRefSchema,
})

/**
 * The provider moved to a new conversation; resume must reopen {@link ref}. The app's own session
 * row, ledger and ordinals continue unchanged, so this must never be written as a non-ended
 * `session` event (that would clear the transcript's terminal latch).
 */
export const conversationResetEventSchema = z.object({
  type: z.literal('conversation_reset'),
  /** The resumable provider conversation, backed by its transcript on disk. */
  ref: sessionRefSchema,
  /** Provider signal names, such as Claude's `conversation_reset + system/init`, cited by the row. */
  source: z.string().max(120),
})

/**
 * A turn reached a terminal state, distinct from the session ending. `status: idle` accompanies
 * `completed`. The word is the provider's, whatever was asked; endings the app itself writes
 * (a forced end, a failed turn, a fatal error) carry {@link wordOf}.
 */
export const turnEventSchema = z.object({
  type: z.literal('turn'),
  state: z.enum(['completed', 'failed', 'interrupted']),
  /** The adapter observed an explicit provider block; state retains the provider's terminal word. */
  blocked: providerBlockSchema.optional(),
  /** Codex `turnId` when available; correlation only. */
  turnId: z.string().optional(),
  /** The reason the provider reported for this failed turn, if one was observed. */
  providerFailure: z.object({ message: z.string(), code: z.string().optional() }).optional(),
  /**
   * Present when this app wrote the ending, not the provider. A forced end can precede the
   * provider's own word, which is then absorbed, so such a row is the app's act. Absent on older
   * rows proves nothing. Must stay declared: undeclared keys are stripped at the wire.
   */
  wordOf: z.literal('this-app').optional(),
  /**
   * The turn ended on its provider's usage limit, recorded in the ending itself. Only on a
   * `failed` turn, and only from the provider's own signals.
   */
  limit: z
    .object({
      /** Whose limit, the provider that refused the turn. */
      provider: providerSchema,
      /** The window the provider named (`five_hour`, `seven_day`, a Codex limit), as it spelled it. */
      window: z.string().max(120).optional(),
      /** When the provider said it resets, epoch ms; absent when it did not say. */
      resetsAt: z.number().optional(),
      /**
       * The provider said more usage needs credits bought (Claude's `errorCode: 'credits_required'`):
       * its reset alone does not let the work go on.
       */
      creditsRequired: z.literal(true).optional(),
    })
    .optional(),
  /**
   * The turn ended because its provider refused the login the conversation was launched with
   * (Claude's fatal `auth_stale`, Codex's `unauthorized`). Only on a `failed` turn.
   */
  loginRefused: z.literal(true).optional(),
  /**
   * Beside {@link loginRefused} or {@link billingRefused} only: what was refused was an API key,
   * see {@link errorCauseSchema}.
   */
  onAKey: z.literal(true).optional(),
  /**
   * The turn failed because the provider would not bill the account it runs on: Claude's
   * `billing_error`, or Codex's out-of-quota on an API key. Only on a `failed` turn, with
   * {@link onAKey} when that account is the saved key's. An optional flag rather than a new value
   * in a closed list, so an older build reading the row ignores it and sees a failed turn.
   */
  billingRefused: z.literal(true).optional(),
  /**
   * The commands this turn's stop ended, each by the id of the tool call that started it.
   * Recorded in the ending so the giver's notice and the stopped agent's next turn can read them.
   */
  endedCommands: z.array(z.string().max(MAX_BACKGROUND_ID)).max(MAX_BACKGROUND_WORK).optional(),
  /**
   * Set on the ending of a turn the provider started by itself ({@link providerTurnSchema}),
   * so a reader knows no message began it.
   */
  startedBy: z.literal('the-provider').optional(),
})

/**
 * The provider began a turn by itself (for example Claude Code waking its agent when a background
 * task ends). Written by `SessionMachine` when the main agent's model produces content with no
 * turn open; it opens a turn like a `user_turn`, and the turn's `startedBy` row closes it.
 */
export const providerTurnSchema = z.object({
  type: z.literal('provider_turn'),
  /**
   * The only scheduled one-shot due as this turn began, with the minute it was due (epoch ms).
   * Written by the host, never an adapter, because Claude's fire frame names no job. Absent when
   * none or several were due. It is a reading of the clock, not proof that job began the turn.
   */
  oneShotCameDue: z
    .object({
      id: z.string().max(MAX_SCHEDULE_TEXT),
      schedule: z.string().max(MAX_SCHEDULE_TEXT).optional(),
      prompt: z.string().max(MAX_SCHEDULE_PROMPT).optional(),
      dueAt: z.number().finite().nonnegative(),
    })
    .optional(),
})

/**
 * The orthogonal session-status machine (reused from `@brobot2/shared`):
 * `idle | working | waiting_permission | ended | errored`.
 */
export const statusEventSchema = z.object({
  type: z.literal('status'),
  state: sessionStatusSchema,
  /**
   * The session ended because its provider refused the login it was launched with: on the
   * terminal `errored` status only. Said here as well as on the turn, so it survives whichever
   * turn (or none) the refusal cut.
   */
  loginRefused: z.literal(true).optional(),
  /** Beside {@link loginRefused} only: what was refused was an API key, see {@link errorCauseSchema}. */
  onAKey: z.literal(true).optional(),
})

/**
 * Why an error is being reported, when the provider said it in a word rather than a sentence.
 *
 * `auth`: the credential was rejected and the app cannot reach a better one; someone must sign in
 * again. `auth_stale`: the credential this session was launched with is no longer accepted (another
 * client rotated the machine login), and a fresh launch reads the current one.
 *
 * `onAKey` says the refused credential was a saved API key, not the Mac's login (or, for Codex,
 * the ChatGPT sign-in); "sign in again" is no remedy for a key.
 *
 * This is an addition to `message`, never a replacement: the provider's own sentence stays in the
 * log and ledger verbatim, and surfaces read this value instead of matching English.
 */
const errorCauseSchema = z.enum(['auth', 'auth_stale'])

/** Opaque display words and the existing transcript fold outcome, independent of session status. */
export const errorPresentationSchema = z.object({
  message: z.string(),
  /** Preserve the notice's existing treatment of provider-supplied words. */
  providersWords: z.literal(true).optional(),
  level: z.enum(['warn', 'error']).optional(),
  terminal: z.boolean().optional(),
  repeat: z.enum(['each', 'same-message-once']).optional(),
})
export type ErrorPresentation = z.infer<typeof errorPresentationSchema>

export const providerLimitFactSchema = z.object({
  provider: providerSchema,
  window: z.string(),
  standing: z.enum(['about-to-stop', 'stopped']),
  resetsAt: z.number().nullable(),
  usedPercent: z.number().nonnegative().nullable(),
})

/** A recoverable or fatal error. Cancellation is not fatal. */
export const errorEventSchema = z.object({
  type: z.literal('error'),
  message: z.string(),
  fatal: z.boolean(),
  /** Provider-supplied display words; the diagnostic remains in message. */
  presentation: errorPresentationSchema.optional(),
  providerLimit: providerLimitFactSchema.optional(),
  /** Absent is the norm: most errors are just errors. See {@link errorCauseSchema}. */
  cause: errorCauseSchema.optional(),
  signIn: z
    .object({
      state: z.enum(['retrying', 'refused', 'stale']),
      message: z.string().optional(),
      captions: z
        .object({
          stopped: z.string(),
          ended: z.string(),
          recovered: z.string(),
          expired: z.string().optional(),
        })
        .optional(),
    })
    .optional(),
  /** Absent unless the adapter recognised the refusal. See {@link providerRefusalSchema}. */
  refusal: providerRefusalSchema.optional(),
  /**
   * Beside a credential cause or {@link billingRefused} only: what was refused was an API key,
   * not a login, see {@link errorCauseSchema}.
   */
  onAKey: z.literal(true).optional(),
  /**
   * Beside `cause: 'auth'` only, and never with {@link onAKey}: this app replaces the conversation's
   * refused copy of its sign-in with a fresher copy of the same account, where one exists, and
   * reopens on it. Said when the error is written, whether or not a fresher copy is then found.
   */
  replacesRefusedSignIn: z.literal(true).optional(),
  /**
   * The provider would not bill the account this conversation runs on (Claude's `billing_error`,
   * Codex's out-of-quota on an API key). Not fatal: the conversation stays open and its next
   * message tries again. A flag rather than an {@link errorCauseSchema} value, so an older build
   * ignores it and shows the provider's own sentence.
   */
  billingRefused: z.literal(true).optional(),
  /**
   * The runtime's own notice that the provider has been silent. It is not provider progress: it
   * neither restarts the silence it reports nor changes what the last provider event was.
   */
  stall: z.literal(true).optional(),
  /** Beside {@link stall} only: the silence followed the model's reasoning. */
  thinking: z.literal(true).optional(),
  /**
   * Beside `fatal` only: the adapter ended the session itself because a check it makes failed, so
   * the provider's program did not stop on its own.
   */
  endedByItsAdapter: z.literal(true).optional(),
})

/**
 * The provider said its own metered window is not blocking work (Claude's `rate_limit_event` with
 * a non-rejected status): the record that can end a wall. A wall's `stopped` is only ever the
 * provider's word, so its retraction must be too, not an inference from a completed turn.
 *
 * It must stay quiet on every surface: the transcript folds it into no item. An empty `window`
 * means the provider named none and is read as the provider as a whole. Claude only.
 */
export const providerLimitClearSchema = z.object({
  type: z.literal('provider_limit_clear'),
  /**
   * Which metered window is clear, as a fold key and never a word a person reads. It must use the
   * same spelling as the wall it is matched against. `''` when the provider named none.
   */
  window: z.string().max(120),
  /** The provider's own signal name — `rate_limit_event`. Cited by the row, never asserted. */
  source: z.string().max(120),
})

/** The most windows one usage reading carries: well past any provider's, short of a flood. */
export const MAX_USAGE_WINDOWS = 16

/**
 * How full the provider's metered windows are, as the provider just said, for a person's
 * Providers screen. Never recorded as a transcript row: the host keeps the newest per window and
 * drops the event before the ledger, since it arrives once or twice a turn.
 * `window` is the provider's own word; `usedPercent` is 0–100; `resetsAt` is epoch ms; a field the
 * provider did not say is `null`.
 */
export const providerUsageSchema = z.object({
  type: z.literal('provider_usage'),
  readings: z
    .array(
      z.object({
        window: z.string().max(120),
        usedPercent: z.number().nonnegative().nullable(),
        resetsAt: z.number().nonnegative().nullable(),
      }),
    )
    .max(MAX_USAGE_WINDOWS),
})

/**
 * What kind of unmapped provider message this is, in provider-neutral terms. Lets the UI render
 * recognized chatter quietly and keep the truly novel loud; `unrecognized` is the loud default.
 */
const unknownCategorySchema = z.enum([
  'reasoning',
  'plan',
  'lifecycle',
  'activity',
  'echo',
  'unrecognized',
])
export type UnknownCategory = z.infer<typeof unknownCategorySchema>

/**
 * Anything the adapter could not map to a known variant. Always carries `raw`, so the UI can show
 * a raw card instead of crashing; `category` classifies it, and `label` is the provider's own
 * kind string, treated as opaque. Unknown *requests* must still be safe-rejected.
 */
export const unknownEventSchema = z.object({
  type: z.literal('unknown'),
  provider: z.string(),
  category: unknownCategorySchema,
  label: z.string().optional(),
  raw: z.unknown(),
  /**
   * Set when this is one of our own events that failed its schema and was replaced; holds the
   * `type` it claimed (see {@link degradeEvent}), so an erased event is told apart from chatter.
   * Opaque like `label`, not an enum: an event of a type this build has never heard of is
   * exactly the case worth recording. Absent on honest provider chatter.
   */
  degradedFrom: z.string().optional(),
  /**
   * Set by an adapter on a fragment of something a later event states whole: the host takes its
   * arrival as a sign the provider is working, and neither keeps it nor sends it on.
   */
  passing: z.literal(true).optional(),
})
