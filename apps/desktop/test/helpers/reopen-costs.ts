/**
 * Kept with the tests that hold `REOPENING_SAYS.free` to it: no app code reads it.
 *
 * 🔴 **656 · what a close-then-resume actually does to a conversation — the ONE list.**
 *
 * ⛔ **There were three lists and no two agreed** (`643` F5). `RuntimeHost.assertSignInCurrent`'s
 * docblock named `sessionGrants`, `ultracode` and the open cards; {@link REOPENING_SAYS}' docblock
 * named the transcript, the draft, the approvals, `ultracode` and a queued message; the sentence a
 * person reads named three of those. ⚠️ **None of the three named the one cost a person is most
 * likely to meet** — work still running in the background, which the provider child takes with it
 * — and two of them named a cost no conversation can pay (`ultracode`: nothing in the app turns it
 * on today).
 *
 * ⚑ **Why a TABLE, and why HERE.** The costs live in three layers — the provider handle, the host's
 * resume, and `markReopened` in this renderer — so neither the host's docblock nor the button's
 * sentence can be the source by being written more carefully: prose in either place can drift from
 * the other two without anything turning red. 🔴 **A structured list can be held:**
 * `what-a-reopen-costs.test.ts` requires every row to DECIDE — its words are in the `free`
 * sentence, or it says why a person need not be told — and requires every sweep `markReopened`
 * performs to belong to a row, in both directions. ⚠️ **It sits beside the sentence because the
 * sentence is the one of the three a person acts on**; the host's docblock points here and keeps only
 * its argument.
 *
 * 🔴 **678 · ONE `free` sentence again.** ⚠️ `672` measured that the draft of a conversation that was
 * not the selected one was deleted by the reopen, split the draft row by ARM and gave the grant
 * sheet a second sentence saying so. ⚑ **R26 ruled that the draft survives** — `sweepDrafts` in
 * `drafts.ts` holds its slot through the gesture — so the rows fold back into one that is true of
 * every conversation, and the sheet's rows read the same words as the sign-in bar.
 *
 * ⚑ **"When the button is enabled" is the state every `isNotTold` reason is written for** —
 * {@link reopeningHeldBy} answers `null`: nothing is waiting on a person and no turn is running.
 * ⛔ In any other state the "no-op" rows below are real losses too — so the host's own reopen on the
 * current sign-in, for what an agent or this app holds for a conversation, waits for that state, and
 * also for no work running in the background and no planning (`RuntimeHost.reopenForWhatWaits`).
 */

export interface ReopenCost {
  /** What a person would call it. */
  readonly what: string
  /** What the gesture does to it. */
  readonly becomes: 'kept' | 'lost' | 'stopped' | 'settled' | 'sent when it starts'
  /** The mechanism, where it lives — so a reader can check the row rather than trust it. */
  readonly how: string
  /**
   * ⛔ **The renderer sweeps in `markReopened` this row answers for** — named exactly, because the
   * census compares these against the calls that function actually makes. Empty for a cost that
   * happens in the provider or the host.
   */
  readonly sweeps: readonly string[]
  /** The words the `free` sentence must contain, or why a person pressing it need not be told. */
  readonly person: { readonly isTold: string } | { readonly isNotTold: string }
}

