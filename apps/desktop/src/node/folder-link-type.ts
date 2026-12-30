import { win32 } from 'node:path'

const WINDOWS_REPARSE_POINT_LIMIT = 63

export type CopiedEntry = { kind: 'dir' | 'file' } | { target: string }

/** Resolve only names from the copy. A Windows link needs a known file or directory target. */
export function windowsLinkType(
  entries: ReadonlyMap<string, CopiedEntry>,
  path: string,
  target: string,
): 'dir' | 'file' | undefined {
  if (target === '' || win32.parse(target).root !== '') return undefined
  const resolved = path.split('/').slice(0, -1)
  const pending: (string | { endOf: string })[] = target.split(/[\\/]/u).reverse()
  const expanding = new Set<string>()
  // The link being copied already uses one of the path's reparse points.
  let traversed = 1
  let kind: 'dir' | 'file' = 'dir'
  while (pending.length > 0) {
    const part = pending.pop()!
    if (typeof part !== 'string') {
      expanding.delete(part.endOf)
      continue
    }
    if (kind !== 'dir') return undefined
    if (part === '' || part === '.') continue
    if (part === '..') {
      if (resolved.pop() === undefined) return undefined
      continue
    }
    const current = [...resolved, part].join('/')
    const entry = entries.get(current)
    if (entry === undefined) return undefined
    if ('kind' in entry) {
      kind = entry.kind
      resolved.push(part)
      continue
    }
    if (entry.target === '' || expanding.has(current) || win32.parse(entry.target).root !== '')
      return undefined
    if (traversed === WINDOWS_REPARSE_POINT_LIMIT) return undefined
    traversed++
    expanding.add(current)
    pending.push({ endOf: current }, ...entry.target.split(/[\\/]/u).reverse())
  }
  return kind
}
