import type { HandedPath, PastedImage } from '../shared/attachment-contracts'
import { isAbsolute } from 'node:path'
import { hasControlCharacter } from '../shared/runtime-ipc'
import type { LedgerWalk } from '../shared/question-contracts'
import {
  cardOfSlot,
  conversationOfSlot,
  type SavedDraft,
  type SavedDrafts,
} from '../shared/saved-drafts'
import { classifyHandedPath } from './runtime/handed-path'
import { MAX_HANDED_PATHS, MAX_PATH_CHARS } from '../shared/text-budgets'

/**
 * Parses the kept draft book and restores it for the window. The book is treated as
 * untrusted: anything not recognised is dropped. The only filesystem question asked
 * is classifyHandedPath's.
 */

/**
 * Per-path budget for the "is it gone?" check; a path that does not answer in time is
 * restored unmarked (the send re-checks via recheckHandedPaths). Checks run one at a
 * time and stop after the first timeout, because an abandoned stat keeps a libuv
 * threadpool worker until it returns.
 */
const STILL_THERE_WITHIN_MS = 1_000

/**
 * Budget for all path checks together, kept under the window's SAVED_DRAFTS_WITHIN_MS
 * (3 s) so the drafts usually arrive before it draws; once spent, the remaining paths
 * are restored unmarked.
 */
const RESTORE_WITHIN_MS = 1_500

function pastedFrom(raw: unknown): PastedImage | undefined {
  if (typeof raw !== 'object' || raw === null) return undefined
  const { width, height, bytes } = raw as Record<string, unknown>
  const measure = (value: unknown): value is number =>
    typeof value === 'number' && Number.isFinite(value) && value > 0
  return measure(width) && measure(height) && measure(bytes) ? { width, height, bytes } : undefined
}

/**
 * One attached path: absolute, at most MAX_PATH_CHARS, with a kind and outsideCwd.
 * `missing` is not carried over; restoreSavedDrafts sets it afresh.
 */
function handedFrom(raw: unknown): HandedPath | null {
  if (typeof raw !== 'object' || raw === null) return null
  const { path, kind, outsideCwd, pasted } = raw as Record<string, unknown>
  if (typeof path !== 'string' || path === '' || path.length > MAX_PATH_CHARS) return null
  if (!isAbsolute(path)) return null
  if (kind !== 'file' && kind !== 'directory') return null
  if (typeof outsideCwd !== 'boolean') return null
  const image = pastedFrom(pasted)
  return { path, kind, outsideCwd, ...(image === undefined ? {} : { pasted: image }) }
}

/**
 * Parse a draft book from storage or from a window's save. Entries it cannot read, empty
 * drafts and repeated slots are dropped (the first kept one wins); at most MAX_HANDED_PATHS
 * paths are kept per slot.
 */
export function savedDraftsFrom(raw: unknown): SavedDrafts {
  const listed =
    typeof raw === 'object' && raw !== null ? (raw as Record<string, unknown>)['drafts'] : undefined
  if (!Array.isArray(listed)) return { drafts: [] }
  const seen = new Set<string>()
  const drafts: SavedDraft[] = []
  for (const each of listed) {
    if (typeof each !== 'object' || each === null) continue
    const { slot, text, attached } = each as Record<string, unknown>
    if (typeof slot !== 'string' || hasControlCharacter(slot)) continue
    if (conversationOfSlot(slot) === undefined || seen.has(slot)) continue
    if (typeof text !== 'string') continue
    const paths = (Array.isArray(attached) ? attached : [])
      .map(handedFrom)
      .filter((one): one is HandedPath => one !== null)
      .slice(0, MAX_HANDED_PATHS)
    if (text === '' && paths.length === 0) continue
    seen.add(slot)
    drafts.push({ slot, text, attached: paths })
  }
  return { drafts }
}

/**
 * Uses classifyHandedPath's `gone`, so a restored chip's missing mark matches the
 * send's refusal.
 */
