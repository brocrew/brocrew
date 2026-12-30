import type { HandedPath } from '../../../shared/attachment-contracts'
import {
  assistantDraftSlot,
  conversationOfSlot,
  goalDraftSlot,
  NEW_ASSISTANT,
  profileOfNewAgentSlot,
  type SavedDraft,
} from '../../../shared/saved-drafts'
import { reactive, shallowReactive, watch, type WatchStopHandle } from 'vue'
import { alreadyStagedAs, type DroppedPathVerdict } from '../../../shared/runtime-ipc'
import { MAX_HANDED_PATHS } from '../../../shared/text-budgets'
import { appendDictation } from '../../../shared/voice'
import { createKeptRecordings, type KeptRecording } from './kept-recording'

export type DraftAttachmentVerdict = DroppedPathVerdict & { readonly summary?: string }

/**
 * What you have typed but not sent, kept per conversation (019).
 *
 * The bug this exists to prevent: the composer used to own its text, and the composer is ONE
 * component that is handed a different conversation rather than being torn down and rebuilt. So a
 * draft typed in thread A was still sitting there when you switched to thread B — and sending in B
 * delivered A's words to B's agent. That is the app saying something to the wrong agent, which is
 * the honesty bar, not a papercut; 015's multi-line composer only raised the stakes from a line to
 * a paragraph.
 *
 * Keys are namespaced rather than raw ids so the new-conversation surface — which has no session
 * id at all — can have a slot that no session can ever collide with.
 */

/** The slot for the thread that has not started yet. */
export const NEW_CONVERSATION = 'new'

/** The slot for one open conversation. */
export function draftKey(sessionId: string): string {
  return `session:${sessionId}`
}

/**
 * Which slot the composer on screen writes to: a conversation's own, or the launcher's when there
 * is no conversation yet. Total, and used by BOTH call sites, so "which draft am I editing" is one
 * decision with one answer rather than a rule duplicated at each binding — duplicating it is how
 * one of them ends up pointing at the wrong conversation.
 */
export function draftSlot(sessionId: string | null): string {
  return sessionId === null ? NEW_CONVERSATION : draftKey(sessionId)
}

/**
 * ⛔ **The rules for turning main's verdicts into the next staged list** (292 §2).
 *
 * ⚠️ **It was a function inside `PromptComposer` until 292, and that is exactly why `288` H2 was
 * reachable.** A gesture whose answer arrives after its composer has been torn down still has to be
 * staged — into the draft it was started for — and a rule that lives in the component cannot be
 * applied by anything that outlives it. ⚑ Pure and here, it is the same dedup, the same ceiling and
 * the same first-refusal-wins for a paste that lands while you are looking at another conversation
 * as for one that lands while you are watching.
 *
 * ⚠️ **One refusal, the first.** Three sentences stacked under a composer is not three times as
 * useful; the first thing that went wrong is what a person acts on.
 */
export function stageVerdicts(
  base: readonly HandedPath[],
  verdicts: readonly DraftAttachmentVerdict[],
): { next: HandedPath[]; refusal: string | null; refusalSummary?: string } {
  const next = [...base]
  let refusal: string | null = null
  let refusalSummary: string | undefined
  for (const verdict of verdicts) {
    if ('refusal' in verdict) {
      if (refusal === null) {
        refusal = verdict.refusal
        refusalSummary = verdict.summary
      }
      continue
    }
    // 🔴 **744 · a path RESTORED as missing and attached again is THERE now** — the fresh record takes
    // the stale one's place, so the chip stops saying *missing* about a file the person just handed
    // over. ⚑ Same place in the list, and still one attachment — so it is asked BEFORE the ceiling:
    // a full message is not made any fuller by a record replacing itself.
    const stale = next.findIndex((each) => each.path === verdict.handed.path && each.missing)
    if (stale !== -1) {
      next[stale] = verdict.handed
      continue
    }
    // ⛔ The ceiling refuses OUT LOUD rather than silently keeping the first ten (106): dropping
    // twelve files and being told about ten is worse than being told twelve is too many.
    if (next.length >= MAX_HANDED_PATHS) {
      if (refusal === null) {
        refusal = `Max ${MAX_HANDED_PATHS} attachments. The rest weren't added.`
        refusalSummary = refusal
      }
      continue
    }
    // Main returns canonical paths; deduplicate those exact spellings without folding case.
    if (
      alreadyStagedAs(
        verdict.handed.path,
        next.map((each) => each.path),
      ) !== null
    ) {
      continue
    }
    next.push(verdict.handed)
  }
  return { next, refusal, ...(refusalSummary === undefined ? {} : { refusalSummary }) }
}

/**
 * # ⛔ ONE draft's attachment transaction — the words' half already had one (292 §1/§2)
 *
 * ⚠️ **`262` made the draft a transaction and made a Send WAIT for the operations open inside it.
 * Both halves of that lived in the composer, and the composer is not what a draft belongs to** —
 * `019` decided that for the words and `216` for the paths, both for the same reason: the component
 * is handed a different conversation rather than rebuilt for each one, and `ConversationPane` keys
 * it so a conversation switch tears it down outright.
 *
 * ⛔ **So an acquisition begun in A and answered while B is on screen reached nothing at all**
 * (`288` H2, measured: neither A nor B received the image, because Vue drops emissions from an
 * unmounted component). ⚑ Held here, the operation is stamped with the draft it was started for and
 * commits to that draft wherever the screen has gone since — and a composer that comes BACK to A
 * finds the work still open and waits for it, which the component-local version could not do
 * either.
 */
