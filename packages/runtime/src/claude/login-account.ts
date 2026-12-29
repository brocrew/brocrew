import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { tmpdir } from 'node:os'
import { type SessionAccount, sessionAccountFrom } from '../session-account'
import { claudeRenewalEnv } from './login-renewal'

const TIME_LIMIT_MS = 15_000

/** Routing that would have it answer for another backend than the person's own login. */
const NOT_HANDED_ON = [
  'CLAUDE_CODE_USE_BEDROCK',
  'CLAUDE_CODE_USE_VERTEX',
  'CLAUDE_CODE_USE_FOUNDRY',
  'ANTHROPIC_BASE_URL',
]

export interface ClaudeLoginAccountSeams {
  /** The person's own Claude Code, or `null` when none is found. */
  readonly findProgram: () => string | null
  readonly platform?: NodeJS.Platform
  readonly env?: NodeJS.ProcessEnv
  readonly signal?: AbortSignal
  readonly timeLimitMs?: number
}

/**
 * Which account this computer's Claude Code is signed in to now, asked with its own status command:
 * fingerprints of the email and the organization, only good for telling two accounts apart. A
 * conversation started on a token is never told whose it is. Null when the program doesn't say.
 * What it printed is neither kept nor logged.
 */
export function claudeLoginAccount(seams: ClaudeLoginAccountSeams): Promise<SessionAccount | null> {
  const program = seams.findProgram()
  if (program === null) return Promise.resolve(null)
  return new Promise((resolve) => {
    execFile(
      program,
      ['--setting-sources=', 'auth', 'status', '--json'],
      {
        cwd: tmpdir(),
        env: claudeRenewalEnv(seams.env, seams.platform, program, NOT_HANDED_ON),
        timeout: seams.timeLimitMs ?? TIME_LIMIT_MS,
        windowsHide: true,
        ...(seams.signal === undefined ? {} : { signal: seams.signal }),
      },
      (error, said) => resolve(error === null ? accountIn(said) : null),
    )
  })
}

const fingerprint = (field: string): string => createHash('sha256').update(field).digest('hex')

/** With its organization, where it says one: one person can have accounts in two. */
function accountIn(said: string): SessionAccount | null {
  try {
    const status = JSON.parse(said) as Record<string, unknown>
    if (status['loggedIn'] !== true || status['authMethod'] !== 'claude.ai') return null
    const account = sessionAccountFrom({ email: status['email'], organization: status['orgId'] })
    if (account === null) return null
    return {
      email: fingerprint(account.email),
      ...(account.organization === undefined
        ? {}
        : { organization: fingerprint(account.organization) }),
    }
  } catch {
    return null
  }
}
