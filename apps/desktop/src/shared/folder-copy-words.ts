import type { FolderSize } from './runtime-ipc-parts/resources'
import { inWords, sizeWords } from './byte-words'

export const PREPARING_FOLDER = 'Preparing folder…'
export const COPYING_FOLDER = 'Copying folder…'
export const OPEN_FOLDER_COPY = 'Open a copy'

export function folderAmount({ files, bytes }: FolderSize): string {
  return `${new Intl.NumberFormat().format(files)} ${files === 1 ? 'file' : 'files'} · ${bytes >= 1e9 ? inWords(bytes) : sizeWords(bytes)}`
}

export function folderCopyFailed(why?: string): string {
  if (why === 'Update BroCrew on this server to copy folders.') return why
  if (why && /no space left|disk full|ENOSPC/i.test(why))
    return 'Disk full. Free space and try again.'
  if (why && /connection (?:lost|closed|reset)|broken pipe|timed out/i.test(why))
    return 'Connection lost. Try again.'
  return 'Folder didn’t copy. Try again.'
}
