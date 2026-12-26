import { stat } from 'node:fs/promises'
import { dirname } from 'node:path'

/** Longer than this, a look at a file on a drive that is away would hold the question back. */
const A_LOOK_MS = 1000

type Look = (path: string) => Promise<{ isFile(): boolean }>
type Seen = 'added' | 'replaced' | 'touched'

async function lookAt(path: string, look: Look): Promise<Seen> {
  try {
    return (await look(path)).isFile() ? 'replaced' : 'touched'
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') return 'touched'
  }
  return look(dirname(path)).then(
    () => 'added',
    () => 'touched',
  )
}

/**
 * Whether files written whole are new or take another's place. It only asks whether a file is there
 * and never opens it. `touched` where that can't be told: the look fails or takes too long, or the
 * folder isn't there either, as when a drive is away.
 *
 * One after the other, and {@link A_LOOK_MS} for all of them: a look at a drive that doesn't answer
 * goes on after the wait for it is over and keeps one of the few threads all of the app's file work
 * shares, so none may start after it.
 */
export async function eachAddedOrReplaced(
  paths: readonly string[],
  look: Look = stat,
): Promise<Seen[]> {
  const seen = paths.map((): Seen => 'touched')
  let late = false
  let timer: NodeJS.Timeout | undefined
  const inTime = new Promise<void>((resolve) => {
    timer = setTimeout(() => {
      late = true
      resolve()
    }, A_LOOK_MS)
  })
  const looks = (async () => {
    for (const [at, path] of paths.entries()) {
      const found = await lookAt(path, look)
      if (late) return
      seen[at] = found
    }
  })()
  await Promise.race([looks, inTime]).finally(() => clearTimeout(timer))
  return seen
}
