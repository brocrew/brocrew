import type {
  ChainHop,
  ChainReading,
  EscalationChain,
  EscalationLink,
  RoutedRequest,
} from '../../shared/question-contracts'

/**
 * ⛔ **The bound the walk refuses at**, and the answer to *"is a cycle impossible or refused?"* —
 * **refused**, and here.
 *
 * ⚠️ **A cycle is also unreachable today, and saying so is not the same as guarding.** A
 * conversation's parent is written exactly once, inside `createTx`, in the same transaction as the
 * row's INSERT; the child's id is minted before its slot is reserved so a give cannot name an
 * existing conversation as the child; no re-parent path exists; and `ancestorsOf`'s own CTE bounds
 * at 64 while `maxDepth` defaults to 6. ⛔ **All four of those are properties of code that could
 * change, and a walk that relied on them would hang rather than refuse when one did** — which is the
 * judgement `ancestorsOf`' bound already records.
 *
 * ⚑ **8 rather than 64**, because this walks a chain of conversations that are waiting on each other
 * and `maxDepth` defaults to 6: a chain of eight is already past the default, and a bound that is
 * reachable only by a defect should be small enough that the defect is obvious.
 */
export const CHAIN_HOP_LIMIT = 8

/**
 * 🔴 **Walk up from the conversation that asked, and say who owes what** (398).
 *
 * ⛔ **A fold, not a stored string.** `394` routed the questions and `396` gave a parent a reader for
 * them; the chain is those rows read transitively, and nothing here is written down anywhere.
 *
 * ⚠️ **The lookup is handed in rather than reached for**, which is what keeps this module free of a
 * database exactly as {@link deriveRoutedRequests} is. `openQuestionOf` answers *"is this
 * conversation itself waiting on an answer from ITS parent?"* — one open, parent-routed request, or
 * null.
 *
 * ⛔ **`seen` is the cycle refusal and {@link CHAIN_HOP_LIMIT} is the backstop**, and they are not
 * redundant: `seen` catches a loop, the limit catches a chain that is merely absurd. Either one
 * leaves `endsWithAPerson` false, because what the walk found was not an ending.
 *
 * ## 🔴 474 · `seen` held CONVERSATIONS and REQUEST IDS in one set, and that was a defect
 *
 * ⛔ **A provider's request id is session-local and this walk crosses conversations.** Codex's is a
 * JSON-RPC `RequestId` rendered by `requestKey` as `number:1` for the first server request of every
 * connection, so two conversations blocked on their first question both carry `number:1`; Claude's
 * is an SDK `toolUseID`, *"unique per tool call and scoped to the turn that raised them"*. ⚠️ **So
 * `seen.has(next.requestId)` compared two ids minted in two different namespaces**, and a parent
 * whose open question happened to share a descendant's id was refused as a CYCLE — the walk stopped,
 * `endsWithAPerson` went false, and the queue drew *"the chain above this could not be followed"*
 * over a chain that was perfectly followable. 🔴 `463` F2, on the reader nobody had looked at.
 *
 * ⛔ **The half is REMOVED rather than re-keyed**, and that is the honest version. Keyed by
 * `(conversation, request)` it could never fire: `openQuestionOf(cursor.parent)` answers with a
 * request whose `askedBy` IS `cursor.parent`, so a repeated pair implies a repeated conversation and
 * the line above has already returned. ⚑ A conjunct no input can make fail is not carrying a rule
 * (`a-line-no-mutation-can-kill-is-not-carrying-its-rule`); the conversation set is the rule, and it
 * is the one that was always doing the work.
 */
export function escalationChain(
  from: RoutedRequest,
  openQuestionOf: (sessionId: string) => RoutedRequest | null,
): EscalationChain {
  // 🔴 **611 · a question addressed to a PERSON has no hop above it** (HO-088 §2.3).
  //
  // ⛔ **The walk asks *who owes this answer*, and for an addressed question the answer is the
  // person from the first link on.** ⚠️ Walking to `parent` anyway would draw *"Ali waiting on
  // Ada, Ada waiting on you"* about a question Ada was never asked and is not waiting on — a chain
  // that names a conversation as an answerer this app did not ask, which is exactly the sentence
  // {@link decisionReading} exists rather than to print.
  //
  // ⚑ **And it is that reader's argument, not a new one**: *"a request refused entry to the
  // channel was ALWAYS a person's and no parent ever had a chance to answer it."* `HO-088` §2
  // adds a second way for that to be true, and the walk has to honour both.
  const links: EscalationLink[] = [
    {
      waiting: from.askedBy,
      requestId: from.requestId,
      on: from.went.to === 'a-person' ? null : from.parent,
    },
  ]
  if (from.went.to === 'a-person') return { links, endsWithAPerson: true }
  const seen = new Set<string>([from.askedBy])
  let cursor = from
  while (links.length < CHAIN_HOP_LIMIT) {
    // ⚑ **611 · a conversation nobody spawned ends the walk at the person** — see
    // {@link RoutedRequest.parent}. ⛔ It is the ordinary ending and not a refusal: there is no
    // hop above a top-level conversation, so nothing above it is unknown.
    const next = cursor.parent === null ? null : openQuestionOf(cursor.parent)
    // ⚑ **The ordinary ending**: the conversation that owes the answer is not itself blocked, so it
    // is the one a person has to move.
    if (next === null) return { links, endsWithAPerson: true }
    // ⛔ **A CONVERSATION seen twice is a cycle**, and it is refused rather than walked — see the
    // docblock for why the request id is no longer asked the same question.
    if (seen.has(next.askedBy)) return { links, endsWithAPerson: false }
    seen.add(next.askedBy)
    links.push({ waiting: next.askedBy, requestId: next.requestId, on: next.parent })
    cursor = next
  }
  return { links, endsWithAPerson: false }
}