export interface DraftHanding {
  /** Which draft this is — stamped on every operation, and the whole of the fix. */
  readonly key: string
  /** What is staged here, right now. */
  readonly staged: readonly HandedPath[]
  /** Replace it — the ONE writer, for the reason `one-way-to-stage.test.ts` gives. */
  stage(next: readonly HandedPath[]): void
  /** The first thing that went wrong here, or `null`. Survives leaving and returning, like the rest. */
  readonly refusal: string | null
  readonly refusalSummary?: string | null
  /** Say why — or clear it. */
  refuse(why: string | null): void
  /**
   * ⛔ **Reserve a slot for THIS draft before the first await, then stage what comes back.**
   *
   * ⚠️ **The reservation is synchronous and that is the whole guarantee** (262 §1). Everything
   * between calling `work()` and registering its promise is straight-line JavaScript, so no send
   * can run in between.
   *
   * @param work what to ask main; `null` means the gesture was CANCELLED and changes nothing at all
   *   — not even the refusal already on screen, which is the picker's standing rule.
   */
  acquire(work: () => Promise<readonly DraftAttachmentVerdict[] | null>): Promise<void>
  /** Whether anything is on its way into this draft. */
  readonly acquiring: boolean
  /** What was said into this draft and is not its text yet. */
  readonly recording: KeptRecording
  /**
   * Resolve once nothing is, with whether everything waited for was attached: `false` when a file
   * was refused or a bridge call failed.
   *
   * ⚠️ **It DRAINS rather than snapshots**: a second gesture can begin while the first is settling —
   * ⌘V then ⌘V is one keystroke apart. It is part of this wait, with its outcome, even when it ends
   * first. One that had ended before the wait began is not. One failed gesture does not end the
   * wait for the others.
   *
   * ⛔ **UNBOUNDED, and that is a decision rather than an oversight.** A bridge call that never
   * answers holds the send for as long as it is wedged. ⚠️ No timeout, because the only definition
   * of *"long enough"* here is a guess wearing a number, and the one it would produce is a message
   * sent WITHOUT the picture it is about, which is the defect.
   */
  settle(): Promise<boolean>
}

/**
 * ⛔ **What you have ATTACHED but not sent, kept per conversation** (216 §2) — ⚠️ **and since 292,
 * what is still on its WAY in.**
 *
 * ⚑ **The same key space as {@link DraftBook}, deliberately, and for the identical reason.** The
 * composer is ONE component handed a different conversation rather than rebuilt — so an attachment
 * it owned itself would follow you between threads, and `019`'s bug would come back with a filename
 * on it: attach in thread A, switch to B, send, and B's agent is handed A's file.
 */
export interface AttachmentBook {
  /** What is attached in this conversation, or `[]` — never another conversation's paths. */
  read(key: string): HandedPath[]
  /** Remember what is attached here. An empty list is forgotten rather than stored as a blank. */
  write(key: string, handed: readonly HandedPath[]): void
  /** Forget every slot not in `live`. ⚠️ Reached through {@link DraftBook.keepOnly} in the app. */
  keepOnly(live: Iterable<string>): void
  /** The slots currently holding something, for the same reason {@link DraftBook.keys} exists. */
  keys(): string[]
  /** The slots holding a recording, which is never saved: it ends with the app. */
  recorded(): string[]
  /** Gives a recording that failed to another draft, once that one holds none. */
  moveRecording(from: string, to: string): void
  /**
   * ⛔ **This draft's transaction** (292 §2) — the handle a composer is given instead of owning one.
   *
   * ⚑ **The SAME object for the same key, every time.** It is passed as a prop, so a fresh handle
   * per render would make the prop change on every render of a component that had not changed.
   */
  handing(key: string): DraftHanding
  /** Hide submitted chips while their paths remain kept and count toward the draft's capacity. */
  hideSubmitted(key: string, submitted: HandedPath[]): (accepted: boolean) => void
}