async function goneByTheClassifier(path: string): Promise<boolean> {
  const verdict = await classifyHandedPath(path, '')
  return 'refusal' in verdict && verdict.gone
}

/** `isGone`'s answer, or `null` when it did not come within `withinMs`: not known, so not marked. */
async function goneWithin(
  isGone: (path: string) => Promise<boolean>,
  path: string,
  withinMs: number,
): Promise<boolean | null> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const late = new Promise<null>((resolve) => {
    timer = setTimeout(() => resolve(null), withinMs)
  })
  try {
    return await Promise.race([isGone(path), late])
  } finally {
    clearTimeout(timer)
  }
}

/** The ids a read lists as open, or `null` when it could not read everything: then none is over. */
export function wholeOpenRequests(
  walk: Pick<LedgerWalk<{ requestId: string }>, 'rows' | 'rowsUnread' | 'ledgersSkipped'>,
): ReadonlySet<string> | null {
  if (walk.rowsUnread > 0 || (walk.ledgersSkipped ?? 0) > 0) return null
  return new Set(walk.rows.map((row) => row.requestId))
}

export interface RestoreSavedDraftsDeps {
  /** Whether this app has a record of the conversation — a slot for one it has not is DROPPED. */
  exists: (sessionId: string) => boolean
  /**
   * Which of these requests are still open, an archived asker's among them, or `null` when that
   * cannot be said: a card's words are dropped only for a request this leaves out
   * ({@link wholeOpenRequests}). This read is only for retiring slots on disk.
   */
  openRequests?: (
    requests: readonly string[],
  ) => ReadonlySet<string> | null | Promise<ReadonlySet<string> | null>
  /** Takes the card slots of requests that are over out of what is kept. */
  drop?: (slots: string[]) => void
  isGone?: (path: string) => Promise<boolean>
  stillThereWithinMs?: number
  restoreWithinMs?: number
  /** The clock the overall bound is read from. */
  now?: () => number
}

/**
 * Restore drafts for the window and mark paths found gone within the check budgets. A card's words
 * can be restored before the worker knows whether its request is over. Only the worker's complete
 * answer lets main retire those slots on disk.
 */
export async function restoreSavedDrafts(
  raw: unknown,
  deps: RestoreSavedDraftsDeps,
): Promise<SavedDrafts> {
  const isGone = deps.isGone ?? goneByTheClassifier
  const withinMs = deps.stillThereWithinMs ?? STILL_THERE_WITHIN_MS
  const now = deps.now ?? Date.now
  const until = now() + (deps.restoreWithinMs ?? RESTORE_WITHIN_MS)
  const listed = savedDraftsFrom(raw).drafts
  const cards = listed.flatMap(({ slot }) => {
    const card = cardOfSlot(slot)
    return card === null ? [] : [{ slot, request: card.request }]
  })
  if (cards.length > 0) {
    const retireOverCards = async (): Promise<void> => {
      const open = await deps.openRequests?.(cards.map(({ request }) => request))
      if (open == null) return
      const over = cards.filter(({ request }) => !open.has(request)).map(({ slot }) => slot)
      if (over.length > 0) deps.drop?.(over)
    }
    void retireOverCards().catch(() => {
      // A failed read cannot say that a request is over.
    })
  }
  const kept = listed.filter(({ slot }) => {
    const conversation = conversationOfSlot(slot)
    return conversation === null || (conversation !== undefined && deps.exists(conversation))
  })
  let stalled = false
  const drafts: SavedDraft[] = []
  for (const draft of kept) {
    const attached: HandedPath[] = []
    for (const handed of draft.attached) {
      const left = until - now()
      const gone =
        stalled || left <= 0
          ? null
          : await goneWithin(isGone, handed.path, Math.min(withinMs, left))
      if (gone === null) stalled = true
      attached.push(gone === true ? { ...handed, missing: true as const } : handed)
    }
    drafts.push({ ...draft, attached })
  }
  return { drafts }
}
