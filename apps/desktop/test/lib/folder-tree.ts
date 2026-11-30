import { createHash } from 'node:crypto'
import { lstatSync, readdirSync, readFileSync } from 'node:fs'
import { join, relative } from 'node:path'

/**
 * Every file and folder under `root`: a file's size, mtime and fingerprint. With `folders` set to
 * `'with-times'`, each folder, `root` among them, carries its mtime too, which moves when anything
 * is made or removed in it, so a write that cleans up after itself is seen.
 */
export function treeOf(
  root: string,
  folders: 'named' | 'with-times' = 'named',
): Record<string, string> {
  const folder = (path: string): string =>
    folders === 'with-times' ? `dir:${String(lstatSync(path).mtimeMs)}` : 'dir'
  const out: Record<string, string> = folders === 'with-times' ? { './': folder(root) } : {}
  const walk = (dir: string): void => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name)
      const rel = relative(root, path)
      if (entry.isDirectory()) {
        out[`${rel}/`] = folder(path)
        walk(path)
        continue
      }
      const stat = lstatSync(path)
      const sha = createHash('sha256').update(readFileSync(path)).digest('hex')
      out[rel] = `${String(stat.size)}:${String(stat.mtimeMs)}:${sha}`
    }
  }
  walk(root)
  return out
}
