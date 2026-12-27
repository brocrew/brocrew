import { subscribe } from 'node:diagnostics_channel'
import { win32 } from 'node:path'
import { SUPPORTED_PROVIDERS } from '@brobot2/shared/providers'
import type { MainThreadWork } from './stall-watch'

const KNOWN: readonly string[] = [...SUPPORTED_PROVIDERS, 'git', 'ssh']

/**
 * Times how long the start of a program holds the main thread, for the line of a freeze: even an
 * asynchronous start waits until the system lets the program run. Node reports each such start and
 * its end in one go. `execFileSync` and `spawnSync` are not reported. Only a name known here is said.
 */
export function timeProgramStarts(work: Pick<MainThreadWork, 'start'>): void {
  let started = (): void => {}
  subscribe('tracing:child_process.spawn:start', (message) => {
    const { file } = (message as { readonly options: { readonly file: string } }).options
    const name = win32.basename(file).replace(/\.exe$/i, '')
    started = work.start(`starting ${KNOWN.includes(name) ? name : 'another program'}`)
  })
  subscribe('tracing:child_process.spawn:end', () => started())
  subscribe('tracing:child_process.spawn:error', () => started())
}
