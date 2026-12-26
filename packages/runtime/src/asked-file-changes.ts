import { stat } from 'node:fs/promises'
import { dirname } from 'node:path'
import { z } from 'zod'

/** Bound on the lines one question carries, all its files together. */
export const MAX_ASKED_LINES_BYTES = 64 * 1024

/**
 * One file a permission question is about, and the lines the agent wants to change in it. `replaced`:
 * the agent writes a whole file where one stands. `touched`: what happens to it isn't known.
 */
export const askedFileChangeSchema = z.object({
  path: z.string(),
  status: z.enum(['added', 'replaced', 'modified', 'deleted', 'renamed', 'touched']),
  /** Where a renamed file came from. Present only for `renamed`. */
  oldPath: z.string().optional(),
  /**
   * Diff lines, holding only what the agent sent: never lines read from the file beside them. Empty
   * for a file written empty; absent where they aren't known.
   */
  lines: z.string().optional(),
  /** How many characters of the lines were left out for {@link MAX_ASKED_LINES_BYTES}. */
  linesOmitted: z.number().int().positive().optional(),
  /** The agent changes the text everywhere it stands in the file. */
  everywhere: z.literal(true).optional(),
})
export type AskedFileChange = z.infer<typeof askedFileChangeSchema>

const marked = (sign: string, lines: readonly string[]): string[] =>
  lines.map((line) => sign + line)

/** A whole file's text as added lines; the break that ends its last line begins no other. */
export function asAddedLines(content: string): string {
  if (content === '') return ''
  return marked('+', content.replace(/\r?\n$/, '').split('\n')).join('\n')
}

/** One text put in place of another, with the lines both begin and end with standing as they are. */
export function asReplacedLines(before: string, after: string): string {
  const old = before.split('\n')
  // Words taken out of a line leave no line of their own.
  const now = after === '' && !before.endsWith('\n') ? [] : after.split('\n')
  const most = Math.min(old.length, now.length)
  let head = 0
  while (head < most && old[head] === now[head]) head += 1
  let tail = 0
  while (tail < most - head && old[old.length - 1 - tail] === now[now.length - 1 - tail]) tail += 1
  return [
    ...marked(' ', old.slice(0, head)),
    ...marked('-', old.slice(head, old.length - tail)),
    ...marked('+', now.slice(head, now.length - tail)),
    ...marked(' ', old.slice(old.length - tail)),
  ].join('\n')
}

const HUNK = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/

/**
 * A unified diff without the unchanged lines around its changes, which the provider read from the
 * file. Every run of changed lines gets a header with its own line numbers.
 */
export function changedLinesOnly(diff: string): string {
  const out: string[] = []
  let old = 0
  let now = 0
  let oldLeft = 0
  let nowLeft = 0
  let run: { old: number; now: number; lines: string[] } | null = null
  const close = (): void => {
    if (run === null) return
    const count = (sign: string) => run!.lines.filter((line) => line.startsWith(sign)).length
    out.push(
      `@@ -${String(run.old)},${String(count('-'))} +${String(run.now)},${String(count('+'))} @@`,
      ...run.lines,
    )
    run = null
  }
  for (const line of diff.split('\n')) {
    if (oldLeft <= 0 && nowLeft <= 0) {
      const hunk = HUNK.exec(line)
      if (hunk === null) continue
      close()
      old = Number(hunk[1])
      now = Number(hunk[3])
      oldLeft = Number(hunk[2] ?? 1)
      nowLeft = Number(hunk[4] ?? 1)
      continue
    }
    const removed = line.startsWith('-')
    const added = line.startsWith('+')
    if (removed || added) {
      run ??= { old, now, lines: [] }
      run.lines.push(line)
    } else if (!line.startsWith('\\')) close()
    if (removed || (!added && !line.startsWith('\\'))) {
      old += 1
      oldLeft -= 1
    }
    if (added || (!removed && !line.startsWith('\\'))) {
      now += 1
      nowLeft -= 1
    }
  }
  close()
  return out.join('\n')
}

/** The changes with their lines cut to {@link MAX_ASKED_LINES_BYTES} in all, and the cut counted. */
export function withinTheLimit(changes: readonly AskedFileChange[]): AskedFileChange[] {
  let left = MAX_ASKED_LINES_BYTES
  return changes.map(({ lines, ...change }) => {
    if (lines === undefined) return change
    const bytes = Buffer.from(lines, 'utf8')
    // A sign the cut goes through is left out whole.
    const kept =
      bytes.length <= left
        ? lines
        : new TextDecoder('utf-8', { ignoreBOM: true }).decode(bytes.subarray(0, left), {
            stream: true,
          })
    left -= Buffer.byteLength(kept, 'utf8')
    return {
      ...change,
      ...(kept === '' && lines !== '' ? {} : { lines: kept }),
      ...(kept.length === lines.length ? {} : { linesOmitted: lines.length - kept.length }),
    }
  })
}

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
    timer = setTimeout(() => resolve('touched'), A_LOOK_MS)
  })
  return Promise.race([looked, late]).finally(() => clearTimeout(timer))
}