/** `say` puts words into a draft: a recording's text can come after its message box is gone. */
export function createAttachmentBook(
  say: (key: string, text: string) => void = () => {},
): AttachmentBook {
  const recordings = createKeptRecordings(say)
  const attached = reactive(new Map<string, HandedPath[]>())
  /**
   * ⚠️ **`shallowReactive`, because the values are PROMISES.** A deep `reactive` would wrap each
   * one in a proxy, and a proxied promise is not identity-equal to the one `settle`'s drain is
   * filtering by — so the drain would never finish. What has to be reactive is the list changing,
   * which is the shallow half.
   */
  const open = shallowReactive(new Map<string, readonly Promise<boolean>[]>())
  /** What each wait in progress waits for: it grows when more begins in that draft. */
  const waits = new Map<string, Set<Promise<boolean>[]>>()
  const refusals = reactive(new Map<string, { words: string; summary: string | null }>())
  /** ⚠️ Not reactive: handles are identities, not data. See {@link AttachmentBook.handing}. */
  const handles = new Map<string, DraftHanding>()
  const hidden = shallowReactive(new Map<string, HandedPath[]>())

  const read = (key: string): HandedPath[] => [...(attached.get(key) ?? [])]
  const write = (key: string, handed: readonly HandedPath[]): void => {
    if (handed.length === 0) attached.delete(key)
    else attached.set(key, [...handed])
  }
  const refuse = (key: string, why: string | null, summary?: string): void => {
    if (why === null) refusals.delete(key)
    else refusals.set(key, { words: why, summary: summary ?? null })
  }

  function handing(key: string): DraftHanding {
    const already = handles.get(key)
    if (already) return already
    const handle: DraftHanding = {
      key,
      recording: recordings.of(key),
      get staged() {
        const submitted = hidden.get(key) ?? []
        return read(key).filter((path) => !submitted.includes(path))
      },
      stage: (next) => {
        const submitted = hidden.get(key)
        if (submitted === undefined) {
          write(key, next)
          return
        }
        const staged = stageVerdicts(
          submitted.filter((old) => !next.some((path) => path.path === old.path)),
          next.map((handed) => ({
            handed: submitted.some((old) => old.path === handed.path) ? { ...handed } : handed,
          })),
        )
        write(key, staged.next)
        if (staged.refusal !== null) refuse(key, staged.refusal, staged.refusalSummary)
      },
      get refusal() {
        return refusals.get(key)?.words ?? null
      },
      get refusalSummary() {
        return refusals.get(key)?.summary ?? null
      },
      refuse: (why) => refuse(key, why),
      get acquiring() {
        return (open.get(key) ?? []).length > 0
      },
      acquire: async (work) => {
        const run = (async () => {
          const verdicts = await work()
          if (verdicts === null) return true
          // ⛔ **Swept while this was in flight.** The conversation was closed, so there is no draft
          // left to stage into — and writing anyway would resurrect a slot `keepOnly` had just
          // decided was gone. ⚑ Silent on purpose: there is no surface left to say it on either.
          if (!open.has(key)) return true
          const submitted = hidden.get(key) ?? []
          const reattached = new Map<string, HandedPath>()
          for (const verdict of verdicts) {
            if ('handed' in verdict && submitted.some((old) => old.path === verdict.handed.path)) {
              // Selecting a submitted file again gives it to the newer draft.
              reattached.set(verdict.handed.path, { ...verdict.handed })
            }
          }
          const base = read(key).map((path) =>
            submitted.includes(path) ? (reattached.get(path.path) ?? path) : path,
          )
          const remaining = verdicts.filter(
            (verdict) => !('handed' in verdict && reattached.has(verdict.handed.path)),
          )
          const { next, refusal, refusalSummary } = stageVerdicts(base, remaining)
          write(key, next)
          refuse(key, refusal, refusalSummary)
          return refusal === null
        })()
        open.set(key, [...(open.get(key) ?? []), run])
        for (const wait of waits.get(key) ?? []) wait.push(run)
        try {
          await run
        } catch (cause) {
          // A bridge call that failed staged nothing; a send waiting on it hears so from settle().
          console.error('A file could not be attached.', cause)
        } finally {
          const left = (open.get(key) ?? []).filter((each) => each !== run)
          if (left.length === 0) open.delete(key)
          else open.set(key, left)
        }
      },
      settle: async () => {
        const wait = [...(open.get(key) ?? [])]
        const waiting = waits.get(key) ?? new Set()
        waits.set(key, waiting.add(wait))
        let allAttached = true
        // The list may grow while it is walked, and the walk reaches what is added.
        for (const run of wait) if (!(await run.catch(() => false))) allAttached = false
        waiting.delete(wait)
        if (waiting.size === 0) waits.delete(key)
        return allAttached
      },
    }
    handles.set(key, handle)
    return handle
  }

  return {
    // ⚠️ **A fresh array, never the stored one.** A caller that pushed into the result would mutate
    // the book behind its own back, and the reactive Map would not see a key change. The empty case
    // has to be fresh too, or every conversation with nothing attached would share one array.
    read,

    hideSubmitted(key, submitted) {
      hidden.set(key, submitted)
      return (accepted) => {
        if (accepted)
          write(
            key,
            read(key).filter((path) => !submitted.includes(path)),
          )
        hidden.delete(key)
      }
    },

    write,

    keepOnly: (live) => {
      const keep = new Set(live)
      for (const key of [...attached.keys()]) {
        if (!keep.has(key)) attached.delete(key)
      }
      // ⛔ **The refusal and the work in flight go with the slot**, or a conversation reopened later
      // would come back wearing the sentence its last paste produced. ⚠️ The handle itself goes too:
      // it is one object per key and keeping them would grow without bound.
      for (const key of [...refusals.keys()]) if (!keep.has(key)) refusals.delete(key)
      for (const key of [...open.keys()]) if (!keep.has(key)) open.delete(key)
      for (const key of [...handles.keys()]) if (!keep.has(key)) handles.delete(key)
      recordings.keepOnly(keep)
    },

    keys: () => [...attached.keys()],
    recorded: recordings.keys,
    moveRecording: recordings.move,

    handing,
  }
}

