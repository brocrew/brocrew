import { existsSync, readFileSync } from 'node:fs'
import { dirname, isAbsolute, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { versionOrder } from './packaged-app-inventory.mjs'

/** The variable that names the installed Claude Code a packaged check runs. */
const CLAUDE_VARIABLE = 'BROBOT_CHECK_CLAUDE'
/** The Claude Code versions this build was tested with — the app reads the same file. */
const TESTED = JSON.parse(
  readFileSync(
    join(
      dirname(fileURLToPath(import.meta.url)),
      '../../apps/desktop/src/main/providers/claude/claude-code-tested.json',
    ),
    'utf8',
  ),
)

/**
 * Check the installed Claude Code a packaged check was given. A missing one fails on CI and warns
 * elsewhere. One that is there is asked its version through `version(given)`, which runs it the
 * platform's way and answers the run, and optionally the program's size to say beside its path.
 * Outside the versions this build was tested with is a warning; a failed run or no version is a
 * failure.
 */
export function checkInstalledClaudeCode({ say, fail, warn }, version) {
  const given = process.env[CLAUDE_VARIABLE]?.trim() ?? ''
  if (given === '') {
    const why = `no installed Claude Code was given: set ${CLAUDE_VARIABLE} to the absolute path of one`
    if (process.env.CI === 'true')
      fail(`Claude Code: ${why}. A CI build is checked against the newest one it was tested with.`)
    else warn(`Claude Code: not checked — ${why}`)
    return
  }
  if (!isAbsolute(given) || !existsSync(given)) {
    fail(`${CLAUDE_VARIABLE} names ${given}, and there is no program there`)
    return
  }
  const { run, size } = version(given)
  const said = `${run.stdout ?? ''}${run.stderr ?? ''}`.trim()
  const number = /(\d+\.\d+\.\d+)/.exec(said)?.[1]
  const range = `${TESTED.oldest} to ${TESTED.newest}`
  const where = size === undefined ? given : `${given}, ${size}`
  if (run.status !== 0) fail(`Claude Code --version exited ${run.status}: ${said || run.error}`)
  else if (number === undefined) fail(`Claude Code (${given}) did not say its version: ${said}`)
  else if (versionOrder(number, TESTED.oldest) < 0 || versionOrder(number, TESTED.newest) > 0)
    warn(
      `Claude Code ${number} (${where}) is outside the versions this build was tested with (${range})`,
    )
  else
    say(
      `✓ Claude Code --version: ${said}${size === undefined ? '' : ` (${where})`} — within the versions this build was tested with (${range})`,
    )
}
