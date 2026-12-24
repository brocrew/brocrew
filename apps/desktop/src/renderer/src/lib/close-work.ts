import type { PersonCloseRail, WorkClosedByAPerson } from '../../../shared/piece-called'
import { askOr } from './read-or-null'
import { readableError } from './session-record'

interface CloseSaid {
  ok: boolean
  said: string
}

const REASONS: Record<PersonCloseRail, string> = {
  'not-a-stopped-piece': 'No longer stopped. Open the conversation to see where it is.',
  'that-conversation-has-not-started': 'The conversation is still starting. Try again in a moment.',
  'that-work-is-being-sent': 'The brief is still sending. Try again in a moment.',
}

export function closeWorkSays(result: WorkClosedByAPerson): CloseSaid {
  return result.ok
    ? {
        ok: true,
        said: `${result.label} is closed.${result.briefNeverDelivered ? ' Its brief never reached the holder.' : ''}`,
      }
    : { ok: false, said: REASONS[result.rail] }
}

/** Asks to close a piece and says the answer, or why the ask failed. */
export function closeWorkThrough(ask: () => Promise<WorkClosedByAPerson>): Promise<CloseSaid> {
  return askOr<CloseSaid>(
    async () => closeWorkSays(await ask()),
    (cause) => ({ ok: false, said: readableError(cause) }),
  )
}