/** A conversation's goal as a person has typed it and not saved, `''` when there is none. */
export interface GoalDraft {
  readonly text: string
  keep(text: string): void
}

export const goalDraft = (book: DraftBook, sessionId: string): GoalDraft => ({
  get text() {
    return book.read(goalDraftSlot(sessionId))
  },
  keep: (text) => book.write(goalDraftSlot(sessionId), text),
})

/** What a start page sent, shown in its conversation until the provider has taken it. */
export interface FirstMessage {
  readonly text: string
  readonly attached: HandedPath[]
  readonly at: number
}

export interface DraftBook {
  /** What is typed in this conversation, or '' — never another conversation's text. */
  read(key: string): string
  /** Remember what is typed here. Empty text is forgotten rather than stored as a blank. */
  write(key: string, text: string): void
  /** Coalesce a submitted gesture for this slot until runtime settles, across composer mounts. */
  send(key: string, send: () => Promise<boolean>, queued?: boolean): Promise<void>
  /** Whether a message from this slot awaits acceptance, one that was queued left out. */
  awaitingSend(key: string): boolean
  /** Holds this slot's sends until `settled`, for messages that were on their way at a reload. */
  holdFor(key: string, settled: Promise<unknown>): void
  /**
   * Sends words at once, whatever else is on its way, and leaves what is typed in the box. They are
   * saved until they are accepted, and join the box if they did not go.
   */
  sendPastTheBox(key: string, text: string, send: () => Promise<boolean>): Promise<void>
  /**
   * Sends a start page's message. The page is held only until a conversation opens for it: from then
   * on the message is saved with that conversation, and the page takes the next one.
   */
  sendFromPage(
    key: string,
    start: (opened: (sessionId: string) => void) => Promise<boolean>,
  ): Promise<void>
  /** The first message on its way to the conversation that opened for it, until it is taken. */
  firstMessage(key: string): FirstMessage | undefined
  /** Includes a submitted queue draft or first message until acceptance, beside any newer typing. */
  saved(): SavedDraft[]
  /** Slots closed for good, which a handover names so no later save writes them. */
  retired?(): string[]
  /**
   * Forget every draft that is not in `live`. Called with the conversations still open, so a
   * conversation that ends takes its draft with it: no unbounded growth, and no ghost text
   * surfacing in a thread you reopened later.
   *
   * 🔴 **678 · R26 — except through a REOPEN**, which is not an ending a person asked for: see
   * {@link sweepDrafts}, which holds the slot through the close the reopen starts with.
   */
  keepOnly(live: Iterable<string>): void
  /**
   * The slots currently holding something. NOT every conversation that has ever been typed in:
   * an emptied draft is deleted, so this answers "what is unsent" — which is what `kept-drafts.ts`
   * writes out (744 · R100).
   */
  keys(): string[]
  /**
   * ⛔ **What is ATTACHED here, keyed the same and pruned by the SAME {@link keepOnly}** (216 §2).
   *
   * ⚑ **Owned by the draft book rather than standing beside it, so pruning one and not the other is
   * UNREPRESENTABLE.** ⚠️ **Making the defect impossible beats
   * testing for it**, and it says the real thing out loud: a message and the paths handed with it
   * are one message.
   */
  readonly paths: AttachmentBook
  /**
   * ⛔ **Put a message back — the words and the paths together** (216): a saved draft at start, and
   * the paths of a refused send through {@link handRefusedBack}, whose words join live typing.
   *
   * ⚠️ **Each book guards ITSELF, and that is the whole content of this method.** Written out at
   * the call site it guarded the text against clobbering live typing and wrote the paths
   * unconditionally, so something attached during the in-flight window was silently replaced by
   * the list that had just failed — `019`'s rule applied to the words and not to the paths, in a
   * dispatch whose thesis is that they are one message.
   *
   * ⛔ **The two guards are NOT the same guard, and 236 §5 split them** (from `227` LOW 3). Here the
   * words choose — one box, and live typing wins. The paths do not: a list can
   * hold both, so *"send A, stage B while A is in flight, A is refused"* keeps B where it is and
   * takes A's files back as well. It used to keep B and drop A's entirely, in silence.
   *
   * @returns how many returned attachments did NOT fit under {@link MAX_HANDED_PATHS} — zero in
   * every ordinary case. ⚠️ Reported rather than dropped quietly, because a person whose refused
   * message came back one file short has to be told which promise was broken.
   */
  restore(key: string, text: string, attachments: readonly HandedPath[]): number
}

/**
 * ⛔ **What to say when a refused message came back short** (236 §5, from `227` LOW 3).
 */
export function attachmentsNotRestored(count: number): string {
  return `${count} ${count === 1 ? 'attachment' : 'attachments'} not restored: limit reached.`
}

