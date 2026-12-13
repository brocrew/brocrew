import { orderedProgramVersions } from '../../src/main/providers/program-policy'
import type { ClaudeProgram } from '../../src/main/providers/claude/program'
import type { CodexProgram } from '../../src/main/providers/codex/program'
import { claudeVersionReader } from '../../src/main/providers/claude/program-versions'
import { codexVersionReader } from '../../src/main/providers/codex/program-versions'

/** Both providers' version readers over the given programs, in the order the app reads them. */
export const providerVersionsReader = (
  codexProgram: () => CodexProgram,
  claudeProgram: () => ClaudeProgram,
) =>
  orderedProgramVersions({
    claude: claudeVersionReader(claudeProgram),
    codex: codexVersionReader(codexProgram),
  })
