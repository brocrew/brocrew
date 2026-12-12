import { createHash } from 'node:crypto'
import { libraryKind } from '../../shared/files-library'
import { senderOf } from '../../shared/last-exchange'
import { pathTail } from '../../shared/path-tail'
import type { UserTurnEvent } from '../../shared/human-answer-contracts'
import { theMessagesOf } from '../../shared/runtime-ipc'
import { isPastedImage, pastedImageLabel } from '../../shared/pasted-images'
import { MAX_PATH_CHARS } from '../../shared/text-budgets'

/** One keep as the Files library reads it: a `work_resource` row, or a file a person attached. */
export type Resource = {
  id: string
  work_id: string
  role: 'made' | 'input'
  title: string | null
  name: string
  sha256: string
  bytes: number
  added_by_session_id: string | null
  created_at: number
  /** Only on an attached file: where it sits, as nothing of it was kept. */
  path?: string
}
/** A file group as the newest-first stream counts it. */
export type StreamRow = {
  id: string
  sha256: string
  created_at: number
  matching: number
  documents: number
  images: number
  made: number
  input: number
  unreadable: number
  resource?: Resource
}
type Iterate = <T>(sql: string, ...bindings: unknown[]) => Iterable<T>
type Said = { attribution?: unknown; attachments?: unknown }

// Messages in each conversation's active generation that attached something, placed on the
// conversation's first task (its address). The conversations lead, so each one is a seek on the
// kind index; only the attachments and who wrote each message leave the database.
const ATTACHED_SQL = `WITH first AS (
    SELECT owner_session_id AS session, id AS piece, min(rowid) FROM work GROUP BY owner_session_id
    HAVING @selected IS NULL OR piece IN (SELECT value FROM json_each(@selected))
  )
  SELECT e.rowid AS at, f.piece, e.created_at,
    json_extract(e.payload, '$.attribution') AS attribution,
    json_extract(e.payload, '$.attachments') AS attachments,
    CASE WHEN json_type(e.payload, '$.parts') = 'array' THEN (
      SELECT json_group_array(json_object('attribution', p.value ->> '$.attribution',
        'attachments', p.value -> '$.attachments'))
      FROM json_each(e.payload, '$.parts') p
    ) END AS parts
  FROM first f CROSS JOIN events e INDEXED BY events_kind_owner_idx ON e.type = 'user_turn'
    AND e.session_id = f.session
    AND e.generation = coalesce((SELECT active FROM derived_generation WHERE session_id = f.session), 0)
  WHERE instr(e.payload, '"attachments"') > 0 AND json_valid(e.payload)`

const personWrote = (said: Said): boolean =>
  senderOf(
    typeof said.attribution === 'string'
      ? { attribution: said.attribution as 'provider_transcript' | 'app_authored' }
      : {},
  ).is === 'a-person'

function filesIn(attachments: unknown): string[] {
  const list: unknown = typeof attachments === 'string' ? JSON.parse(attachments) : attachments
  if (!Array.isArray(list)) return []
  return list.flatMap((one: { path?: unknown; kind?: unknown }) =>
    one?.kind === 'file' &&
    typeof one.path === 'string' &&
    one.path.length > 0 &&
    one.path.length <= MAX_PATH_CHARS
      ? [one.path]
      : [],
  )
}

/** Whether a turn carries a file a person attached, which the Files library then lists. */
export const aPersonAttachedAFile = (turn: UserTurnEvent): boolean =>
  theMessagesOf(turn).some((said) => personWrote(said) && filesIn(said.attachments).length > 0)

/**
 * Every file a person attached on the given pieces (all pieces when `selected` is null), one row
 * per attaching. Folders are left out. Nothing is read from the files themselves.
 */
export function attachedFiles(iterate: Iterate, selected: ReadonlySet<string> | null): Resource[] {
  const rows: Resource[] = []
  for (const turn of iterate<{
    at: number
    piece: string
    created_at: number
    attribution: string | null
    attachments: string | null
    parts: string | null
  }>(ATTACHED_SQL, { selected: selected === null ? null : JSON.stringify([...selected]) })) {
    // A turn that delivered several messages names its authors on each part, never on the turn.
    const messages: Said[] = turn.parts === null ? [turn] : JSON.parse(turn.parts)
    const paths = messages.filter(personWrote).flatMap((said) => filesIn(said.attachments))
    paths.forEach((path, index) => {
      const name = pathTail(path) || path
      rows.push({
        id: `attached:${turn.at}:${index}`,
        work_id: turn.piece,
        role: 'input',
        title: isPastedImage(path) ? pastedImageLabel(undefined) : name,
        name,
        // Keyed by its path, the one thing known about it, so attaching it again adds a keep.
        sha256: createHash('sha256').update(path).digest('hex'),
        bytes: 0,
        added_by_session_id: null,
        created_at: turn.created_at,
        path,
      })
    })
  }
  return rows
}

const newer = (a: StreamRow, b: StreamRow): boolean =>
  a.created_at > b.created_at || (a.created_at === b.created_at && a.sha256 < b.sha256)

/** Attached files grouped as the stream groups kept ones, newest first. */
export function attachedGroups(rows: readonly Resource[]): StreamRow[] {
  const groups = new Map<string, StreamRow>()
  for (const row of rows) {
    const group = groups.get(row.sha256)
    if (group !== undefined) {
      group.matching++
      if (row.created_at > group.created_at) {
        group.created_at = row.created_at
        group.resource = row
        group.id = row.id
      }
      continue
    }
    const kind = libraryKind(row.name)
    groups.set(row.sha256, {
      id: row.id,
      sha256: row.sha256,
      created_at: row.created_at,
      matching: 1,
      documents: kind === 'documents' ? 1 : 0,
      images: kind === 'images' ? 1 : 0,
      made: 0,
      input: 1,
      unreadable: 0,
      resource: row,
    })
  }
  return [...groups.values()].sort((a, b) => (newer(a, b) ? -1 : newer(b, a) ? 1 : 0))
}

/** The kept stream with the attached groups placed in its newest-first order. */
export function* withAttached(
  stored: Iterator<StreamRow>,
  attached: readonly StreamRow[],
): Generator<StreamRow> {
  let next = stored.next()
  let index = 0
  try {
    for (;;) {
      const extra = attached[index]
      if (extra !== undefined && (next.done === true || newer(extra, next.value))) {
        index++
        yield extra
      } else if (next.done !== true) {
        yield next.value
        next = stored.next()
      } else return
    }
  } finally {
    stored.return?.()
  }
}