/**
 * ⛔ **Which slots a sweep must KEEP** — the launcher's among them, always (217 §2).
 *
 * ⚠️ **`NEW_CONVERSATION` is pinned, and `217` is when that stopped being cosmetic.** The launcher's
 * slot holds words and now holds PATHS, and the launcher is unmounted for as long as any
 * conversation is on screen — so a sweep that forgot it would quietly take away a message somebody
 * had half-composed, attachments and all, while they were reading something else. §2 asks that
 * attachments *"survive leaving and returning"*, and this is the line that decides it.
 */
export function liveDraftSlots(open: readonly { sessionId: string }[], onScreen: string): string[] {
  return [
    NEW_CONVERSATION,
    assistantDraftSlot(NEW_ASSISTANT),
    onScreen,
    ...open.map((each) => draftKey(each.sessionId)),
  ]
}

/**
 * 🔴 **678 · R26 — the sweep, and the one gesture that holds a slot through it.**
 *
 * ⚑ **The rule: *"the draft survives the reopen. A person's typing is never thrown away by an
 * act they did not ask for."*** ⛔ **`672` measured that it did not** (`656` F5): a reopen from the
 * grant sheet CLOSES the conversation first, the close takes it out of `store.open`, and this sweep
 * — which keeps only the open slots and the one on screen — deleted its words and attachments before
 * the resume landed. ⚠️ **Only the SELECTED conversation escaped**, because it is `onScreen`, so the
 * grant sheet had to warn about every other row (`reopening.ts`, the arm `672` split and `678` folds
 * back).
 *
 * ⚑ **So a reopen HOLDS its conversation's slot for the whole gesture** ({@link DraftSweep.reopening})
 * — from before the close, because the close is what the sweep reacts to, until the resume has
 * answered. ⚑ **On success the record is open again before the hold lets go**, so the slot simply
 * stays. ⚠️ **On a refused resume the conversation is now closed, and its typing is STILL not the
 * person's to lose**: the slot waits until that conversation is open again — reopened from the rail
 * later, the draft is there. ⚑ **Since `744` (R100) it survives a restart as well**: every slot is kept
 * on disk, and a restored one is held exactly as a refused reopen's is
 * ({@link DraftSweep.holdRestored}).
 *
 * ⛔ **Everything else is `019`'s rule unchanged**: a conversation that ENDS — closed from its menu, or
 * ending on its own off-screen — takes its draft with it, and {@link liveDraftSlots} is still the one
 * statement of which slots a sweep keeps.
 */
export interface DraftSweep {
  /**
   * Hold `sessionId`'s slot through `gesture` — the close and the resume after it. ⚑ `gesture` says
   * whether the conversation is open again; `false` keeps the slot until it is.
   */
  reopening(sessionId: string, gesture: () => Promise<boolean>): Promise<boolean>
  /**
   * 🔴 **744 · R100 — hold the slots the last run's drafts were restored into, exactly as a refused
   * reopen's is held: until the conversation is OPEN in this window.** ⚠️ At launch nothing is, and
   * the rail has not answered yet, so without the hold the first sweep would empty every slot it had
   * just restored — a restart is not a close, and nobody asked for one.
   *
   * ⚠️ **Released by `open` alone, and that is R100 over `019`** (744 review, round two). Released
   * when the rail LISTED a conversation as kept open, a restored draft was lost the moment its parent
   * started that conversation — it leaves the kept-open list and enters no list this window keeps.
   * ⚑ R100 clears a draft when it is sent or its conversation no longer exists; so a restored draft
   * whose conversation a person then ends WITHOUT opening it here waits for it, and is back if it is
   * ever reopened. ⛔ `019`'s rule — an END takes the draft — still holds for everything typed in
   * this run.
   */
  holdRestored(sessionIds: readonly string[]): void
  /**
   * Hold archived conversations' slots the same way, until each is open in this window again: an
   * archive keeps everything, the words a person had typed included, and a restore brings them
   * back. A delete still drops them.
   */
  holdArchived(sessionIds: readonly string[]): void
  stop: WatchStopHandle
}

/** The conversations with words, files or a recording that were not sent. */
export const draftedConversations = (drafts: DraftBook): string[] => [
  ...new Set(
    [...drafts.keys(), ...drafts.paths.keys(), ...drafts.paths.recorded()]
      .map(conversationOfSlot)
      .filter((id): id is string => typeof id === 'string'),
  ),
]

