/** One of {@link LEDGER_WALK_KINDS}. */
export type LedgerWalkKind = (typeof LEDGER_WALK_KINDS)[number]

/**
 * 🔴 **One walk over ledgers: what it covered, how many it read, how many it could not, and what it
 * found** (453).
 *
 * ⛔ **The three counts are computed from the QUERY and never from {@link LedgerWalk.rows}.**
 * {@link ledgers} is the candidate set's own size — the number of conversations the walk opened —
 * so `ledgers: 47, rows: 0` is *forty-seven ledgers say nothing is waiting* and `ledgers: 0` with
 * `LedgerWalkKind` `every-conversation-that-routed` is *nothing in this app has ever routed a
 * request*. ⚠️ Those are different facts and `rows.length` is `0` for both of them, and for
 * `no-ledger` as well.
 *
 * ⚑ **Shared by the store and the host rather than translated between them**, for
 * `MessageRefusalDetail.reach`'s reason exactly (`448`): the party that WALKED is the only one that
 * can say what it walked, and a second derivation one layer up could answer a number the walk never
 * used.
 */
export interface LedgerWalk<Row> {
  /** What the walk found, in the reader's own order. */
  readonly rows: readonly Row[]
  /** Which candidate set it started from — see {@link LEDGER_WALK_KINDS}. */
  readonly walk: LedgerWalkKind
  /**
   * ⛔ **How many ledgers the walk OPENED**, from the candidate query and never from the rows.
   * ⚑ Zero is a fact about the workspace on either non-`no-ledger` word, and about this app on it.
   */
  readonly ledgers: number
  /**
   * 🔴 **How many ledger ROWS the walk could not read, and therefore folded nothing from** — the
   * partial load, counted.
   *
   * ## ⛔ It was already happening and nothing above could see it
   *
   * ⚠️ **`toPersistedEvents` has skipped an unparseable row since `150`** — *"a transcript with a
   * hole is honest, a transcript with a fabricated entry is not"* — and that skip is silent to
   * every reader above it. ⛔ `150` ruled the user-facing mark BACKLOGGED on the transcript, for a
   * stated reason: it *"would need a field, a surface, and wording honest about a count we can
   * state and a cause we cannot"*. ⚑ **A queue is where that bill comes due**: a digest may be
   * scoped and a list of obligations may not, so a row this app dropped is a row a person is not
   * being told they owe.
   *
   * ⛔ **`DigestGap`'s rule — *a COUNT of the rows it is unable to speak for*** — with the cause
   * still unstated, because the cause genuinely is not known. ⚠️ **Not a count of ROWS FOUND**: an
   * unread ledger row usually folds into no queue row at all, so this number and
   * {@link LedgerWalk.rows} do not add up to anything and must not be drawn as if they did.
   */
  readonly rowsUnread: number
  /**
   * 🔴 **D-017 · R8 — how many conversations' records the walk skipped WHOLE**, because a fold over
   * one threw — present only when there were some. ⛔ Its own count, never added to
   * {@link rowsUnread}: a whole record is not one row.
   */
  readonly ledgersSkipped?: number
}

