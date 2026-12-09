import { writeAtomicallySync } from '@brobot2/runtime/atomic-write'
import { readFileSync, realpathSync, statSync, writeFileSync } from 'node:fs'

type Read =
  | { readonly state: 'absent' }
  | { readonly state: 'read'; readonly text: string }
  | { readonly state: 'unreadable'; readonly why: string }

export function readSmall(file: string): Read {
  try {
    return { state: 'read', text: readFileSync(file, 'utf8') }
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return { state: 'absent' }
    return { state: 'unreadable', why: error instanceof Error ? error.message : String(error) }
  }
}

export function rewrite(file: string, change: (text: string) => string): void {
  const real = realpathSync(file)
  const stat = statSync(real)
  const next = change(readFileSync(real, 'utf8'))
  if (stat.nlink > 1) {
    writeFileSync(real, next)
    return
  }
  writeAtomicallySync(real, next, { mode: stat.mode & 0o7777 })
}
