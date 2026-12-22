import { ReceivedAnswers, type Answer, type ListingPosting } from '../../../shared/answer-repeats'
import type { ClientSessionApi } from '../../../shared/client-session-api'
import type { ListingAnswer } from '../../../shared/listing-published'

type PostingRuntime = ClientSessionApi & {
  readonly listConversationsPosted?: (restart?: true) => Promise<ListingPosting>
}

/**
 * 1516 · The window's end of the listing main posts as changed rows: one per window, as main keeps
 * one posting end per window. Each answer is put back as it arrives, in the order main posted it, so
 * the window reads the same whole listing it would have been sent. Everything else is the runtime's.
 */
export function takingTheListingAsPosted(
  runtime: () => PostingRuntime | undefined,
): () => ClientSessionApi {
  const received = new ReceivedAnswers()
  let wrapped: { readonly from: PostingRuntime; readonly api: ClientSessionApi } | undefined

  const take = (posting: ListingPosting): ListingAnswer | undefined => {
    const whole = received.restore(posting.answer, posting.seq, posting.repeats)
    // A refusal is not numbered: both ends keep the listing before it.
    if (whole === undefined || typeof posting.seq !== 'number') return whole as ListingAnswer
    received.received(whole as Answer, posting.seq)
    // The kind is the posting's alone: the window reads the listing as main read it.
    const listing: Record<string, unknown> = { ...(whole as Answer) }
    delete listing.kind
    return listing as unknown as ListingAnswer
  }

  const listConversations = async (from: PostingRuntime): Promise<ListingAnswer> => {
    const ask = from.listConversationsPosted!
    const listing = take(await ask())
    if (listing !== undefined) return listing
    // Its rows were not the ones held here (this page reloaded, say): main starts again whole, which
    // always puts back.
    return take(await ask(true))!
  }

  return () => {
    const from = runtime()
    if (from?.listConversationsPosted === undefined) return from as ClientSessionApi
    if (wrapped?.from !== from)
      wrapped = {
        from,
        api: Object.freeze({ ...from, listConversations: () => listConversations(from) }),
      }
    return wrapped.api
  }
}
