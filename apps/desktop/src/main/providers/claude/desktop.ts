import {
  CLAUDE_CODE_SWITCH,
  LOOK_FOR_THE_INSTALLED_ONE,
  findClaudeProgramHere,
  type ClaudeProgram,
} from './program'
import { claudeVersionReader } from './program-versions'
import type { DesktopProviderContext } from '../desktop-context'
import type { ClaudeProgramSeams } from './index'

export interface ClaudeProgramDesktopSeams {
  readonly findProgram?: typeof findClaudeProgramHere
  readonly versionReader?: typeof claudeVersionReader
}

/** The same per-launch program lookup serves launches, renewal and version reads. */
export function claudeDesktopInputs(
  context: DesktopProviderContext,
  seams: ClaudeProgramDesktopSeams = {},
) {
  const find = seams.findProgram ?? findClaudeProgramHere
  const installed = (): string | null => {
    const given = context.commandLine.getSwitchValue(CLAUDE_CODE_SWITCH)
    try {
      return find({ isPackaged: true, given: given === '' ? LOOK_FOR_THE_INSTALLED_ONE : given })
        .path
    } catch {
      return null
    }
  }
  const program = (everyCopy = false): ClaudeProgram =>
    find({
      isPackaged: context.isPackaged,
      given: context.commandLine.hasSwitch(CLAUDE_CODE_SWITCH)
        ? context.commandLine.getSwitchValue(CLAUDE_CODE_SWITCH)
        : undefined,
      everyCopy,
    })
  const runtime: ClaudeProgramSeams & { readonly programFound: () => string | null } = {
    program: () => program().path,
    programFound: installed,
    managedRoot: context.managedRoot,
    readableFolders: context.readableFolders,
  }
  return {
    runtime,
    program: {
      version: (seams.versionReader ?? claudeVersionReader)(() => program(true)),
      installedPath: installed,
    },
  }
}
