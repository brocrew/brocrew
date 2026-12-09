import { toRaw } from 'vue'
import type { DocumentForm, ResourceRole } from '../../../shared/documents'
import type { KeptFile } from '../../../shared/runtime-ipc'
import { sameData } from './kept-if-same'

/** `answered: false`: the newest read failed; `files` is the last answered list for it. */
export interface FilesRead {
  readonly conversation: string
  readonly files: readonly KeptFile[]
  readonly answered: boolean
}

export const FILES_DID_NOT_ANSWER = "Couldn't refresh. Showing last known files."

export const ROLE_WORD: Readonly<Record<ResourceRole, string>> = {
  made: 'made',
  input: 'input',
}

export function sizeWords(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 ** 2) return `${Math.round(bytes / 1024)} KB`
  return `${(bytes / 1024 ** 2).toFixed(1)} MB`
}

export function fileTitleSays(file: Pick<KeptFile, 'title' | 'name'>): string {
  return file.title === file.name ? file.title : `${file.title} — ${file.name}`
}

/**
 * A failed read (`files === null`) keeps the last list only for the same conversation.
 * An answer with the same rows as an answered `kept` returns it, so readers do not recompute.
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

/** `addedBy: null` means a person added the file. */
export const addedBySays = (file: Pick<KeptFile, 'addedBy'>): string => file.addedBy?.name ?? 'You'

export interface FilesOnScreen {
  readonly byId: ReadonlyMap<string, KeptFile>
  /**
   * With `until`, only inputs kept by then, so a card leaves out inputs added after the handover.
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

export function filesPerPiece(files: readonly KeptFile[]): ReadonlyMap<string, number> {
  const bytes = new Map<string, Set<string>>()
  for (const file of files) {
    const held = bytes.get(file.piece)
    if (held === undefined) bytes.set(file.piece, new Set([file.sha256]))
    else held.add(file.sha256)
  }
  return new Map([...bytes].map(([piece, held]) => [piece, held.size]))
}

export const showFilesOn = (count: number, label: string): string =>
  count === 1 ? `Show the file kept on ${label}` : `Show the ${count} files kept on ${label}`

export const FORM_WORD: Readonly<Record<DocumentForm, string>> = {
  markdown: 'Markdown',
  page: 'Page',
  image: 'Image',
  pdf: 'PDF',
  file: 'File',
}

export function whereFrom(
  file: Pick<KeptFile, 'role' | 'addedBy' | 'label' | 'pieceTitle'>,
): string {
  const who = file.addedBy?.name ?? 'you'
  const act = file.role === 'made' ? 'Made' : 'Handed over'
  const piece = file.pieceTitle === null ? file.label : `${file.label} · ${file.pieceTitle}`
  return `${act} by ${who} for ${piece}`
}

export interface RootFiles {
  readonly conversation: string
  readonly piece: string
  readonly label: string
  readonly count: number
}

/**
 * A root's label has no dot. The count goes on the conversation's own card (ForestCard)
 * because a root has no task line in the Graph tab.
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
