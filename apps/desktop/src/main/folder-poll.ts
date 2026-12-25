import { join } from 'node:path'
import { plainPromises } from '@brobot2/runtime/plain-files'

const { lstat, readdir } = plainPromises

/** How often a watched folder is looked at. */
const FOLDER_POLL_MS = 1000

/**
 * A folder that cannot be read is written as `!`, so one that appears or goes away changes
 * the string. `only` filters the top-level names.
 */
async function whatItHolds(
  path: string,
  recursive: boolean,
  only: readonly string[] | undefined,
): Promise<string> {
  const rows: string[] = []
  const walk = async (folder: string, prefix: string): Promise<void> => {
    let entries: string[]
    try {
      entries = (await readdir(folder)).sort()
    } catch {
      rows.push(`${prefix}!`)
      return
    }
    for (const name of entries) {
      if (prefix === '' && only !== undefined && !only.includes(name)) continue
      let stats
      try {
        stats = await lstat(join(folder, name))
      } catch {
        continue
      }
      rows.push(
        stats.isDirectory()
          ? `${prefix}${name}:d`
          : `${prefix}${name}:f:${String(stats.size)}:${String(stats.mtimeMs)}`,
      )
      if (recursive && stats.isDirectory()) await walk(join(folder, name), `${prefix}${name}/`)
    }
  }
  await walk(path, '')
  return rows.join('\n')
}

/**
 * Polling holds no OS watcher, because closing a file-event watcher on macOS can block the main
 * thread for seconds. The first look only records; a look that ends after stop reports nothing.
 */
export function pollFolder(
  path: string,
  recursive: boolean,
  changed: () => void,
  options: { readonly everyMs?: number; readonly only?: readonly string[] } = {},
): () => void {
  const everyMs = options.everyMs ?? FOLDER_POLL_MS
  let stopped = false
  let timer: ReturnType<typeof setTimeout> | undefined
  let before: string | undefined
  const look = async (): Promise<void> => {
    try {
      const now = await whatItHolds(path, recursive, options.only)
      if (stopped) return
      const moved = before !== undefined && now !== before
      before = now
      if (moved) changed()
    } catch {
      // The next look tries again.
    } finally {
      if (!stopped) {
        timer = setTimeout(() => void look(), everyMs)
        timer.unref()
      }
    }
  }
  void look()
  return () => {
    stopped = true
    clearTimeout(timer)
  }
}
