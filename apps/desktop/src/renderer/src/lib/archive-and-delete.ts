import type {
  ArchiveOutcome,
  DeleteOutcome,
  DeletePart,
  DeleteVerdict,
} from '../../../shared/conversation-archive'
import type { RuntimeBridge } from '../../../shared/runtime-ipc'
import {
  assistantDraftSlot,
  goalDraftSlot,
  takenOutDraftSlot,
  writtenDraftSlot,
} from '../../../shared/saved-drafts'
import { draftKey, type DraftBook } from './drafts'
import type { ResolveMessageLink } from './message-links'
import { askOr } from './read-or-null'
import { readableError } from './session-record'

/**
 * Archiving, restoring and deleting a conversation, as the window asks main for them.
 *
 * Archive is the everyday action. Delete is a person's alone: main lists the parts first, the
 * person ticks them, and only the ticked ones are sent. The rules live here so a test can reach
 * them without mounting the screen.
 */

/** The four calls this file makes. */
export type ArchiveBridge = Pick<
  RuntimeBridge,
  'archiveConversation' | 'restoreConversation' | 'checkDeleteConversation' | 'deleteConversation'
>

const notDone = (cause: unknown) => ({ done: false as const, refusal: readableError(cause) })

/** Archive one conversation and the helpers below it. A call that threw reads as a refusal. */
export function archiveConversation(
  bridge: Pick<ArchiveBridge, 'archiveConversation'>,
  sessionId: string,
): Promise<ArchiveOutcome> {
  return askOr(() => bridge.archiveConversation({ sessionId }), notDone)
}

/** Bring an archived conversation and its archived tree back. */
export function restoreConversation(
  bridge: Pick<ArchiveBridge, 'restoreConversation'>,
  sessionId: string,
): Promise<ArchiveOutcome> {
  return askOr(() => bridge.restoreConversation({ sessionId }), notDone)
}

/** Read what a delete would remove. A call that threw reads as a refusal. */
export function checkDelete(bridge: ArchiveBridge, sessionId: string): Promise<DeleteVerdict> {
  return askOr<DeleteVerdict>(
    () => bridge.checkDeleteConversation({ sessionId }),
    (cause) => ({ ok: false, refusal: readableError(cause) }),
  )
}

/** Delete the ticked parts, and nothing else. */
export function deleteTicked(
  bridge: ArchiveBridge,
  sessionId: string,
  parts: readonly DeletePart[],
  ticked: ReadonlySet<string>,
): Promise<DeleteOutcome> {
  return askOr(
    () => bridge.deleteConversation({ sessionId, parts: partsToSend(parts, ticked) }),
    notDone,
  )
}

/**
 * The parts ticked when the list opens: the records and each conversation's files. A memory note
 * may hold something the person still wants, so it waits for their own tick.
 */
export function tickedAtFirst(parts: readonly DeletePart[]): string[] {
  return parts.filter((part) => part.kind !== 'memory-note').map((part) => part.id)
}

/**
 * The ids a delete sends: each part main listed that is ticked, in main's order. A fresh array of
 * strings, so nothing unticked and nothing main did not list can ride along.
 */
export function partsToSend(parts: readonly DeletePart[], ticked: ReadonlySet<string>): string[] {
  return parts.filter((part) => ticked.has(part.id)).map((part) => part.id)
}

/** Whether a refusal names Archive as the way out, so the dialog can offer it. */
export function pointsToArchive(refusal: string): boolean {
  return /\barchive\b/i.test(refusal)
}

/** Said when main's own list does not mention the recovery copies. */
export const RECOVERY_COPIES_STAY =
  'Recovery copies of this workspace keep it until they are replaced.'

const ABOUT_RECOVERY_COPIES = /recovery cop/i

/**
 * What a delete cannot remove, with the recovery copies first and on their own: main's sentence
 * where it has one, and one true line where it has none.
 */
export function whatItCannotRemove(cannot: readonly string[]): {
  recoveryCopies: readonly string[]
  rest: readonly string[]
} {
  const recoveryCopies = cannot.filter((line) => ABOUT_RECOVERY_COPIES.test(line))
  return {
    recoveryCopies: recoveryCopies.length > 0 ? recoveryCopies : [RECOVERY_COPIES_STAY],
    rest: cannot.filter((line) => !ABOUT_RECOVERY_COPIES.test(line)),
  }
}

