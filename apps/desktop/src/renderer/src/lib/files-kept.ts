import { toRaw } from 'vue'
import type { DocumentForm, ResourceRole } from '../../../shared/documents'
import type { KeptFile } from '../../../shared/runtime-ipc'
import { sameData } from './kept-if-same'

/**
 * # ⚑ UI-002 · where files show — the files kept on the work, as the window draws them
 *
 * Use the same {@link KeptFile} rows where files change hands, on the agent card and in the conversation's Files tab. Each answers a different scope question while `filesKept` and the states channel supply consistent file wording.
 *
 * ⛔ **Nothing here opens a file or reads its bytes.** A row names a file by its `resourceId`, and
 * the one viewer reads it (`CanonicalDocumentOverlay`), which never runs what it shows.
 */

/**
 * ⚑ **One scope's answer, for the conversation it was asked about** — `TheCast.treeFiles` and
 * `TheCast.cardFiles`. ⚠️ `answered: false` is *the newest read did not answer*: `files` are then
 * the last ones that did, for this same conversation.
 */
export interface FilesRead {
  readonly conversation: string
  readonly files: readonly KeptFile[]
  readonly answered: boolean
}

/**
 * ⚑ **The newest read did not answer** — said once under a list kept from the last read that did
 * (`FilesRead.answered`), the band's rule (`THE_READ_DID_NOT_ANSWER`) in a Files box's words.
 */
export const FILES_DID_NOT_ANSWER = "Couldn't refresh. Showing last known files."

/** ⚑ What a file is to its piece, in the words each row says it with. */
export const ROLE_WORD: Readonly<Record<ResourceRole, string>> = {
  made: 'made',
  input: 'input',
}

/**
 * ⚑ **A file's size as a row says it** — `70 B`, `2 KB`, `1.4 MB`, in the 1024-based units the
 * app's other sizes use (`process-memory.ts`).
 */
export function sizeWords(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 ** 2) return `${Math.round(bytes / 1024)} KB`
  return `${(bytes / 1024 ** 2).toFixed(1)} MB`
}

/**
 * ⚑ **A row's title, and what its tooltip adds** — the title is the file's first heading or its
 * name (D-026), so a tooltip that repeated one of them would say nothing; ⚑ it names the file too
 * where the title is not its name.
 */
export function fileTitleSays(file: Pick<KeptFile, 'title' | 'name'>): string {
  return file.title === file.name ? file.title : `${file.title} — ${file.name}`
}

/**
 * ⚑ **A scope's answer, kept by the band's rule** (`RuntimeScreen.readTheCast`): an answer is the
 * list; ⚠️ a read that did not answer keeps the last list for the SAME conversation, marked, and
 * ⛔ one for a conversation never answered about has nothing to keep.
 *
 * An answer with the same rows as the last answered one returns that answer itself, so nothing that
 * reads it recomputes or redraws: a tree's files are re-read every few seconds, and a root can hold
 * 43,000 of them. Comparing them costs less than the transcript's file lookup alone rebuilds over the
 * cast's reactive copy, before the redraws it also spares.
 */
export function filesReadFor(
  conversation: string,
  files: readonly KeptFile[] | null,
  kept: FilesRead | null,
): FilesRead | null {
  const last = kept === null ? null : toRaw(kept)
  if (files === null)
    return last?.conversation === conversation ? { ...last, answered: false } : null
  if (last?.answered === true && last.conversation === conversation && sameData(last.files, files))
    return last
  return { conversation, files, answered: true }
}

/** ⚑ **How many files the tree holds** — distinct bytes, the Files tab's count (`07`: 11 kept, 8 files). */
export function distinctFiles(files: readonly KeptFile[]): number {
  return new Set(files.map((file) => file.sha256)).size
}

export function filterKeptFiles(files: readonly KeptFile[], query: string): readonly KeptFile[] {
  const filter = query.trim().toLowerCase()
  return filter === ''
    ? files
    : files.filter(
        (file) =>
          file.name.toLowerCase().includes(filter) ||
          file.title.toLowerCase().includes(filter) ||
          file.label.toLowerCase().includes(filter),
      )
}

export type FileFilter = 'all' | 'made' | 'input'

/**
 * ⚑ **The files under one filter, by their role** — filtered BEFORE they are grouped, so where a
 * filter hides the keep a file's row would stand at, the keep it shows that matters most is its row.
 */
export function filtered(files: readonly KeptFile[], filter: FileFilter): readonly KeptFile[] {
  return filter === 'all' ? files : files.filter((file) => file.role === filter)
}

