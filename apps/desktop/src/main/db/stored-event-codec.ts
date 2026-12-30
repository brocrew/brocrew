import type { EventRow, PersistedEvent } from './ledger-row-types'
import type { SkipNote } from '../../shared/rows-unread'
import { MAILBOX_KINDS } from '../../shared/conversation-events'
import type {
  MailboxKind,
  TheQuestionItAsks,
  TranscriptEvent,
} from '../../shared/conversation-events'
import type { TurnAuthorship } from '../../shared/human-answer-contracts'
import type { HandedPath } from '../../shared/attachment-contracts'
import { WORDS_CAP } from '../../shared/last-exchange'
import { boundRaw, boundRecall, storedQuestionsParsed } from '@brobot2/runtime'
import {
  MEMORY_NOTES_PER_EVENT,
  MEMORY_NOTE_TEXT_CAP,
  TURN_AUTHORSHIP_KEYS,
} from '../../shared/runtime-ipc'
import { MAX_HANDED_PATHS } from '../../shared/text-budgets'

type StoredRowSkip = (ordinal: number, cause?: string) => void

export function toPersistedEvents(
  rows: EventRow[],
  noteSkip?: StoredRowSkip,
  /** Top-level keys a read leaves out (what SQL's json_remove did). */
  without: readonly string[] = [],
): PersistedEvent[] {
  return rows.flatMap((row) => {
    const read = persistedEventFrom(row, noteSkip, without)
    return read === undefined ? [] : [read]
  })
}

export function* persistedEventsFrom(
  rows: Iterable<EventRow>,
  noteSkip?: SkipNote,
  without: readonly string[] = [],
): IterableIterator<PersistedEvent> {
  for (const row of rows) {
    const read = persistedEventFrom(row, noteSkip, without)
    if (read !== undefined) yield read
  }
}

function persistedEventFrom(
  row: EventRow,
  noteSkip: StoredRowSkip | undefined,
  without: readonly string[],
): PersistedEvent | undefined {
  try {
    return {
      ordinal: row.ordinal,
      at: row.created_at,
      event: boundStoredEvent(withoutKeys(JSON.parse(row.payload), without) as TranscriptEvent),
    }
  } catch (error) {
    const because = error instanceof Error ? error.message : String(error)
    console.warn(
      `session ledger: ordinal ${row.ordinal} could not be read and was skipped (${because})`,
    )
    noteSkip?.(row.ordinal, because)
    return undefined
  }
}

/** A parsed object without the named top-level keys; any other JSON value as it is. */
function withoutKeys(parsed: unknown, without: readonly string[]): unknown {
  if (
    without.length === 0 ||
    parsed === null ||
    typeof parsed !== 'object' ||
    Array.isArray(parsed)
  )
    return parsed
  const kept = parsed as Record<string, unknown>
  for (const key of without) delete kept[key]
  return kept
}

export function noteUnreadRow(
  sessionId: string,
  ordinal: number,
  noteSkip: ((ordinal: number, cause?: string) => void) | undefined,
  because = 'is not JSON',
): void {
  console.warn(
    `session ledger: ${sessionId} ordinal ${String(ordinal)} ${because} and was skipped by a guarded read`,
  )
  noteSkip?.(ordinal, because)
}

/**
 * Sizes only, so one row can't hang a read or the window: a bundle's rows and rows from before a cap
 * reach the store uncut. Released builds also stored question options as plain strings.
 */
