import type { Options } from '@anthropic-ai/claude-agent-sdk'
import type { ProviderRuntimeContext } from '../runtime'
import { withDeadline } from '../internal/bounded'
import { isOnlyANotice } from './normalize-parts/task-events'

type PromptHooks = NonNullable<NonNullable<Options['hooks']>['UserPromptSubmit']>

/** Why Claude's own prompt did not run, in the line it prints for a blocked one. */
export const KEPT_BY_THE_APP = 'BroCrew sends this later.'

/** How long the app may take to keep a notice before Claude goes on with it. */
const ANSWER_WITHIN_MS = 10_000

/**
 * Every prompt passes this hook, a person's too, and Claude drops one whose hook runs out of time:
 * after 30 seconds unless told otherwise. A day, so that no standstill of the app loses a message.
 */
const NEVER_DROPPED_S = 86_400

/**
 * Claude writes itself a notice when background work ends, and starts a turn for it. Asked first,
 * the app may keep the notice. Any other prompt goes on unasked, and so does one it does not answer.
 */
export function ownNoticeHooks(
  keeps: NonNullable<ProviderRuntimeContext['keepsNotice']>,
  answerWithinMs = ANSWER_WITHIN_MS,
): PromptHooks {
  return [
    {
      timeout: NEVER_DROPPED_S,
      hooks: [
        async (input) => {
          if (input.hook_event_name !== 'UserPromptSubmit' || !isOnlyANotice(input.prompt))
            return { continue: true }
          const kept = await withDeadline(
            Promise.resolve().then(() => keeps(input.prompt)),
            answerWithinMs,
            'keeping a notice',
          ).catch(() => false)
          return kept ? { decision: 'block', reason: KEPT_BY_THE_APP } : { continue: true }
        },
      ],
    },
  ]
}
