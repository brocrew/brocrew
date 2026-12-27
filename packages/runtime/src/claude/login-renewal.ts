import { spawn } from 'node:child_process'
import type { AuthState } from '../auth-state'
import { mkdirSync, realpathSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'

/**
 * Claude Code renews an expired access token itself before a model call and saves it to its
 * own store, so renewal is one small model call. Not `--bare`: it turns the login off.
 */

export type ClaudeLoginRenewal = 'renewed' | 'not-needed' | 'not-installed' | 'not-renewed'

export const CLAUDE_RENEWAL_ARGS: readonly string[] = [
  '-p',
  'ok',
  '--model',
  'haiku',
  '--system-prompt',
  'Reply with: ok',
  '--tools',
  '',
  '--max-turns',
  '1',
  '--strict-mcp-config',
  '--setting-sources',
  '',
  '--no-session-persistence',
]

const CLAUDE_RENEWAL_TIME_LIMIT_MS = 60_000

/**
 * Below the app's 35 s wait for a sign-in check (AUTH_CHECK_TIMEOUT_MS), so the check's own
 * timed-out answer is the one shown.
 */
const CLAUDE_CHECK_TIME_LIMIT_MS = 30_000

/**
 * A later call may retry a failed login after this. Short, so a network that was not back yet costs
 * a person seconds; nothing retries by itself.
 */
const CLAUDE_RENEWAL_RETRY_MS = 15_000

const STOP_GRACE_MS = 5_000

/** This app's credentials and nested-session markers, kept from the person's Claude Code. */
const NOT_HANDED_ON = [
  'ANTHROPIC_API_KEY',
  'ANTHROPIC_AUTH_TOKEN',
  'CLAUDE_CODE_OAUTH_TOKEN',
  'CLAUDE_CODE_OAUTH_TOKEN_FILE_DESCRIPTOR',
  'CLAUDECODE',
  'CLAUDE_CODE_ENTRYPOINT',
]

/**
 * On a Mac these name a Keychain item of their own (`Claude Code-credentials-<hash>`), and BroBot
 * reads the person's usual one: the run renews that one.
 */
const NOT_HANDED_ON_A_MAC = ['CLAUDE_CONFIG_DIR', 'CLAUDE_SECURESTORAGE_CONFIG_DIR']

/** Routing that would point the sign-in check at another backend or login than the person's. */
const NOT_HANDED_TO_THE_CHECK = [
  'CLAUDE_CODE_USE_BEDROCK',
  'CLAUDE_CODE_USE_VERTEX',
  'CLAUDE_CODE_USE_FOUNDRY',
  'ANTHROPIC_BASE_URL',
  'CLAUDE_CONFIG_DIR',
]

/** Not its output: the person's own Claude Code may print anything about their account. */
export interface ARunEnded {
  readonly code: number | null
  readonly timedOut: boolean
}

export type RunAProgram = (
  program: string,
  args: readonly string[],
  options: {
    readonly cwd: string
    readonly env: NodeJS.ProcessEnv
    readonly timeoutMs: number
    readonly stopGraceMs?: number
    readonly signal?: AbortSignal
  },
) => Promise<ARunEnded>

export interface ClaudeRenewalSeams {
  /** The person's own Claude Code, or `null` when none is found. */
  readonly findProgram: () => string | null
  readonly platform?: NodeJS.Platform
  readonly env?: NodeJS.ProcessEnv
  readonly run?: RunAProgram
  readonly timeLimitMs?: number
  readonly stopGraceMs?: number
  readonly signal?: AbortSignal
}

function tokenOf(
  raw: string | null,
): { readonly token: string; readonly expiresAt: number | null } | null {
  if (raw === null || raw === '') return null
  let json: unknown
  try {
    json = JSON.parse(raw)
  } catch {
    return null
  }
  const oauth =
    typeof json === 'object' && json !== null
      ? (json as Record<string, unknown>)['claudeAiOauth']
      : undefined
  if (typeof oauth !== 'object' || oauth === null) return null
  const { accessToken, expiresAt } = oauth as Record<string, unknown>
  if (typeof accessToken !== 'string' || accessToken === '') return null
  return { token: accessToken, expiresAt: typeof expiresAt === 'number' ? expiresAt : null }
}

/** Not before the token expires: a renewal ends the token that running conversations hold. */
export function claudeLoginNeedsRenewal(raw: string | null, now: number): boolean {
  const held = tokenOf(raw)
  return held !== null && held.expiresAt !== null && held.expiresAt <= now
}

function renewedSince(before: string | null, after: string | null, now: number): boolean {
  const was = tokenOf(before)
  const is = tokenOf(after)
  return is !== null && (is.expiresAt === null || is.expiresAt > now) && is.token !== was?.token
}

function pathKeyOf(env: NodeJS.ProcessEnv): string {
  return Object.keys(env).find((key) => key.toUpperCase() === 'PATH') ?? 'PATH'
}

function pathOf(env: NodeJS.ProcessEnv, platform: NodeJS.Platform): string[] {
  return (env[pathKeyOf(env)] ?? '')
    .split(platform === 'win32' ? ';' : ':')
    .filter((dir) => dir !== '')
}

/**
 * The program's folder and its resolved folder go first on the PATH, so a Claude Code
 * installed with npm finds its Node when the app was opened from Finder.
 */
export function claudeRenewalEnv(
  env: NodeJS.ProcessEnv = process.env,
  platform: NodeJS.Platform = process.platform,
  program?: string,
  alsoDropped: readonly string[] = [],
): NodeJS.ProcessEnv {
  const dropped = [
    ...NOT_HANDED_ON,
    ...(platform === 'darwin' ? NOT_HANDED_ON_A_MAC : []),
    ...alsoDropped,
  ]
  const handed: NodeJS.ProcessEnv = {}
  for (const [key, value] of Object.entries(env)) {
    if (!dropped.includes(key.toUpperCase())) handed[key] = value
  }
  handed['DISABLE_AUTOUPDATER'] = '1'
  handed['ENABLE_CLAUDEAI_MCP_SERVERS'] = 'false'
  handed['CLAUDE_CODE_MAX_RETRIES'] = '2'
  if (program !== undefined) {
    const folders = [dirname(program)]
    try {
      folders.push(dirname(realpathSync(program)))
    } catch {
      // A program that cannot be resolved runs from where it was found.
    }
    const key = pathKeyOf(handed)
    const path = [...new Set([...folders, ...pathOf(handed, platform)])]
    handed[key] = path.join(platform === 'win32' ? ';' : ':')
  }
  return handed
}

const runAProgram: RunAProgram = (
  program,
  args,
  { cwd, env, timeoutMs, signal, stopGraceMs = STOP_GRACE_MS },
) =>
  new Promise((resolve) => {
    if (signal?.aborted) {
      resolve({ code: null, timedOut: false })
      return
    }
    let child: ReturnType<typeof spawn>
    try {
      child = spawn(program, [...args], { cwd, env, stdio: 'ignore', windowsHide: true })
    } catch {
      resolve({ code: null, timedOut: false })
      return
    }
    let timedOut = false
    let stopped = false
    const timers: NodeJS.Timeout[] = []
    let settled = false
    const settle = (code: number | null): void => {
      if (settled) return
      settled = true
      for (const timer of timers) clearTimeout(timer)
      signal?.removeEventListener('abort', stop)
      resolve({ code: stopped ? null : code, timedOut })
    }
    const stop = (): void => {
      if (stopped || settled) return
      stopped = true
      child.kill('SIGTERM')
      timers.push(
        setTimeout(() => {
          if (!settled) child.kill('SIGKILL')
        }, stopGraceMs),
      )
    }
    timers.push(
      setTimeout(() => {
        timedOut = true
        stop()
      }, timeoutMs),
    )
    signal?.addEventListener('abort', stop, { once: true })
    child.once('error', () => {
      if (child.pid === undefined) settle(null)
    })
    child.once('close', (code) => settle(code))
    if (signal?.aborted) stop()
  })

const LOGIN_CHECK_TIMED_OUT = 'Sign-in check timed out. Check again.'

/** Judges the sign-in by the run's exit code: no login read and no output captured. */
export async function probeClaudeCodeLogin(seams: ClaudeRenewalSeams): Promise<AuthState> {
  const unknown = (reason: string): AuthState => ({ state: 'unknown', reason })
  if (seams.signal?.aborted) return unknown('The Claude sign-in check was cancelled.')
  try {
    const program = seams.findProgram()
    if (program === null) return unknown('Claude Code was not found. Install it or sign in again.')
    const ended = await (seams.run ?? runAProgram)(
      program,
      [
        ...CLAUDE_RENEWAL_ARGS,
        '--mcp-config',
        '{"mcpServers":{}}',
        '--disallowedTools',
        'mcp__*',
        '--settings',
        '{"disableAllHooks":true}',
      ],
      {
        cwd: renewalFolder(),
        env: {
          ...claudeRenewalEnv(seams.env, seams.platform, program, NOT_HANDED_TO_THE_CHECK),
          CLAUDE_CODE_DISABLE_AUTO_MEMORY: '1',
        },
        timeoutMs: seams.timeLimitMs ?? CLAUDE_CHECK_TIME_LIMIT_MS,
        stopGraceMs: seams.stopGraceMs ?? 1_000,
        ...(seams.signal === undefined ? {} : { signal: seams.signal }),
      },
    )
    if (seams.signal?.aborted) return unknown('The Claude sign-in check was cancelled.')
    if (ended.timedOut) return { state: 'unknown', reason: LOGIN_CHECK_TIMED_OUT, timedOut: true }
    return ended.code === 0
      ? { state: 'usable', login: 'account', expiresAt: null }
      : unknown('Claude Code could not complete the sign-in check. Check again or sign in again.')
  } catch {
    return unknown('Claude Code could not run the sign-in check. Check again or sign in again.')
  }
}

/** The folder the run works in: one, so Claude Code keeps no new entry per run. */
function renewalFolder(): string {
  const folder = join(tmpdir(), 'brobot-claude-renewal')
  mkdirSync(folder, { recursive: true })
  return folder
}

/** `ran` is not a renewal: {@link claudeLoginRenewer} reads the login again. */
export async function renewClaudeCodeLogin(
  seams: ClaudeRenewalSeams,
): Promise<'ran' | 'not-installed'> {
  const platform = seams.platform ?? process.platform
  const program = seams.findProgram()
  if (program === null) return 'not-installed'
  const started = Date.now()
  const ended = await (seams.run ?? runAProgram)(program, CLAUDE_RENEWAL_ARGS, {
    cwd: renewalFolder(),
    env: claudeRenewalEnv(seams.env, platform, program),
    timeoutMs: seams.timeLimitMs ?? CLAUDE_RENEWAL_TIME_LIMIT_MS,
    ...(seams.signal === undefined ? {} : { signal: seams.signal }),
  })
  if (ended.code !== 0) {
    console.warn(
      `Claude Code at ${program} ${
        ended.timedOut ? 'was stopped at the time limit' : `exited ${String(ended.code)}`
      } (${String(Date.now() - started)} ms)`,
    )
  }
  return 'ran'
}

/** What each login this app renewed became. In memory only: after a restart nothing is known of it. */
const renewedInto = new Map<string, string>()

/**
 * Whether renewals this app ran, and nothing else, led from a launch's login to the one now.
 * Claude's login names no account: only one this app renewed is certainly the same one's.
 */
export async function onlyRenewedHere(
  launched: string | null,
  loginNow?: () => Promise<string | null>,
): Promise<boolean> {
  const now = (await loginNow?.()) ?? null
  let login = launched === null || now === null ? undefined : renewedInto.get(launched)
  while (login !== undefined && login !== now) login = renewedInto.get(login)
  return login !== undefined
}

/**
 * Overlapping calls share one run; a 'rejected' call that got 'not-needed' from a shared run
 * asks again. Renewed means a current token other than the one before. A failed login is not
 * run again until CLAUDE_RENEWAL_RETRY_MS passes or its token changes.
 */
export function claudeLoginRenewer(
  seams: ClaudeRenewalSeams & {
    readonly readLogin: () => Promise<string | null>
  },
): (reason?: 'rejected') => Promise<ClaudeLoginRenewal> {
  let running: Promise<ClaudeLoginRenewal> | null = null
  let notRenewed: { readonly token: string; readonly at: number } | null = null
  const failed = (token: string): void => {
    notRenewed = { token, at: Date.now() }
  }
  const renewal = async (reason?: 'rejected'): Promise<ClaudeLoginRenewal> => {
    if (seams.signal?.aborted) return 'not-renewed'
    const before = await seams.readLogin()
    if (seams.signal?.aborted) return 'not-renewed'
    if (
      reason === 'rejected'
        ? tokenOf(before) === null
        : !claudeLoginNeedsRenewal(before, Date.now())
    )
      return 'not-needed'
    const token = tokenOf(before)?.token ?? ''
    if (
      notRenewed !== null &&
      token === notRenewed.token &&
      Date.now() - notRenewed.at < CLAUDE_RENEWAL_RETRY_MS
    )
      return 'not-renewed'
    let ran: 'ran' | 'not-installed'
    try {
      ran = await renewClaudeCodeLogin(seams)
    } catch (error) {
      console.warn(
        `Claude Code could not be run to renew its login: ${error instanceof Error ? error.name : 'an error'}`,
      )
      failed(token)
      return 'not-renewed'
    }
    if (ran === 'not-installed') return 'not-installed'
    const after = await seams.readLogin()
    if (seams.signal?.aborted) return 'not-renewed'
    if (renewedSince(before, after, Date.now())) {
      notRenewed = null
      const next = tokenOf(after)!.token
      renewedInto.set(token, next)
      // The newest login leads nowhere yet, so following them always ends.
      renewedInto.delete(next)
      return 'renewed'
    }
    // Claude Code empties a login its provider refused: there is none left to renew, only to replace.
    if (after !== null && tokenOf(after) === null) return 'not-needed'
    console.warn('Claude Code ran without replacing the login BroCrew could not use.')
    failed(token)
    return 'not-renewed'
  }
  return function renew(reason?: 'rejected'): Promise<ClaudeLoginRenewal> {
    if (running !== null) {
      return running.then((result) =>
        reason === 'rejected' && result === 'not-needed' ? renew(reason) : result,
      )
    }
    running = renewal(reason)
      .catch((): ClaudeLoginRenewal => 'not-renewed')
      .finally(() => {
        running = null
      })
    return running
  }
}
