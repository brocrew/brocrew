import { spawn, type ChildProcess } from 'node:child_process'
import { createInterface } from 'node:readline'
import { DICTATION_TEXT } from '../../shared/dictation'

/**
 * `confidence`: the Mac's own in the words, 0 to 1, their mean. `languages`: what it can turn into
 * text by itself, when it could not with this one.
 */
export type HeardOnThisMac =
  | { readonly language: string; readonly confidence?: number }
  | { readonly error: string; readonly language?: string; readonly languages?: string }

/**
 * Has the Mac's own recognition turn a sound file into text, written beside it. A process of its
 * own, apart from the microphone's: a person can dictate meanwhile, and it ends with this app.
 */
export function hearFile(
  binary: string,
  file: string,
  language: string | undefined,
  /** macOS asks the person whether this app may use speech recognition, or they have answered. */
  asking: (is: boolean) => void,
  signal: AbortSignal,
  launch: (args: readonly string[]) => ChildProcess = (args) =>
    spawn(binary, args, { stdio: ['pipe', 'pipe', 'ignore'] }),
): Promise<HeardOnThisMac> {
  return new Promise((resolve) => {
    const child = launch(['--file', file, file + DICTATION_TEXT, ...(language ? [language] : [])])
    const stop = (): void => void child.kill('SIGKILL')
    signal.addEventListener('abort', stop, { once: true })
    if (signal.aborted) stop()
    let heard: HeardOnThisMac = { error: 'protocol' }
    let as: string | undefined
    createInterface({ input: child.stdout! }).on('line', (line) => {
      let said: Record<string, string>
      try {
        said = JSON.parse(line) as Record<string, string>
      } catch {
        return stop()
      }
      if (said.state) asking(said.state === 'permission')
      as = said.language ?? as
      if (said.state === 'written')
        heard = {
          language: as!,
          ...(said.confidence && { confidence: Number(said.confidence) }),
        }
      if (said.error) heard = { error: said.error, language: as, languages: said.languages }
    })
    child.on('error', () => resolve({ error: 'unavailable' }))
    child.on('close', () => {
      signal.removeEventListener('abort', stop)
      resolve(heard)
    })
  })
}
