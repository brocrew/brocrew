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
  ref: sessionRefSchema,
  /** Provider signal names, such as Claude's `conversation_reset + system/init`, cited by the row. */
  source: z.string().max(120),
})

/**
 * A turn's terminal state, distinct from the session ending. Endings the app writes carry
 * `wordOf`.
 */
export const turnEventSchema = z.object({
  type: z.literal('turn'),
  state: z.enum(['completed', 'failed', 'interrupted']),
  /** The adapter observed an explicit provider block; state retains the provider's terminal word. */
  blocked: providerBlockSchema.optional(),
  /** Codex `turnId` when available; correlation only. */
  turnId: z.string().optional(),
  providerFailure: z.object({ message: z.string(), code: z.string().optional() }).optional(),
  /**
   * Set when this app wrote the ending; a provider word arriving after a forced end is absorbed.
   * Keep it declared, as undeclared keys are stripped at the wire.
   */
  wordOf: z.literal('this-app').optional(),
  /** Set from the provider's own usage-limit signals on a failed turn. */
  limit: z
    .object({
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
   * The provider refused the login the conversation launched with (Claude `auth_stale`, Codex
   * `unauthorized`).
   */
  loginRefused: z.literal(true).optional(),
  /** The refused credential was an API key. */
  onAKey: z.literal(true).optional(),
  /**
   * The provider would not bill the account (Claude `billing_error`, Codex out-of-quota on a key).
   * A flag rather than a new state, so older builds still see a failed turn.
   */
  billingRefused: z.literal(true).optional(),
  /** What a failed turn was refused over, where a person has a next step the provider doesn't name. */
  refusedOver: z.enum(['model', 'length', 'version']).optional(),
  /** With `version`: the program that is too old for the model, by the name a person knows. */
  outdated: z.string().optional(),
  /** With `version`: the conversation runs on a server, where its programs are. */
  onAServer: z.literal(true).optional(),
  /** That next step, in the app's words; set for display and never recorded. */
  nextStep: z.string().optional(),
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
 * The provider began a turn by itself (e.g. Claude waking on a background task end).
 * SessionMachine writes it when main-agent content arrives with no turn open; its ending carries
 * `startedBy`.
 */
export const providerTurnSchema = z.object({
  type: z.literal('provider_turn'),
  /**
   * The single scheduled one-shot due as the turn began (`dueAt` epoch ms). A clock reading, not
   * proof that job began the turn.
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

export const statusEventSchema = z.object({
  type: z.literal('status'),
  state: sessionStatusSchema,
  /** Said on the terminal status as well as the turn, so it survives even when no turn was cut. */
  loginRefused: z.literal(true).optional(),
  /** The refused credential was an API key. */
  onAKey: z.literal(true).optional(),
})

/**
 * `auth`: rejected and no better credential is reachable, so sign in again. `auth_stale`: the
 * launch credential was rotated; a fresh launch reads the current one. Added to `message` so
 * surfaces need not match English.
 */
const errorCauseSchema = z.enum(['auth', 'auth_stale'])

export const errorPresentationSchema = z.object({
  message: z.string(),
  /** Shown instead of `message` until the app that wrote it is closed. */
  whileOpen: z.string().optional(),
  providersWords: z.literal(true).optional(),
  /** What a program said, folded away under the line. */
  details: z.string().optional(),
  level: z.enum(['warn', 'error']).optional(),
  terminal: z.boolean().optional(),
  /** `in-place` counts up in the line before it, when that is the same kind of line. */
  repeat: z.enum(['each', 'same-message-once', 'in-place']).optional(),
})
export type ErrorPresentation = z.infer<typeof errorPresentationSchema>

export const providerLimitFactSchema = z.object({
  provider: providerSchema,
  window: z.string(),
  standing: z.enum(['about-to-stop', 'stopped']),
  resetsAt: z.number().nullable(),
  usedPercent: z.number().nonnegative().nullable(),
})

export const errorEventSchema = z.object({
  type: z.literal('error'),
  message: z.string(),
  fatal: z.boolean(),
  /** Provider-supplied display words; the diagnostic remains in message. */
  presentation: errorPresentationSchema.optional(),
  providerLimit: providerLimitFactSchema.optional(),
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
  refusal: providerRefusalSchema.optional(),
  /** The refused credential was an API key, not a login. */
  onAKey: z.literal(true).optional(),
  /**
   * With `cause: 'auth'`: the app will reopen on a fresher copy of the same account's sign-in if
   * one exists. Set when written, whether or not one is found.
   */
  replacesRefusedSignIn: z.literal(true).optional(),
  /**
   * Not fatal: the next message tries again. A flag rather than a cause, so older builds show the
   * provider's sentence.
   */
  billingRefused: z.literal(true).optional(),
  /** With `billingRefused`: a limit someone set on the spending, not an account without credit. */
  overSpendingLimit: z.literal(true).optional(),
  /**
   * With `billingRefused` or a refused sign-in: the agent runs on a server, which no key or sign-in
   * of this computer reaches.
   */
  onAServer: z.literal(true).optional(),
  /**
   * The runtime's own notice that the provider has been silent. It is not provider progress: it
   * neither restarts the silence it reports nor changes what the last provider event was.
   */
  stall: z.literal(true).optional(),
  /** The silence followed the model's reasoning. */
  thinking: z.literal(true).optional(),
  /** The adapter ended the session after a check failed; the provider did not stop on its own. */
  endedByItsAdapter: z.literal(true).optional(),
  /** Its program ended before the conversation began in it, with what it printed. */
  didNotStart: z.object({ printed: z.string().optional() }).optional(),
  /**
   * Its program ended by itself after that; `message` is how, in its own words. On an error that is
   * not fatal, what the app said then no longer holds: it does not start it again.
   */
  programStopped: z
    .object({
      /** The app starts it again by itself, for the turn this cut. */
      startsAgain: z.literal(true).optional(),
      /** Its server no longer knows the turn: whether it had finished by then is not known. */
      lostThere: z.literal(true).optional(),
    })
    .optional(),
  /** The provider did not answer the request and is tried again: one line that counts up. */
  unanswered: z
    .object({
      /** Which try is next, and of how many, where the provider says so. */
      attempt: z.number().optional(),
      of: z.number().optional(),
      /** It said that it is overloaded, rather than nothing. */
      overloaded: z.literal(true).optional(),
      /** It answered with an error of its own, which the request did not cause. */
      failed: z.literal(true).optional(),
      /** Another model may answer: it is this one that is overloaded. */
      anotherModelHelps: z.literal(true).optional(),
      /** The service that was asked, where it is not the provider itself. */
      from: z.string().optional(),
      /** That was the last try. */
      gaveUp: z.literal(true).optional(),
    })
    .optional(),
  /** Set when this app wrote the line about the conversation: no fault in the turn it came during. */
  wordOf: z.literal('this-app').optional(),
})

/**
 * The provider said a metered window is not blocking (Claude's non-rejected rate_limit_event).
 * A wall's retraction must come from the provider too, not from a completed turn. The
 * transcript shows nothing for it.
 */
export const providerLimitClearSchema = z.object({
  type: z.literal('provider_limit_clear'),
  /**
   * Which metered window is clear, as a fold key and never a word a person reads. It must use the
   * same spelling as the wall it is matched against. `''` when the provider named none.
   */
  window: z.string().max(120),
  /** The provider's signal name, e.g. `rate_limit_event`. */
  source: z.string().max(120),
})

/** The most windows one usage reading carries: well past any provider's, short of a flood. */
export const MAX_USAGE_WINDOWS = 16

/**
 * Kept for the Providers screen and dropped before the ledger, never a transcript row. `null`
 * means the provider did not say.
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
 * Anything the adapter could not map, or an erased event of ours. `label` is opaque. Unknown
 * requests must still be safe-rejected.
 */
export const unknownEventSchema = z.object({
  type: z.literal('unknown'),
  provider: z.string(),
  category: unknownCategorySchema,
  label: z.string().optional(),
  raw: z.unknown(),
  /**
   * The `type` an erased event of ours claimed, when it looked like a type name; opaque so
   * unfamiliar types are still recorded.
   */
  degradedFrom: z.string().optional(),
  /**
   * Set by an adapter on a fragment of something a later event states whole: the host takes its
   * arrival as a sign the provider is working, and neither keeps it nor sends it on.
   */
  passing: z.literal(true).optional(),
})
