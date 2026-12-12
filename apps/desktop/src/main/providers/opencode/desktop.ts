import type { DesktopProviderContext } from '../desktop-context'
import type { OpencodeRuntimeSeams } from './index'
import { findOpencodeProgramHere } from './program'
import { opencodeVersionReader } from './program-versions'

export interface OpencodeDesktopSeams {
  readonly findProgram?: typeof findOpencodeProgramHere
}

/** The same per-launch program lookup serves launches and version reads. */
export function opencodeDesktopInputs(
  _context: DesktopProviderContext,
  seams: OpencodeDesktopSeams = {},
) {
  const find = seams.findProgram ?? findOpencodeProgramHere
  const installed = (): string | null => {
    try {
      return find().path
    } catch {
      return null
    }
  }
  const runtime: OpencodeRuntimeSeams = { command: () => find().path }
  return {
    runtime,
    program: { version: opencodeVersionReader(find), installedPath: installed },
  }
}
