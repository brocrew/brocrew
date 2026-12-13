import { readFile, readdir } from 'node:fs/promises'
import { join } from 'node:path'
import { pluginSha256 } from '../../src/main/plugins/package-digests'

/** Every file under a fictional plugin root, by relative path and content digest. */
export async function diskBytes(root: string, prefix = ''): Promise<Record<string, string>> {
  const files: Record<string, string> = {}
  for (const item of await readdir(root, { withFileTypes: true })) {
    if (item.name.startsWith('writer-lock.sqlite')) continue
    const path = join(root, item.name),
      relative = prefix + item.name
    if (item.isDirectory()) Object.assign(files, await diskBytes(path, relative + '/'))
    else files[relative] = pluginSha256(await readFile(path))
  }
  return files
}
