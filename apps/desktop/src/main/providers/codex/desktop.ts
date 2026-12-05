import { resolveCodexProgram, type CodexProgram } from './program'
import { codexVersionReader } from './program-versions'
import type { DesktopProviderContext } from '../desktop-context'
import type { CodexRuntimeSeams } from './index'

export interface CodexDesktopSeams {
  readonly resolveProgram?: typeof resolveCodexProgram
  readonly versionReader?: typeof codexVersionReader
}

/** Resolve the carried program at each actual launch, sign-in or key operation, never at binding. */
export function codexDesktopInputs(
  context: DesktopProviderContext,
  seams: CodexDesktopSeams = {},
): {
  readonly runtime: CodexRuntimeSeams
  readonly program: { version: ReturnType<typeof codexVersionReader> }
} {
  const program = (): CodexProgram =>
    (seams.resolveProgram ?? resolveCodexProgram)({
      isPackaged: context.isPackaged,
      resourcesPath: context.resourcesPath,
      platform: context.platform,
      arch: context.arch,
    })
  const command = (): string => program().path
  return {
    runtime: { command },
    program: { version: (seams.versionReader ?? codexVersionReader)(program) },
  }
}