/** The conversation a check was about, then the helpers below it. */
export function theTreeOf(verdict: Extract<DeleteVerdict, { ok: true }>): string[] {
  return [verdict.conversation, ...verdict.helpers.map((helper) => helper.conversation)]
}

/** Whether a delete took the records: only then are the conversations gone from the window. */
export function recordsWent(outcome: DeleteOutcome): boolean {
  return outcome.done && outcome.removed.includes('records')
}

/** What a part is called in the list of what went. */
export function partsSaid(
  parts: readonly DeletePart[],
  removed: readonly string[],
): readonly string[] {
  return removed.map((id) => parts.find((part) => part.id === id)?.says ?? id)
}

/** What the window is looking at: a named place, or the conversation picked when it is null. */
export interface Looking {
  readonly place: string | null
  readonly activeId: string | null
}

/**
 * Where the window looks once conversations left it (archived, or deleted). A view of one of them
 * closes as a view closes when its conversation stops existing: onto the newest conversation this
 * window still holds, or the launcher when there is none. Any other view stays as it is.
 */
export function lookingAfterTheyLeft(
  looking: Looking,
  gone: readonly string[],
  held: readonly string[],
  launcher: string,
): Looking {
  if (looking.activeId === null || !gone.includes(looking.activeId)) return looking
  const next = held.filter((sessionId) => !gone.includes(sessionId)).at(-1) ?? null
  return {
    activeId: next,
    place: looking.place === null && next === null ? launcher : looking.place,
  }
}

/**
 * The conversations the host's list stopped naming between two of its answers that this window does
 * not run: each was archived or deleted from somewhere else. Empty when the list was not answered
 * before or now. Both lists are the host's own, read after it said the conversations moved.
 */
export function leftTheListsFromElsewhere(
  listedBefore: ReadonlySet<string> | null,
  listedNow: readonly string[] | null,
  runningHere: readonly string[],
): string[] {
  if (listedBefore === null || listedNow === null) return []
  const now = new Set(listedNow)
  const running = new Set(runningHere)
  return [...listedBefore].filter((sessionId) => !now.has(sessionId) && !running.has(sessionId))
}

/**
 * The host's word on conversations the list does not name, asked once each: a delete takes their
 * words, and an archive of one that just left closes its view and keeps them.
 */
export async function sayWhatBecameOfThem(
  asked: readonly string[],
  justLeft: readonly string[],
  resolveMessageLink: ResolveMessageLink,
  stillHere: (sessionId: string) => boolean,
  tell: {
    readonly deletedHere: (conversations: readonly string[]) => void
    readonly archivedHere: (conversations: readonly string[]) => void
  },
): Promise<void> {
  const answers = await Promise.all(
    asked.map((sessionId) =>
      resolveMessageLink(`brocrew://conversation/${encodeURIComponent(sessionId)}`).catch(
        () => null,
      ),
    ),
  )
  const deleted: string[] = []
  const archived: string[] = []
  asked.forEach((sessionId, at) => {
    // Asked again once the host has answered: it may have come back meanwhile.
    if (stillHere(sessionId)) return
    if (answers[at]?.state === 'deleted') deleted.push(sessionId)
    else if (justLeft.includes(sessionId)) archived.push(sessionId)
  })
  if (deleted.length > 0) tell.deletedHere(deleted)
  if (archived.length > 0) tell.archivedHere(archived)
}

/** Drop the window's unsent words, attached paths and recordings for conversations that no longer exist. */
export function dropTheirDrafts(drafts: DraftBook, gone: readonly string[]): void {
  for (const sessionId of gone) {
    const slot = draftKey(sessionId)
    for (const each of [
      slot,
      goalDraftSlot(sessionId),
      assistantDraftSlot(sessionId),
      writtenDraftSlot(sessionId),
      takenOutDraftSlot(sessionId),
    ])
      drafts.write(each, '')
    drafts.paths.write(slot, [])
    for (const spokenInto of [slot, assistantDraftSlot(sessionId)])
      drafts.paths.handing(spokenInto).recording.discard()
  }
}