/**
 * 🔴 **What NARROWED one walk over ledgers — the fact `434-relay-1` does not carry** (453,
 * HO-024 criterion 17's *everything*). ⚑ 467 and 466 both extended this register while the other
 * was in flight; this is the one account of it, and neither side's is left standing beside it.
 *
 * ## ⛔ It was `QUEUE_WALKS`, and 467 had already written down why that name was wrong
 *
 * ⚠️ **466 is why the name could not stay.** A digest word inside a constant called `QUEUE_WALKS`, keyed
 * into a table called `WALK_COVERS`, is exactly the shape
 * `the-artefact-you-resolve-through-can-carry-the-defect` names — the artefact every reader
 * resolves through, spelling the one thing it is not. ⛔ **Nothing about the members moved with
 * the name.**
 *
 * ## 🔴 The eleven words, and what each one narrowed
 *
 * | the word | ledgers it opened | what else narrowed what it read |
 * |---|---|---|
 * | `every-conversation-that-routed` | every conversation in this app that ever routed a request | the live projection |
 * | `one-window-over-every-agents-conversation` | every conversation one of this app's agents holds | the live projection, **and a clock** |
 * | `every-conversation-this-app-placed` | the conversations of one forest reading: a window or a tree, with the ancestors that connect them | the live projection |
 * | `every-conversation-this-one-gave-work-to` | every conversation one conversation ever gave work to | the live projection |
 * | `every-conversation-this-one-spawned` | every conversation this app recorded as started by one conversation | nothing — **no ledger row is read at all** |
 * | `every-piece-of-work-this-one-was-given` | one conversation's own ledger | the live projection |
 * | `every-conversation-that-was-given-work` | every conversation in this app another conversation ever gave work to | the live projection |
 * | `every-conversation-that-holds-work` | every conversation that holds work, including roots | the live projection, open pieces only |
 * | `every-provider-wall-recently-recorded` | every conversation in this app, for their error rows only | a clock, and the three phrases a provider walls in — **not** the live projection |
 * | `no-such-conversation` | none — this app holds no conversation by that id | — |
 * | `no-ledger` | none — this app has no database | — |
 *
 * ⚑ **508 · `every-conversation-this-one-gave-work-to` is the first candidate set keyed on a
 * CONVERSATION rather than on the whole app**: *"the work I gave out"* starts from the giver.
 *
 * 🔴 **557 · `every-conversation-that-was-given-work` is that word with the GIVER taken out**, and
 * it is the first candidate set over the whole app that opens ledgers whole. ⛔ A person is not
 * inside one family, so a reader on their behalf cannot start from one conversation — the same
 * reason `questionsAPersonMustAnswer` reads every conversation that routed rather than one parent's
 * children.
 *
 * 🔴 **533 · `every-provider-wall-recently-recorded` is the first candidate set that is ROWS
 * rather than conversations, and the first whose narrowing is NOT the live projection.**
 * `providerLimitsSeen` reads the error rows of
 * every ledger at once and deliberately does not scope to the active generation: a wall is a fact
 * about the provider's account, so a rebuilt projection has not un-spent the window. ⚠️ **That is
 * why it earns a word rather than borrowing one** — every sentence above carries the generation
 * clause and this read cannot make that promise.
 *
 * ⚑ **543 · two more candidate sets and one more emptiness, and the ORDINALS above are gone
 * rather than renumbered.** `every-conversation-this-one-spawned` is the first member that opens no
 * ledger at all — lineage is three columns of a `provider_session` row — and
 * `every-piece-of-work-this-one-was-given` is the first whose candidate set is a SINGLE ledger, its
 * own, so its `ledgers` is 1 by construction. ⛔ `no-such-conversation` answers for the LINEAGE half
 * alone.
 *
 * ⚑ **A census reads this table back against the array**, so an ELEVENTH word that nobody wrote a
 * row for fails rather than reading as covered — `a-pointer-clause-is-a-claim`. ⚠️ **Two sentences
 * above used to number their subject** — *the fifth*, *the sixth* — **and `543` replaced the
 * ordinals with the words themselves**, because an ordinal is a number in prose and this register
 * gains members: `a-number-can-survive-the-death-of-its-derivation`, which had already made the
 * count in the heading wrong twice. ⛔ The heading's COUNT stays a count on purpose: `466 M24`
 * mutates it, and the census derives the numeral from the array.
 *
 * ## ⛔ A member is a (candidate set, NARROWING) pair — which is what both sides had to change
 *
 * 🔴 **This used to say *a member per POPULATION*, and it used to say the candidate set was *the
 * only thing that narrows this read*. Neither survives**: the digest and the forest open the SAME
 * conversations — every one an agent of this app holds — and each narrows them differently, the
 * digest by a clock and the forest by a limit.
 *
 * ⚠️ **So two words over one candidate set is legal, and ONLY because each narrowing makes a
 * sentence the other cannot say.** ⛔ Reusing one word for both would ship one read's promise over
 * the other — a false sentence rather than a shortcut, which is the failure this vocabulary exists
 * to stop and the one nothing goes red for.
 *
 * ⛔ **The discipline, restated so the next member can be judged against it: a walk needs a word
 * of its own when no existing word's {@link WALK_COVERS} sentence is TRUE of it.** ⚑ That still
 * makes a new population a new word — no sentence about another population is true of it — and it
 * now makes a new narrowing one too. {@link WALK_COVERS} is exhaustive over the type, which is
 * `NOUN_OF_KIND`'s discipline one layer down and `448`'s argument verbatim: *a member fails
 * to compile until somebody has decided what a list folded through it is.*
 *
 * ⚠️ **The two words over one candidate set are deliberately NOT substrings of one another.** The
 * moment two words describe one population, an assertion written against either can be satisfied
 * by the other — `an-assertion-can-be-satisfied-by-a-neighbouring-element`.
 *
 * ## ⚑ The three ways a walk can answer NOTHING
 *
 * 🔴 **`rows: []` is three different facts, and the word plus {@link LedgerWalk.ledgers} is the
 * whole of what tells them apart:**
 *
 * 1. ⛔ **`no-ledger`** — this app has no database at all. `NULL_SESSION_STORE`.
 * 2. ⛔ **a reading word with `ledgers: 0`** — there was nothing to open.
 * 3. ⛔ **a reading word with `ledgers: 47`** — forty-seven conversations, and they said nothing.
 *
 * ⚠️ **Only the first is a word; the second and third are one word told apart by a count.** ⛔ That
 * is the entire reason {@link LedgerWalk.ledgers} is taken from the candidate query and never from
 * the rows — a count folded out of `rows` answers `0` to both of them.
 *
 * ## ⛔ The defect it closes, and it is the empty case
 *
 * ⚠️ **`434-relay-1` settled the WINDOW and nothing else.** It measured, against a real database,
 * that neither statement in this path carries a time bound, a `LIMIT` or a page — *"the waiting set
 * can be read completely at any age"* — and `the-queue-is-complete-regardless-of-age.test.ts` pins
 * both statements so a `created_at >=` added later goes red. ⛔ **That is a fact about AGE. It says
 * nothing about SCOPE**, and an unwindowed read can still be short because it walked the wrong
 * ledgers, walked none, or could not finish walking one.
 *
 * 🔴 **And the empty case is the one a person reads most often**, because it is the one that lets
 * them stop looking. `personsQueueView` draws *"Nothing is waiting on you"* at zero rows, and before
 * this vocabulary existed that sentence was the same bytes whether the reader had walked every
 * ledger in the workspace or had no database at all — `NULL_SESSION_STORE` answers `[]` to all
 * three readers, and `[]` is what *"the workspace is quiet"* is drawn from.
 *
 * ## ⚑ 448's shape, and deliberately not a second invention of it
 *
 * ⛔ **`448` met this exact problem one surface over and its commit is named for it** — *a count
 * that says what it counted*. `447` proved that *the list was filtered* and *the list was stale* are
 * the same bytes from outside, and `448`'s answer was a WORD the fold itself used plus a sentence
 * keyed on it (`count_covers`). ⚠️ This is that shape with the axis changed: there
 * is no grant to report here — a person reaches everything — so the word names what narrowed the
 * read, starting with the candidate set it opened.
 */