/** ⚑ Who added a file, in a row's words — ⛔ `null` is a person, and the person is *you*. */
export const addedBySays = (file: Pick<KeptFile, 'addedBy'>): string => file.addedBy?.name ?? 'You'

/**
 * ⚑ **UI-002 · the files a conversation's cards can name** (`07` §2 item 1) — its tree's files, by
 * id for a reply's `resources`, and by piece label for the inputs a give handed over. ⛔ `null`
 * where the tree has not been read: every card then draws what it drew before.
 */
export interface FilesOnScreen {
  readonly byId: ReadonlyMap<string, KeptFile>
  /**
   * The inputs kept on the piece that label names, in the door's order — ⚑ only those kept by
   * `until` where it is given, so a card lists what was handed over WITH it and not the inputs its
   * giver added to the piece later (`update_work`).
   */
  readonly inputsOn: (label: string, until?: number) => readonly KeptFile[]
}

export function filesOnScreen(files: readonly KeptFile[] | null): FilesOnScreen | null {
  if (files === null) return null
  const byId = new Map(files.map((file) => [file.resourceId, file]))
  return {
    byId,
    inputsOn: (label, until) =>
      files.filter(
        (file) =>
          file.label === label &&
          file.role === 'input' &&
          (until === undefined || file.keptAt <= until),
      ),
  }
}

/**
 * ⚑ **A reply's files, split by what the tree says of them** — the ids it read become rows, and
 * ⛔ an id it has not read yet keeps the press the card drew before (`510`), never a row guessed.
 */
export function namedBy(
  ids: readonly string[],
  onScreen: FilesOnScreen | null,
): { readonly rows: readonly KeptFile[]; readonly unread: readonly string[] } {
  const rows: KeptFile[] = []
  const unread: string[] = []
  for (const id of ids) {
    const file = onScreen?.byId.get(id)
    if (file === undefined) unread.push(id)
    else rows.push(file)
  }
  return { rows, unread }
}

/**
 * ⚑ **UI-002 · how many files each piece holds** (`07` §2 item 3: *"in the Graph tab, a piece with
 * files shows a small count that opens this tab at that piece"*) — distinct bytes, as the tab counts.
 */
export function filesPerPiece(files: readonly KeptFile[]): ReadonlyMap<string, number> {
  const bytes = new Map<string, Set<string>>()
  for (const file of files) {
    const held = bytes.get(file.piece)
    if (held === undefined) bytes.set(file.piece, new Set([file.sha256]))
    else held.add(file.sha256)
  }
  return new Map([...bytes].map(([piece, held]) => [piece, held.size]))
}

/** ⚑ The count's press, in words — what it opens. */
export const showFilesOn = (count: number, label: string): string =>
  count === 1 ? `Show the file kept on ${label}` : `Show the ${count} files kept on ${label}`

/** ⚑ **UI-002 · a file's kind, as the viewer's header says it** (`07` §3). */
export const FORM_WORD: Readonly<Record<DocumentForm, string>> = {
  markdown: 'Markdown',
  page: 'Page',
  image: 'Image',
  pdf: 'PDF',
  file: 'File',
}

/**
 * ⚑ **UI-002 · where a file came from, in the viewer's header** (`07` §3): *"Made by Ali for W1.9 ·
 * List the open findings in a small table"* — or *handed over by*, for an input; ⛔ a person is *you*.
 */
export function whereFrom(
  file: Pick<KeptFile, 'role' | 'addedBy' | 'label' | 'pieceTitle'>,
): string {
  const who = file.addedBy?.name ?? 'you'
  const act = file.role === 'made' ? 'Made' : 'Handed over'
  const piece = file.pieceTitle === null ? file.label : `${file.label} · ${file.pieceTitle}`
  return `${act} by ${who} for ${piece}`
}

/** ⚑ **A conversation's own root and the files kept on it** — for the Graph tab's count. */
export interface RootFiles {
  readonly conversation: string
  readonly piece: string
  readonly label: string
  readonly count: number
}

/**
 * ⚑ **UI-002 · the files on this conversation's own root** (`W1`) — a root is never a task line on
 * the Graph tab (D-016 · R1: it shows through its conversation), so its count sits on the
 * conversation's own card. ⚑ A root's label has no dot, and the only root in a conversation's tree
 * is its own. ⛔ `null` where it holds none.
 */
export function rootFilesOf(conversation: string, files: readonly KeptFile[]): RootFiles | null {
  const onRoot = files.filter((file) => !file.label.includes('.'))
  const head = onRoot[0]
  if (head === undefined) return null
  return {
    conversation,
    piece: head.piece,
    label: head.label,
    count: distinctFiles(onRoot.filter((file) => file.piece === head.piece)),
  }
}
