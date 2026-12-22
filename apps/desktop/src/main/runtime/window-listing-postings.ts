import { z } from 'zod'
import {
  LISTING_POSTED_KIND,
  WINDOW_LISTING,
  type ListingPosting,
} from '../../shared/answer-repeats'
import type { ListingAnswer } from '../../shared/listing-published'
import { PostedAnswers } from '../window-answer-postings'

const postedAsk = z.object({
  kind: z.literal(LISTING_POSTED_KIND),
  restart: z.literal(true).optional(),
})

/** A window's ask for the listing as changed rows, or `undefined` for any other command. */
export function aListingPostedAsk(raw: unknown): { readonly restart: boolean } | undefined {
  const parsed = postedAsk.safeParse(raw)
  return parsed.success ? { restart: parsed.data.restart === true } : undefined
}

/** Whether a command of this kind reads the listing, whole or as changed rows. */
export const aListingAsk = (kind: string): boolean =>
  kind === 'listConversations' || kind === LISTING_POSTED_KIND

/** The listing a command of `kind` answered, whole or posted; `undefined` for any other kind. */
export function theListingAnswered(kind: string, answer: unknown): ListingAnswer | undefined {
  if (kind === 'listConversations') return answer as ListingAnswer
  return kind === LISTING_POSTED_KIND
    ? ((answer as ListingPosting).answer as ListingAnswer)
    : undefined
}

/** The window a listing goes to; only its id and its end are read. */
interface Receiver {
  readonly id: number
  once?(event: 'destroyed', listener: () => void): unknown
}

/**
 * 1516 · Main sent each window the whole listing, about 10 MB on a large workspace, whenever it asked,
 * which is every few seconds while agents work, though few rows change between two asks. So, as the
 * window reader worker does for main, main posts each window only the rows it did not post that
 * window last time, and the window puts its own rows back. One posting end per window: its answers
 * reach it in the order they are posted, on its one channel.
 */
export class WindowListingPostings {
  private readonly byWindow = new Map<number, PostedAnswers>()

  post(window: Receiver, answer: ListingAnswer, restart: boolean): ListingPosting {
    // A refusal has no rows and is not numbered, so both ends keep the listing before it.
    if ('refused' in answer) return { answer }
    let posting = restart ? undefined : this.byWindow.get(window.id)
    if (posting === undefined) {
      if (!this.byWindow.has(window.id))
        window.once?.('destroyed', () => this.byWindow.delete(window.id))
      posting = new PostedAnswers()
      this.byWindow.set(window.id, posting)
    }
    const whole = { ...answer, kind: WINDOW_LISTING }
    const { answer: shrunk, seq, repeats } = posting.shrink(whole)
    posting.posted(whole, seq)
    if (repeats === undefined) return { answer: shrunk, seq }
    // Plain numbers: the window takes this through contextBridge, which passes those as they are.
    const plain = repeats.map((one) => ({ ...one, runs: Array.from(one.runs) }))
    return { answer: shrunk, seq, repeats: plain }
  }
}