export const LEDGER_WALK_KINDS = [
  /**
   * ⛔ **Every conversation in this database that has ever routed a request** —
   * `SELECT DISTINCT session_id FROM events WHERE type = 'request_routed'`, which is the candidate
   * set `questionsAPersonMustAnswer` and `decisionsAwaitingAPerson` both start from.
   */
  'every-conversation-that-routed',
  /**
   * 🔴 **Every conversation one of this app's agents holds, read only inside one stretch of the
   * clock** (466; one list since D-016) — `selectDigestWindow`: `provider_session` whose
   * `agent_identity_id` is set, and `created_at >= ? AND < ?`.
   *
   * ⛔ **The first member that is NOT a population of its own.** The forest's word below opens the
   * same conversations and reads the whole of each; this reads a window out of each. ⚑ Two words,
   * because the forest's sentence promises *no window* and this read cannot inherit that promise.
   *
   * ⚠️ **The candidate set is every such conversation and NOT the conversations that produced a
   * row** — `WindowDigest.sessions` is the second number and it is counted off the rows. ⚑ Forty-seven
   * conversations and a quiet night is `ledgers: 47, sessions: 0`, and those are two different
   * facts that `rows.length` answers `0` to for both.
   *
   * ⛔ **Not a substring of the word below and not a superstring of it**, deliberately — see the
   * register's own note on `an-assertion-can-be-satisfied-by-a-neighbouring-element`.
   */
  'one-window-over-every-agents-conversation',
  /**
   * The conversations of one forest reading: a window of the workspace or a
   * conversation's whole tree, with the ancestors that connect them; `all` admits the newest
   * `ALL_ADMITS_NEWEST`, and `ForestReading.members.total` says how many there are. A drawn
   * conversation whose parent is outside the reading says so in a word rather than pointing at
   * nothing.
   *
   * A conversation no agent of this app holds is in no forest (`agent_identity_id IS NULL`), the
   * population `ForestReading.heldByNoAgent` discloses, excluded by the candidate query.
   */
  'every-conversation-this-app-placed',
  /**
   * 🔴 **Every conversation this one has ever GIVEN WORK TO** (508) —
   * `SELECT DISTINCT owner_session_id FROM work WHERE given_by_session_id = ?`, served by
   * `work_given_by_idx` (D-016; a scan of the ledger for task rows until then).
   *
   * ⛔ **Not a narrowing of the words above, and the candidate set is why.** This one starts from
   * the giver and follows the work wherever it went; the `work` table carries no generation, because
   * a piece is a row written once.
   *
   * ⚠️ **The ledgers it opens ARE read at their live projection**, unlike the candidate query:
   * `piecesOfSession` passes `activeGeneration(sessionId)`, so work whose state exists only in a
   * projection this app has replaced is not folded. ⛔ The sentence below says both halves,
   * because they are two different narrowings and only one of them is the candidate set's.
   */
  'every-conversation-this-one-gave-work-to',
  /**
   * 🔴 **Every conversation this app recorded one conversation as having SPAWNED** (543) —
   * `SELECT … FROM provider_session WHERE parent_session_id = ?`, served by
   * `provider_session_parent_idx`, over the self-FK `341` wrote.
   *
   * ⛔ **The first member that opens NO LEDGER, and that is why it is a word rather than a
   * borrowing.** Every sentence above promises something about what was read out of a ledger;
   * lineage is one column of a `provider_session` row, written with the row, and this walk reads
   * those rows and folds nothing. ⚑ So {@link LedgerWalk.rowsUnread} is `0` here: since D-016 the
   * parent is the whole of the edge, and there is no half-written one to count.
   *
   * ⚑ **Not a narrowing of the word above it, and the two lists coincide only by accident.** A
   * conversation may give work to one it never spawned — `540` §5 measured that population and
   * named it — and may spawn one it never gives work to.
   *
   * ⚠️ **557 · this clause used to end *work is admitted by `can_message` and not by descent*, and
   * HO-060 §2 made it false.** ⚑ **Since D-014 work needs `can_assign_work` AND a conversation the
   * giver started**, and since D-016 a give starts the conversation it gives to when there is none,
   * so descent is the relationship rather than the thing the gate ignores. 🔴 **The two lists still
   * differ**: a conversation may start one it never gives more work to once the first piece ends.
   */
  'every-conversation-this-one-spawned',
  /**
   * 🔴 **One conversation's own ledger, read whole, for the work it was GIVEN** (543) —
   * `piecesOfSession(sessionId)`, which is `selectPieceEvents` at that conversation's active
   * generation.
   *
   * ⛔ **The other END of the work edge, and it is not the word above narrowed.**
   * `every-conversation-this-one-gave-work-to` opens the ledger of everybody this conversation gave
   * work to; this opens exactly one — its own — because {@link PieceRow.owner} is *the ledger
   * this row was folded from*. ⚑ So {@link LedgerWalk.ledgers} is always 1 here, which is a fact
   * about the shape rather than about the workspace, and a reader must not read it as a count of
   * anything a person did.
   *
   * ⚠️ **The generation clause is the one it shares with its neighbours**: work that exists only in
   * a projection this app has replaced is not folded.
   */
  'every-piece-of-work-this-one-was-given',
  /**
   * 🔴 **Every conversation in this database that another conversation has ever GIVEN work** (557)
   * — `SELECT DISTINCT owner_session_id FROM work WHERE given_by_session_id IS NOT NULL` (D-016 ·
   * commit 6): never a root's owner for its root, nor for work it took on for a person — no giver
   * waits on either (R1).
   *
   * ⛔ **It is `every-conversation-this-one-gave-work-to` with the GIVER taken out, and that is
   * what makes it a word rather than a borrowing.** That set starts from one conversation and
   * follows what it handed out; this one starts from nobody, because a person is not inside one
   * family — the same reason `questionsForAPerson` reads every conversation that routed rather
   * than one parent's children.
   *
   * ⚠️ **The OWNER, so these are the ledgers the work LANDED in** — the half a sweep reading the
   * givers would get backwards: a stall is folded from the HOLDER's rows.
   *
   * ⚑ **The ledgers are read at their live projection**, like every other word here that opens
   * one, so work that exists solely in a projection this app has replaced is not folded.
   */
  'every-conversation-that-was-given-work',
  /**
   * 🔴 **Every provider wall this app has recorded inside its own lookback** (533) —
   * `SELECT … FROM events WHERE type = 'error' AND created_at >= ?`, served by
   * `events_error_idx`, across every conversation in the database.
   *
   * ⛔ **The first member whose candidate set is ROWS rather than conversations, and it is a
   * different narrowing from every word above.** Those open a list of ledgers and fold each one
   * whole; this one reads the error rows themselves, from every ledger at once, and the ledgers it
   * touched are counted off the same predicate. ⚑ Two of the words above already prove a walk earns
   * its own entry when what it NARROWS differs — a window over the same ledgers is a second word —
   * and this narrows by the clock and by the event type.
   *
   * ⚠️ **It is NOT scoped to the live projection, and that is the one place it differs from its
   * neighbours.** A wall is a fact about the provider's account rather than about a conversation, so
   * a rebuilt projection does not un-say it: the provider's window is still spent. ⛔ The clause is
   * therefore absent from the sentence rather than copied into it, because it would be false here.
   */
  'every-provider-wall-recently-recorded',
  /**
   * 🔴 **Nothing was walked, because this app holds no conversation by that id** (543).
   *
   * ⛔ **It answers for the LINEAGE half and for nothing else, and that is measured rather than
   * hedged.** A parent and a child are columns of `provider_session`, and the work walks answer
   * with their own words — the work a conversation gave or holds is read off `work` and its owners'
   * ledgers, whatever this word says about its lineage.
   *
   * ⚑ **The sentence it stops this app from saying** is `452` §5.1's, one noun over: *nothing was
   * spawned from here*, drawn out of an id this app has never seen.
   */
  'no-such-conversation',
  /**
   * 🔴 **Nothing was walked, because this app has no ledger to walk** — `NULL_SESSION_STORE`.
   *
   * ⛔ **The reachable false case, and the reason this vocabulary is not decoration.** That store
   * answers `[]` to all three readers, with the same bytes a workspace where genuinely nothing is
   * waiting answers — so *"Nothing is waiting on you"* was drawn out of *"I have no database"* and
   * nothing anywhere could tell the two apart.
   */
  'no-ledger',
  'every-conversation-that-holds-work',
] as const