export const REOPEN_COSTS: readonly ReopenCost[] = [
  {
    what: 'the transcript',
    becomes: 'kept',
    how: 'durable in the ledger and replayed into the reopened window',
    sweeps: [],
    person: { isNotTold: 'nothing is lost' },
  },
  {
    what: 'what is typed or attached in the message box',
    becomes: 'kept',
    how:
      '`sweepDrafts.reopening` holds the conversation’s draft slot from before the close until the ' +
      'resume answers, so neither the words nor the attachments are swept while it is out of ' +
      '`store.live` — the selected conversation and every other one alike (`678`, R26; `672` ' +
      'measured the loss this replaces); a refused resume keeps the slot until it is open again',
    sweeps: [],
    person: { isNotTold: 'nothing is lost' },
  },
  {
    what: '“Allow for this conversation” approvals',
    becomes: 'lost',
    how:
      'on Claude the grant is the CLI’s own session rule (`736`, R94), held by the child the close ' +
      'ends, so the new child starts with none; on Codex the grant is the app-server’s and every ' +
      'launch and resume spawns a new one — ' +
      '`672` measured a file change granted for the session asking again after a reopen, 3 runs of ' +
      '3 (a Codex command card was never offered the choice, on 14 shapes); `697` landed that ' +
      'instrument as `probe:codex-reopen-grant`, which asserts it on every run — the 14 shapes ' +
      'too, as its `sweep` arm (`704`)',
    sweeps: [],
    person: { isTold: 'resets conversation-only approvals' },
  },
  {
    // 🔴 739 · `736` F-1 — the grant that is NOT the session's. ⚑ The file the card named
    // (`scope.grants.alwaysFile`) is read again by the launch the reopen makes.
    what: 'what you chose to “Always allow”',
    becomes: 'kept',
    how:
      'kept in the file its card named (`scope.grants.alwaysFile`), which a reopen does not touch; ' +
      'the launch a reopen makes reads it again, as every later launch that reads that file does — ' +
      'measured: a new launch on the same home was not asked again (`736`, `always-2`); since `740` ' +
      '(R99) a rule the CLI keeps in a project’s own settings is read for launches in that project, ' +
      'which a reopen is — ⚠️ except where the repository carries that file: BroBot records no ' +
      'trust for a folder, so the host’s launch does not apply its allow rules (`740`, ' +
      '`projectRulesFor` / `carriedByTheRepository`) — so the free sentence says where it STAYS, ' +
      'not that it applies',
    sweeps: [],
    person: { isTold: '“Always allow” stays saved' },
  },
  {
    what: 'work left running in the background',
    becomes: 'stopped',
    how:
      'the provider child is closed, and `stopDetachedWork` marks every row still running as not ' +
      'finished and empties the running list — detached work outlives its turn by design, so the ' +
      'button can be offered while it runs',
    sweeps: ['stopDetachedWork'],
    person: { isTold: 'stops background work' },
  },
  {
    what: 'a message waiting to be sent',
    becomes: 'sent when it starts',
    how:
      'D-017 · R3: teardown hands it on (`handOnWhatItHeld`) and the next start sends it first, in ' +
      'order; only a message caught mid-handover ends `abandoned` — a superseded sign-in keeps what ' +
      'its flush could not send held for this start',
    sweeps: [],
    person: { isTold: 'Queued messages send after reopening' },
  },
  {
    what: 'an open question or permission card',
    becomes: 'settled',
    how: '`settlePending` settles every card still open',
    sweeps: ['settlePending'],
    person: {
      isNotTold:
        'the button is not offered while one is waiting — `reopeningHeldBy` answers `question`',
    },
  },
  {
    what: 'a running turn, its tool calls, its sub-agents and the activity line',
    becomes: 'stopped',
    how: '`closeStreaming`, `stopOpenToolCalls` and `stopRunningSubAgents`, and the activity is cleared',
    sweeps: ['closeStreaming', 'stopOpenToolCalls', 'stopRunningSubAgents'],
    person: {
      isNotTold:
        'the button is not offered while a turn runs — `reopeningHeldBy` answers `turn` — and the ' +
        'turn’s own ending already swept all of these',
    },
  },
  {
    what: 'scheduled jobs',
    becomes: 'kept',
    how:
      'nothing sweeps them — the jobs are left standing until the new process restates them (253); ' +
      '⚠️ its resume drops a one-shot whose time passed, a repeating job 7 days old or more, a job ' +
      'made before the conversation was last compacted and a `/loop` wake-up (D-029)',
    sweeps: [],
    person: {
      isNotTold:
        'what a resume drops is the conversation’s to act on: it is told, in one turn from this app, ' +
        'of a one-shot whose time passed (a `/loop` wake-up whose time passed with it: this app ' +
        'cannot tell the two apart) and of a job made before its last compaction — ⚠️ not of a ' +
        '`/loop` wake-up still ahead, which the resume drops unsaid, nor of a repeating job that ' +
        'aged out, as a running provider ages it out unsaid',
    },
  },
  {
    what: 'plan mode',
    becomes: 'lost',
    how:
      '`741` · R99 (corrected): a reopen leaves planning, whoever started the plan, as both CLIs’ ' +
      'own resumes do (measured, `740`/`741`) — the host resumes a row that planned as released ' +
      'and writes the release, and each provider tells the model in its own words (the plan-resume ' +
      'probes); the plan go-ahead pointer is cleared, and a finished turn had already cleared it',
    sweeps: [],
    person: { isTold: 'leaves plan mode' },
  },
  {
    what: 'model, reasoning effort and approval mode',
    becomes: 'kept',
    how: 'the resume re-reads each from the conversation’s own row',
    sweeps: [],
    person: { isNotTold: 'nothing is lost' },
  },
  {
    what: '`ultracode`',
    becomes: 'lost',
    how: '`ResumeOptions` cannot carry it, so a resumed child would come back without it',
    sweeps: [],
    person: {
      isNotTold:
        'nothing in the app turns it on today — no launch control and no spawn sets it — so no ' +
        'conversation can pay this; it stays listed because the wire still accepts it',
    },
  },
  {
    what: 'a question this conversation asked through the agent tools',
    becomes: 'kept',
    how:
      'D-017 · R4: from its `launched` row on, a stop abandons only what the provider held, so the ' +
      'question stays open in its ledger and an answer starts the conversation again; one asked ' +
      'before that row existed is abandoned by the stop, as it always was',
    sweeps: [],
    person: { isNotTold: 'nothing is lost' },
  },
]