/**
 * 🔴 **Read the chain into named hops** (401), with the same `name` the sentence is given.
 *
 * ⚠️ **`endsWithAPerson` alone does not settle it.** An empty `links` is unreachable from
 * {@link escalationChain} and still legal in the type, and the sentence has always refused to print
 * *"you"* for one — so the `undefined` check is the second conjunct here exactly as it was there.
 */
export function chainReading(
  chain: EscalationChain,
  name: (sessionId: string) => string,
): ChainReading {
  // ⚑ **611 · a link that owes nobody is already the person's hop** — see {@link EscalationLink.on}.
  const hops: ChainHop[] = chain.links.map((link) => ({
    waiting: name(link.waiting),
    on: link.on === null ? null : name(link.on),
  }))
  const last = chain.links[chain.links.length - 1]
  if (chain.endsWithAPerson && last !== undefined) {
    // ⛔ **611 · nothing is appended when the last link already ends at the person.** ⚠️ The push
    // exists to turn *"X waiting on Y"* into a chain that says what Y owes; a link whose `on` is
    // null has no Y, and appending would have called `name(null)`. ⚑ `unfollowable` stays false:
    // the walk ENDED, which is what that field is about.
    if (last.on !== null) hops.push({ waiting: name(last.on), on: null })
    return { hops, unfollowable: false }
  }
  return { hops, unfollowable: true }
}

/**
 * 🔴 **The chain as a sentence a person reads** (398) — HO-007 criterion 11's evidence line.
 *
 * ⛔ **The names are handed in.** A conversation has no title column; to a person it is its agent's
 * name (R41, since `734` — the basename of its working directory before) and to an agent it is its
 * agent's name and the piece it owns (D-016 · commit 7 · R3 — `sess_<uuid>` before), and which of
 * those a surface wants is the surface's business. ⚑ This owns the SHAPE of the sentence so two
 * surfaces cannot render one chain two ways.
 *
 * ⚠️ **`waiting on you` is appended only when the walk ENDED.** A chain that was refused says so
 * instead — printing *"you"* after a cycle would name a person as the answerer on the strength of a
 * walk that never reached them.
 *
 * ⚑ **A join of {@link chainReading} since `401`, and not a second walk.** The bytes it produces are
 * unchanged; what changed is that the surface drawing hops and the surface printing the line are
 * reading one derivation, which is the property `398`'s own note claimed for `links` and could not
 * deliver because links carry no names.
 */
export function chainSentence(chain: EscalationChain, name: (sessionId: string) => string): string {
  return readingSentence(chainReading(chain, name))
}

/**
 * 🔴 **A reading, joined into the line a person reads** (403) — lifted out of {@link chainSentence}
 * unchanged, because a second population now renders one.
 *
 * ⛔ **The JOIN is what both populations share, and the WALK is what they do not.** An escalated
 * question is a walk up the parents; a request only a person can settle never travelled and has
 * exactly one hop. ⚑ Giving the second its own sentence function would be two spellings of
 * *"X waiting on Y"*, free to disagree the day either is reworded — which is the drift
 * {@link chainReading} was extracted at `401` to make impossible one layer up.
 *
 * ⚠️ **`waiting on you` is still the null hop and never a name.** See {@link ChainHop.on}: an agent
 * — or a working folder — called `you` must not be able to impersonate the person.
 */
export function readingSentence(reading: ChainReading): string {
  const clauses = reading.hops.map((hop) => `${hop.waiting} waiting on ${hop.on ?? 'you'}`)
  if (reading.unfollowable) clauses.push('and the chain above that could not be followed')
  return clauses.join(', ')
}

/**
 * 🔴 **The chain for something that never travelled: one hop, and it ends at you** (403, from
 * `402` F1).
 *
 * ⛔ **A permission has no middle, whatever the depth.** A question may travel — worker to PM to a
 * person — because knowledge escalates; authority does not, so a request refused entry to the
 * channel was ALWAYS a person's and no parent ever had a chance to answer it. ⚠️ **So the walk is
 * not shortened here; there is no walk.** Rendering a PM link for one would name a conversation as
 * an answerer that this app has refused, by rail, to ask.
 *
 * ⚑ **`unfollowable` is false and that is a fact rather than a default.** The walk is not *stopped*
 * — a cycle or {@link CHAIN_HOP_LIMIT} — it is complete in one step, so a surface may print
 * *"you"* after it. See {@link ChainReading.unfollowable} for the state this is not.
 *
 * ⚠️ **A chain of one is still a chain** (`401` §2), which is why this returns a reading rather
 * than a bare name: the surface that draws hops and the surface that prints the line read one
 * derivation for both populations.
 */
export function decisionReading(
  /** 🔴 **The conversation that is waiting**, by id (403's shape, one argument narrower). */
  askedBy: string,
  name: (sessionId: string) => string,
): ChainReading {
  return { hops: [{ waiting: name(askedBy), on: null }], unfollowable: false }
}