/**
 * 🔴 **What each walk COVERS, in words a person reads** — `448`'s reach sentences, one axis over.
 *
 * ⛔ **Each sentence is about the WALK and never about what it found.** A count is what it found;
 * this is the question that produced it, which is the half `rows.length` can never supply. ⚑ Same
 * rule `448` stated for its own: *each sentence says what the LIST is, never what the caller
 * may do about it.*
 *
 * ⚠️ **The generation clause is in every sentence that read a ledger, and it is the one narrowing
 * they share.** `routedRequestsOfSession`, `piecesOfSession` and `selectDigestWindow` all read the
 * ACTIVE generation — *"a superseded projection's rows are
 * garbage, not history"* — so a row that exists only in a projection this app has replaced is not
 * counted. ⛔ Leaving it out would make *"whole workspace"* the strongest claim in the app and a
 * false one.
 *
 * 🔴 **466 · the forest's sentence carries it too.** Its rows are conversations, and the generation
 * cannot remove one of those — but each conversation's open work is folded through `piecesOfSession`
 * at `activeGeneration(sessionId)`, so a conversation whose piece rows live only in a replaced
 * projection is drawn with NO open work beside it. ⛔ The narrowing lands one field in, on `work`,
 * and the sentence says so.
 */
export const WALK_COVERS: Readonly<Record<LedgerWalkKind, string>> = {
  'every-conversation-that-routed':
    'Every conversation in this app that has ever routed a request was read: no window, no page and no limit narrowed it. Only each conversation’s live projection is read, so a request that exists solely in one this app has replaced is not counted.',
  'one-window-over-every-agents-conversation':
    'Every conversation one of this app’s agents holds was read, and from each one only the rows stamped inside the window you chose: no page and no limit narrowed it further. Only each conversation’s live projection is read, so a row that exists solely in one this app has replaced is not counted.',
  // The clause about a parent outside the reading keeps the picture honest: the tree is short at
  // the top, which is the end a person would not notice.
  'every-conversation-this-app-placed':
    'Every conversation in this reading was read: the window or tree you chose, and the conversations above them that connect them. A drawn conversation whose parent is outside the reading says so rather than pointing at nothing. A conversation no agent of this app holds is in no forest and is counted separately. Only each conversation’s live projection is read, so work that exists solely in one this app has replaced is not drawn beside it.',
  'every-conversation-this-one-gave-work-to':
    'Every conversation this one has ever given work to was read, whether or not anything is still open in it: no window, no page and no limit narrowed it. Only each of those conversations’ live projections is read, so work that exists solely in one this app has replaced is not counted.',
  // ⛔ **The one sentence in this table that promises nothing about a ledger, because this walk
  // opens none** — see this word's own entry.
  'every-conversation-this-one-spawned':
    'Every conversation this app recorded as started by this one was read, whether or not this app is still running it: no window, no page and no limit narrowed it. No conversation’s record was opened, so nothing here is folded from a transcript.',
  'every-piece-of-work-this-one-was-given':
    'This conversation’s own record was read whole for the work it was given, whoever gave it: no window, no page and no limit narrowed it. Only its live projection is read, so work that exists solely in one this app has replaced is not counted.',
  'every-conversation-that-holds-work': 'Every conversation that holds work, including roots.',
  'every-conversation-that-was-given-work':
    'Every conversation in this app that another conversation has ever given work to was read, whichever one gave it: no window, no page and no limit narrowed it. Only each conversation’s live projection is read, so work that exists solely in one this app has replaced is not counted.',
  // ⛔ **"the last month" is a SPELLING of `PROVIDER_WALL_LOOKBACK_MS` and not a second opinion
  // about it** — `a-wall-he-finds-out-about.test.ts` §1 pins the two against each other, which is
  // this repository's own device for a constant that cannot be imported without a cycle (331).
  // ⚑ The generation clause every sentence above carries is deliberately absent; see this word's
  // own entry in `LEDGER_WALK_KINDS` for why it would be false here.
  'every-provider-wall-recently-recorded':
    'Every conversation in this app was read, and from all of them together the moments a provider reported a limit inside the last month: no page narrowed it. A wall whose window has already reset is not counted, and neither is one this app recorded before that stretch began.',
  'no-such-conversation':
    'Nothing was read, because this app holds no conversation by that id. An empty list here is a statement about the id that was asked for and not about what anybody spawned or was given.',
  'no-ledger':
    'Nothing was read, because this app has no ledger open. An empty list here is a statement about this app and not about what is waiting on you.',
}