export function boundStoredEvent(event: TranscriptEvent): TranscriptEvent {
  if (event.type === 'turn' && event.providerFailure !== undefined) {
    const { providerFailure, ...rest } = event
    if (
      event.state !== 'failed' ||
      providerFailure === null ||
      typeof providerFailure.message !== 'string' ||
      providerFailure.message.trim() === ''
    )
      return rest
    const { message, code } = providerFailure
    // Bound the second copy. The existing diagnostic row still carries the words in full.
    const bounded =
      message.length > WORDS_CAP
        ? `${message.slice(0, WORDS_CAP - 1).replace(/[\uD800-\uDBFF]$/, '')}…`
        : message
    return {
      ...rest,
      providerFailure: { message: bounded, ...(isAStoredId(code) ? { code } : {}) },
    }
  }
  if (event.type === 'user_input_request') {
    return { ...event, questions: [...storedQuestionsParsed(event.questions)] }
  }
  if (
    (event.type === 'user_turn' ||
      event.type === 'message_queued' ||
      event.type === 'message_unqueued') &&
    event.attachments !== undefined
  ) {
    const kept = boundHandedPaths(event.attachments)
    if (kept.length > 0) return { ...event, attachments: kept }
    const { attachments: _dropped, ...rest } = event
    void _dropped
    return rest as TranscriptEvent
  }
  if (event.type === 'memory_note') {
    const notes = event.notes
      .slice(0, MEMORY_NOTES_PER_EVENT)
      .map((note) =>
        note.text !== undefined && note.text.length > MEMORY_NOTE_TEXT_CAP
          ? { ...note, text: note.text.slice(0, MEMORY_NOTE_TEXT_CAP), truncated: true }
          : note,
      )
    const dropped = (event.dropped ?? 0) + event.notes.length - notes.length
    return { ...event, notes, ...(dropped > 0 ? { dropped } : {}) }
  }
  if (event.type === 'memory_recall') {
    const bound = boundRecall(event.entries, event.threadIds ?? [])
    const dropped = (event.dropped ?? 0) + bound.dropped
    const threadsDropped = (event.threadsDropped ?? 0) + bound.threadsDropped
    return {
      ...event,
      entries: bound.entries,
      ...(event.threadIds === undefined ? {} : { threadIds: bound.threadIds }),
      ...(dropped > 0 ? { dropped } : {}),
      ...(threadsDropped > 0 ? { threadsDropped } : {}),
    }
  }
  if (event.type !== 'unknown') return event
  const bounded = boundRaw(event.raw, event.label)
  return bounded === event.raw ? event : { ...event, raw: bounded }
}

export function authorshipStoredOn(payload: string | null): TurnAuthorship {
  const stored = aStoredObject(payload)
  if (stored === null) return {}
  const carried: Record<string, unknown> = {}
  for (const key of TURN_AUTHORSHIP_KEYS) {
    if (stored[key] !== undefined) carried[key] = stored[key]
  }
  return carried as TurnAuthorship
}

export function attachmentsStoredOn(payload: string | null): { attachments?: HandedPath[] } {
  const attachments = aStoredObject(payload)?.attachments
  return attachments === undefined ? {} : { attachments: attachments as HandedPath[] }
}

export function isMailboxKind(kind: unknown): kind is MailboxKind {
  return typeof kind === 'string' && (MAILBOX_KINDS as readonly string[]).includes(kind)
}

export function theQuestionItAsks(stored: unknown): { readonly asks: TheQuestionItAsks } | null {
  if (typeof stored !== 'object' || stored === null) return null
  const { asker, requestId, originalOpening } = stored as Record<string, unknown>
  if (typeof asker !== 'string' || asker.length === 0) return null
  if (typeof requestId !== 'string' || requestId.length === 0) return null
  return {
    asks: {
      asker,
      requestId,
      ...(typeof originalOpening === 'string' ? { originalOpening } : {}),
    },
  }
}

export function providerFailureHolderStoredOn(
  kind: unknown,
  notice: unknown,
  holder: unknown,
): string | undefined {
  return kind === 'notice' && notice === 'a-provider-turn-failed' && isAStoredId(holder)
    ? holder
    : undefined
}

export function aStoredObject(payload: string | null): Record<string, unknown> | null {
  if (payload === null) return null
  let stored: unknown
  try {
    stored = JSON.parse(payload)
  } catch {
    return null
  }
  return typeof stored === 'object' && stored !== null ? (stored as Record<string, unknown>) : null
}

function boundHandedPaths(attachments: unknown): HandedPath[] {
  return (Array.isArray(attachments) ? attachments : [])
    .filter(
      (each): each is HandedPath =>
        typeof each?.path === 'string' &&
        each.path.length > 0 &&
        each.path.length <= MAX_STORED_PATH_CHARS &&
        (each.kind === 'file' || each.kind === 'directory'),
    )
    .slice(0, MAX_HANDED_PATHS)
    .map((each) => ({
      path: each.path,
      kind: each.kind,
      outsideCwd: each.outsideCwd === true,
      ...(each.kind === 'directory' && typeof each.copyNote === 'string'
        ? { copyNote: each.copyNote.slice(0, WORDS_CAP) }
        : {}),
    }))
}

export function isAStoredId(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= MAX_STORED_ID_CHARS
}

const MAX_STORED_PATH_CHARS = 4096

const MAX_STORED_ID_CHARS = 200
