import { readdir, lstat } from 'node:fs/promises'
import { join } from 'node:path'

/** How often a watched folder is looked at. */
const FOLDER_POLL_MS = 1000

/**
 * What a folder holds, as one string: each entry's name, kind and, for a file, size and change time, in name order,
 * and the entries of its sub-folders when `recursive`. A folder that cannot be read is its own mark,
 * so one that appears or goes away changes the string too. `only` limits it to those names.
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
      // A folder is only its name: what is inside it is looked at, or left alone, as asked.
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
 * Tells `changed` when a folder's contents change, by looking at it every `everyMs`, and returns the
 * function that stops it. It holds nothing in the operating system, so there is nothing to close
 * that can make the app wait: on macOS 26 closing a file-event watcher blocks the main thread for up
 * to ten seconds, which is what made Quit slow. A change shows within one look; the first look only
 * records what is there. Looks never overlap, and a look that ends after the stop says nothing.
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