export function sweepDrafts(
  drafts: DraftBook,
  open: () => readonly { sessionId: string }[],
  onScreen: () => string,
  /**
   * ⚑ **D-017b · every conversation the window's one list names** — a stop is not an ending, so a
   * conversation's words survive a walk away for as long as it is listed, whether or not anything
   * runs it; ⛔ they are not all in `open`, which is the records this window is fed.
   */
  listed: () => readonly string[],
  /**
   * 🔴 **744 · the app is closing — empty NOTHING.** The quit ends every conversation, and those
   * endings are not a person closing them (R34b: the quit leaves them open); a sweep that pruned on
   * them would hand the quit's last save a book without their words. ⚠️ It cannot tell them from a
   * person's own Close still tearing down when the quit began, so that draft is kept too.
   */
  closing: () => boolean = () => false,
  /**
   * The profiles that exist, `null` until they have been read. A "start as agent" sheet's words are
   * kept while its profile exists, as a conversation's are while it does; a removed profile's name
   * is free to be used again, so its words must not wait for the next one.
   */
  profiles: () => readonly string[] | null = () => null,
): DraftSweep {
  // ⚠️ **A COUNT per conversation, not a set** — two reopens of one conversation can overlap (a
  // double press lands on the store's own `busy` guard, but a hold must not be the thing that
  // decides that), and the first one to finish must not release the second one's hold.
  const held = reactive(new Map<string, number>())
  // ⚑ Conversations whose reopen was refused after the close — held until they are open again.
  const untilOpen = reactive(new Set<string>())
  const holdUntilOpen = (sessionIds: readonly string[]): void => {
    for (const sessionId of sessionIds) untilOpen.add(sessionId)
  }
  // ⚑ **A conversation the list stops naming is archived or deleted, and nothing here knows which
  // yet**: the words it holds wait, as an archive's do, and a delete drops them when it is known.
  let wasListed = new Set(listed())
  const isAKeptProfileSlot = (slot: string): boolean => {
    const profile = profileOfNewAgentSlot(slot)
    if (profile === null) return false
    return profiles()?.includes(profile) ?? true
  }
  const stop = watch(
    [open, onScreen, () => [...held.keys()], () => [...untilOpen], listed, profiles],
    ([live, shown, holding, waiting, inTheList]) => {
      if (closing()) return
      const listedNow = new Set(inTheList)
      const liveIds = new Set(live.map((each) => each.sessionId))
      const wordsFor = new Set(draftedConversations(drafts))
      for (const sessionId of wasListed) {
        if (!listedNow.has(sessionId) && !liveIds.has(sessionId) && wordsFor.has(sessionId)) {
          untilOpen.add(sessionId)
          waiting.push(sessionId)
        }
      }
      wasListed = listedNow
      for (const sessionId of waiting) {
        if (liveIds.has(sessionId)) untilOpen.delete(sessionId)
      }
      const kept = new Set([
        ...liveDraftSlots(live, shown),
        ...[...holding, ...waiting, ...inTheList].map(draftKey),
      ])
      // A goal being edited stays as long as its conversation's message does, and so does what was
      // said to it in the assistant's window.
      const others = [...drafts.keys(), ...drafts.paths.recorded()].filter((slot) => {
        const sessionId = conversationOfSlot(slot)
        return typeof sessionId === 'string' && kept.has(draftKey(sessionId))
      })
      drafts.keepOnly([
        ...kept,
        ...others,
        ...drafts.keys().filter(isAKeptProfileSlot),
        ...drafts.paths.keys().filter(isAKeptProfileSlot),
        ...drafts.paths.recorded().filter(isAKeptProfileSlot),
      ])
    },
    { immediate: true },
  )
  return {
    async reopening(sessionId, gesture) {
      held.set(sessionId, (held.get(sessionId) ?? 0) + 1)
      let back = false
      try {
        back = await gesture()
        return back
      } finally {
        // ⚠️ **Parked BEFORE the hold lets go**, in the same tick, so no sweep can run between the
        // two and find the slot held by neither.
        if (!back && !open().some((each) => each.sessionId === sessionId)) untilOpen.add(sessionId)
        const left = (held.get(sessionId) ?? 1) - 1
        if (left === 0) held.delete(sessionId)
        else held.set(sessionId, left)
      }
    },
    holdRestored: holdUntilOpen,
    holdArchived: holdUntilOpen,
    stop,
  }
}

