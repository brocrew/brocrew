import { lstat, readFile, readdir } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { join, relative } from 'node:path'

export async function storageManifest(root: string): Promise<[string, number, string, number][]> {
  const rows: [string, number, string, number][] = []
  async function visit(path: string): Promise<void> {
    for (const entry of await readdir(path, { withFileTypes: true })) {
      const child = join(path, entry.name)
      if (entry.isDirectory()) await visit(child)
      else {
        const stat = await lstat(child)
        const hash = createHash('sha256')
          .update(await readFile(child))
          .digest('hex')
        rows.push([relative(root, child), stat.size, hash, stat.mtimeMs])
      }
    }
  }
  await visit(root)
  return rows.sort(([a], [b]) => a.localeCompare(b))
}
