import { stat } from 'node:fs/promises'
import { dirname } from 'node:path'

/** Longer than this, a look at a file on a drive that is away would hold the question back. */
const A_LOOK_MS = 1000

/**
 * Whether a file written whole is new or takes another's place. It only asks whether the file is
 * there and never opens it. `touched` where that can't be told: the look fails or takes too long, or
 * its folder isn't there either, as when a drive is away.
 */
export async function addedOrReplaced(
  path: string,
  look: (path: string) => Promise<{ isFile(): boolean }> = stat,
  within = A_LOOK_MS,
): Promise<'added' | 'replaced' | 'touched'> {
  const looked = (async () => {
    try {
      return (await look(path)).isFile() ? 'replaced' : 'touched'
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') return 'touched'
    }
    return look(dirname(path)).then(
      () => 'added' as const,
      () => 'touched' as const,
    )
  })()
  let timer: NodeJS.Timeout | undefined
  const late = new Promise<'touched'>((resolve) => {
    timer = setTimeout(() => resolve('touched'), within)
  })
  return Promise.race([looked, late]).finally(() => clearTimeout(timer))
}

/**
 * {@link addedOrReplaced} for several files, one after the other and {@link A_LOOK_MS} for all of
 * them. A look at a drive that doesn't answer goes on after the wait for it is over and keeps one of
 * the few threads all of the app's file work shares, so it has to stay at one.
 */
export async function eachAddedOrReplaced(
  paths: readonly string[],
  look?: (path: string) => Promise<{ isFile(): boolean }>,
): Promise<('added' | 'replaced' | 'touched')[]> {
  const until = performance.now() + A_LOOK_MS
  const seen: ('added' | 'replaced' | 'touched')[] = []
  for (const path of paths) {
    const left = until - performance.now()
    seen.push(left > 0 ? await addedOrReplaced(path, look, left) : 'touched')
  }
  return seen
}