export function createDraftBook(): DraftBook {
  const drafts = reactive(new Map<string, string>())
  const paths = createAttachmentBook((key, text) =>
    book.write(key, appendDictation(book.read(key), text)),
  )
  const sending = shallowReactive(new Map<string, { run: Promise<void>; keepsDraft: boolean }>())
  const queued = shallowReactive(new Map<string, SavedDraft>())
  /** What the box holds once the person writes while its message is on its way, by its slot. */
  const onTheirWay = new Map<string, (now: string) => string>()
  /** First messages on their way to the conversation that opened for them, by its slot. */
  const starting = shallowReactive(new Map<string, FirstMessage>())
  /** Words sent past the box that are not accepted yet, oldest first. */
  const pastTheBox = shallowReactive(new Map<string, readonly { readonly text: string }[]>())

  const savedSlot = (key: string): SavedDraft => {
    const held = queued.get(key)
    const attached = paths.read(key)
    return {
      slot: key,
      text: held ? puttingItBack(held.text, book.read(key)) : book.read(key),
      attached,
    }
  }

  const book: DraftBook = {
    paths,
    read: (key) => drafts.get(key) ?? '',
    firstMessage: (key) => starting.get(key),

    awaitingSend: (key) => sending.get(key)?.keepsDraft === true,

    holdFor(key, settled) {
      const run = settled.then(() => void sending.delete(key))
      sending.set(key, { run, keepsDraft: true })
    },

    send(key, send, hideQueued = false) {
      const pending = sending.get(key)
      if (pending) {
        if (!hideQueued || pending.keepsDraft) return pending.run
        // A Queue pressed while an earlier Queue is being answered carries its own words (785):
        // they go once that one settles, if the box still holds them. A refused Queue puts its
        // words back beside them, so then nothing goes and the person presses again.
        const words = book.read(key)
        const after = (): Promise<void> | undefined =>
          book.read(key) === words ? book.send(key, send, true) : undefined
        return pending.run.then(after, after)
      }
      const run = sendDraft(key, send, hideQueued).finally(() => sending.delete(key))
      sending.set(key, { run, keepsDraft: !hideQueued })
      return run
    },

    async sendPastTheBox(key, text, send) {
      const sent = { text }
      pastTheBox.set(key, [...(pastTheBox.get(key) ?? []), sent])
      let accepted = false
      try {
        accepted = await send()
      } finally {
        const others = pastTheBox.get(key)!.filter((each) => each !== sent)
        if (others.length === 0) pastTheBox.delete(key)
        else pastTheBox.set(key, others)
        if (!accepted) handRefusedBack(book, key, text, [])
      }
    },

    sendFromPage: (key, start) =>
      book.send(
        key,
        () =>
          new Promise<boolean>((resolve, reject) => {
            const first = savedSlot(key)
            const at = Date.now()
            let slot: string | null = null
            start((sessionId) => {
              slot = draftKey(sessionId)
              starting.set(slot, { ...first, at })
              resolve(true)
            })
              .finally(() => slot !== null && starting.delete(slot))
              .then(resolve, reject)
          }),
      ),

    saved: () =>
      [
        ...new Set([
          ...drafts.keys(),
          ...paths.keys(),
          ...queued.keys(),
          ...starting.keys(),
          ...pastTheBox.keys(),
        ]),
      ].map((key) => {
        const inTheBox = savedSlot(key)
        const sent = pastTheBox.get(key) ?? []
        const now = {
          ...inTheBox,
          text: sent.reduce((words, { text }) => joiningTheBox(words, text), inTheBox.text),
        }
        const first = starting.get(key)
        return first === undefined
          ? now
          : {
              ...now,
              text: puttingItBack(first.text, now.text),
              attached: [...first.attached, ...now.attached],
            }
      }),

    write: (key, words) => {
      const text = onTheirWay.get(key)?.(words) ?? words
      // An empty draft is the absence of one. Storing '' would leave a slot behind for every
      // conversation ever typed in, and make `keys()` a poor answer to "what is unsent".
      if (text === '') drafts.delete(key)
      else drafts.set(key, text)
    },

    keepOnly: (live) => {
      const keep = new Set(live)
      for (const key of [...drafts.keys()]) {
        if (!keep.has(key)) drafts.delete(key)
      }
      // ⛔ **One call, both books.** See {@link DraftBook.paths}: pruned separately they would
      // eventually disagree about which conversations exist, and the survivor would be a ghost.
      paths.keepOnly(keep)
    },

    keys: () => [...drafts.keys()],

    restore: (key, text, attachments) => {
      // Only if the box is still empty: the person may have started typing before a saved draft
      // came back, and overwriting live typing is the bug 019 exists to prevent. A refused send
      // goes through {@link handRefusedBack}, whose words join the typing instead.
      if ((drafts.get(key) ?? '') === '') {
        if (text !== '') drafts.set(key, text)
      }
      // The same question, asked separately — see {@link DraftBook.restore}.
      if (attachments.length === 0) return 0
      // ⛔ **MERGED, not chosen between** (236 §5, from `227` LOW 3). This used to write the
      // returned paths only when the slot was empty, which kept the newer edit — correctly — and
      // then lost the refused message's attachments entirely, with nothing said. ⚠️ Both facts are
      // true at once and can both be honoured: what is staged now stays exactly where it is, and
      // the paths that came back join it.
      const now = paths.read(key)
      const { staged, didNotFit } = withTheseToo(now, attachments)
      if (staged.length !== now.length) paths.write(key, staged)
      return didNotFit
    },
  }
  return book

  /**
   * Sends what the box holds. A queued message leaves the box at once; any other stays in sight
   * until it is accepted or the person writes on. One that left comes back if it is refused.
   */
  async function sendDraft(
    key: string,
    send: () => Promise<boolean>,
    leavesAtOnce: boolean,
  ): Promise<void> {
    const text = book.read(key)
    const attached = paths.read(key)
    const left: { reveal?: (accepted: boolean) => void } = {}
    const leave = (): void => {
      onTheirWay.delete(key)
      queued.set(key, { slot: key, text, attached })
      left.reveal = paths.hideSubmitted(key, attached)
    }
    if (leavesAtOnce) {
      leave()
      book.write(key, '')
    } else {
      onTheirWay.set(key, (now) => {
        const rest = restOnceItLeft(text, now)
        if (rest === null) return now
        leave()
        return rest
      })
    }
    const handing = paths.handing(key)
    const refusal = handing.refusal
    let accepted = false
    try {
      accepted = await send()
    } finally {
      onTheirWay.delete(key)
      const retained = savedSlot(key)
      queued.delete(key)
      if (!accepted) {
        if (left.reveal) book.write(key, retained.text)
      } else {
        if (!left.reveal) {
          book.write(key, withoutTheSent(book.read(key), text))
          left.reveal = paths.hideSubmitted(key, attached)
        }
        if (handing.refusal === refusal) handing.refuse(null)
      }
      left.reveal?.(accepted)
    }
  }
}

/**
 * 🔴 **D-010 · *Put it back* APPENDS, and never replaces** (plan §3.4, design notes §3). ⛔ It set
 * the draft to the returned words, which was harmless while one message could wait: several may
 * now, so putting a second back would have erased the first — and either would erase what the
 * person had started typing. ⚑ After a blank line, so the two messages stay two paragraphs.
 */
export function puttingItBack(draft: string, text: string): string {
  if (text === '') return draft
  return draft.trim() === '' ? text : `${draft.replace(/\s+$/, '')}\n\n${text}`
}

/**
 * A refused message's words, handed back into a box: they join what is there
 * ({@link puttingItBack}), unless the box already holds that whole message.
 */
export function joiningTheBox(draft: string, text: string): string {
  const message = text.trim()
  if (message !== '' && `\n\n${draft.trim()}\n\n`.includes(`\n\n${message}\n\n`)) return draft
  return puttingItBack(draft, text)
}

/**
 * Whether a launch attempt that just ended should hand the message back to the box.
 *
 * Only on the falling edge of a failed launch, and only when something was tried. The words join
 * any text typed since ({@link joiningTheBox}). The launcher and the start-as-agent sheet both
 * follow this one rule, so it lives here rather than in either component.
 */
export function shouldRestoreDraft(input: {
  busy: boolean
  wasBusy: boolean
  error: string | null
  lastTried: string
}): boolean {
  return input.wasBusy && !input.busy && input.error !== null && input.lastTried !== ''
}

/**
 * Hand a refused message back to its slot: its words join what was typed since
 * ({@link joiningTheBox}), and its paths join what is staged. Returns how many paths did not fit.
 */
export function handRefusedBack(
  book: DraftBook,
  key: string,
  text: string,
  attachments: readonly HandedPath[],
): number {
  book.write(key, joiningTheBox(book.read(key), text))
  return book.restore(key, '', attachments)
}

/**
 * ⚑ **D-010 · and its files JOIN what is staged** — `restore`'s own rule (236 §5): what is staged
 * stays, the returned paths join it, one already there is not added twice, and the ceiling binds —
 * with how many did not fit returned, so the composer can say so ({@link attachmentsNotRestored}).
 */
export function withTheseToo(
  staged: readonly HandedPath[],
  handed: readonly HandedPath[],
): { readonly staged: HandedPath[]; readonly didNotFit: number } {
  const merged = [...staged]
  let didNotFit = 0
  for (const one of handed) {
    if (merged.some((each) => each.path === one.path)) continue
    if (merged.length >= MAX_HANDED_PATHS) {
      didNotFit += 1
      continue
    }
    merged.push(one)
  }
  return { staged: merged, didNotFit }
}

/** How many letters two texts share from their beginning. */
function sharedStart(one: string, other: string): number {
  let at = 0
  while (at < one.length && one[at] === other[at]) at += 1
  return at
}

/**
 * What was written into a sent message since: after it, before it or in its midst. Null when the
 * message itself was changed. The space a phone's keyboard puts behind a word is not part of it.
 */
function writtenInto(sent: string, draft: string): string | null {
  const words = sent.trimEnd()
  const at = sharedStart(words, draft)
  if (at === words.length) return draft.slice(at)
  const rest = words.slice(at)
  const held = draft.trimEnd()
  const end = held.length - rest.length
  return end >= at && held.endsWith(rest) ? held.slice(at, end) : null
}

/**
 * What stays in the box when the sent message leaves it: the words written since, or all of it once
 * the message was deleted or typed over. Null while the message still stands there, corrected or
 * not. Less than half of it left counts as gone, since new words can begin like the old ones.
 */
function restOnceItLeft(sent: string, draft: string): string | null {
  const added = writtenInto(sent, draft)
  if (added !== null) return added.trimStart() || null
  const words = sent.trimEnd()
  const start = sharedStart(words, draft)
  const backwards = (text: string): string => [...text].reverse().join('')
  const end = sharedStart(backwards(words.slice(start)), backwards(draft.slice(start).trimEnd()))
  return (start + end) * 2 < words.length ? draft : null
}

/** What the box holds once `sent` went: words written since stay, and it does not. */
export function withoutTheSent(draft: string, sent: string): string {
  return writtenInto(sent, draft)?.trimStart() ?? draft
}

/**
 * What the box holds once `sent` went, wherever it stands: words not sent may stand above it when
 * several were on their way.
 */
export function takenOutOfTheBox(draft: string, sent: string): string {
  const paragraphs = `\n\n${draft}\n\n`
  const message = `\n\n${sent.trim()}\n\n`
  const at = paragraphs.indexOf(message)
  if (at === -1) return withoutTheSent(draft, sent)
  return puttingItBack(paragraphs.slice(0, at).trim(), paragraphs.slice(at + message.length).trim())
}
