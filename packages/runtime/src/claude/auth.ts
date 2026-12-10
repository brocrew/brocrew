import { execFile, execFileSync } from 'node:child_process'
import { existsSync, readFileSync, statSync } from 'node:fs'
import { readFile, stat } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import type { AuthHealth, ProviderSetup } from '../internal/auth'
import type { AuthState, LoginAbsence } from '../auth-state'
import { DidNotAnswerInTime } from '../internal/bounded'
import { transientSetupFailureOf } from '../runtime'
import { isRecord } from '../wire-values'

/** The API key a person entered in the app, or null. A secret: do not log it. */
export type ClaudeApiKeyProvider = () => string | null
export type ClaudeApiKeyProviderAsync = () => string | null | Promise<string | null>

/**
 * Yields the child's `CLAUDE_CODE_OAUTH_TOKEN` value, or null if the login is unavailable or expired.
 * Throws when the machine ran short of resources, as its default reader does.
 */
export type ClaudeAuthTokenProvider = () => string | null

/** The raw Claude login secret, or null. The default throws on a machine shortage. */
export type KeychainReader = () => string | null

export type ClaudeAuthTokenProviderAsync = () => Promise<string | null>

export type KeychainReaderAsync = () => Promise<string | null>

/** The macOS Keychain generic-password service Claude Code stores its credentials under. */
const CLAUDE_KEYCHAIN_SERVICE = 'Claude Code-credentials'

const KEYCHAIN_ARGS = ['find-generic-password', '-s', CLAUDE_KEYCHAIN_SERVICE, '-w'] as const

/**
 * A locked Keychain, an access prompt or a stalled `securityd` can leave `security` hanging,
 * and the synchronous read would freeze Electron's main thread.
 */
export const KEYCHAIN_READ_TIMEOUT_MS = 2_000

/** What `security` exits with when the item is not there. */
const NO_SUCH_KEYCHAIN_ITEM = 44

/** A Keychain read that failed without saying whether a login is there. */
export class KeychainNotRead extends Error {
  constructor(exit: number | string | null) {
    super(`The macOS Keychain could not be read (exit ${exit ?? 'none'}).`)
  }
}

/**
 * Synchronous, so it blocks its caller. A machine shortage (transientSetupFailureOf) throws,
 * because it says nothing about the login; any other failure is null. A secret.
 */
export function defaultKeychainReader(): string | null {
  // On Windows, Claude Code's own credentials file holds the same login ({@link claudeCredentialsFileReader}).
  if (process.platform === 'win32') return claudeCredentialsFileReader()()
  if (process.platform !== 'darwin') return null
  try {
    return execFileSync('security', [...KEYCHAIN_ARGS], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
      // SIGKILL because a `security` stuck in a Keychain prompt may ignore the default SIGTERM.
      timeout: KEYCHAIN_READ_TIMEOUT_MS,
      killSignal: 'SIGKILL',
    }).trim()
  } catch (error) {
    if (transientSetupFailureOf(error) !== null) throw error
    return null // item not found, access denied, or timed out — "unavailable", never a fallback
  }
}

/**
 * Never rejects: every failure, a machine shortage included, resolves null ("cannot tell"),
 * which ClaudeSessionHandle.checkSignIn reads as not superseded.
 */
export async function defaultKeychainReaderAsync(): Promise<string | null> {
  if (process.platform === 'win32') return claudeCredentialsFileReaderAsync()()
  if (process.platform !== 'darwin') return null
  // A spawn Node refuses at once throws synchronously here; resolve null rather than reject.
  return new Promise((resolve) => {
    try {
      execFile(
        'security',
        [...KEYCHAIN_ARGS],
        {
          encoding: 'utf8',
          timeout: KEYCHAIN_READ_TIMEOUT_MS,
          killSignal: 'SIGKILL',
        },
        (error, stdout) => {
          // `error` covers the timeout too (a killed child is reported as a failure), so no timer is needed.
          resolve(error ? null : stdout.trim())
        },
      )
    } catch {
      resolve(null)
    }
  })
}

/**
 * A machine shortage rejects. With `unread: 'rejects'` on a Mac, a failed read other than a
 * missing item rejects (DidNotAnswerInTime when the child was killed, otherwise
 * KeychainNotRead) instead of resolving null.
 */
export async function defaultKeychainReaderForALaunch(
  unread: 'is-null' | 'rejects' = 'is-null',
): Promise<string | null> {
  if (process.platform !== 'darwin') return defaultKeychainReader()
  return new Promise((resolve, reject) => {
    const settle = (error: unknown): void => {
      const { killed, code } = error as { killed?: boolean; code?: number | string | null }
      if (transientSetupFailureOf(error) !== null) reject(error)
      else if (unread === 'is-null' || code === NO_SUCH_KEYCHAIN_ITEM) resolve(null)
      else if (killed === true)
        reject(new DidNotAnswerInTime('the macOS Keychain did not answer in time'))
      else reject(new KeychainNotRead(code ?? null))
    }
    try {
      execFile(
        'security',
        [...KEYCHAIN_ARGS],
        { encoding: 'utf8', timeout: KEYCHAIN_READ_TIMEOUT_MS, killSignal: 'SIGKILL' },
        (error, stdout) => {
          if (error) settle(error)
          else resolve(stdout.trim())
        },
      )
    } catch (error) {
      settle(error)
    }
  })
}

/**
 * Claude Code's credentials file: `.credentials.json` in CLAUDE_SECURESTORAGE_CONFIG_DIR (empty
 * means ~/.claude), else CLAUDE_CONFIG_DIR, else ~/.claude. It is the person's; nothing here
 * writes it.
 */
export function claudeCredentialsFilePath(
  env: NodeJS.ProcessEnv = process.env,
  home: string = homedir(),
): string {
  const secure = env['CLAUDE_SECURESTORAGE_CONFIG_DIR']
  const folder =
    secure !== undefined ? secure || join(home, '.claude') : claudeConfigHome(env, home)
  return join(folder.normalize('NFC'), '.credentials.json')
}

/** NFC, as Claude Code normalizes it. */
function claudeConfigHome(env: NodeJS.ProcessEnv, home: string): string {
  const named = env['CLAUDE_CONFIG_DIR']
  return (named !== undefined && named !== '' ? named : join(home, '.claude')).normalize('NFC')
}

/**
 * A credentials file larger than this is not read. The file is Claude Code's whole secure store, MCP
 * servers' sign-ins included, so the bound is the one the Keychain read has: `execFileSync`'s 1 MiB.
 */
const CREDENTIALS_FILE_MAX = 1024 * 1024
/**
 * The {@link KeychainReader} on Windows: Claude Code's credentials file, read whole on every call so a
 * freshly renewed login is seen without a restart. `null` when the file is absent, unreadable or too
 * large; a machine shortage throws, as in the Keychain reader. The value is a secret.
 */
export function claudeCredentialsFileReader(
  env: NodeJS.ProcessEnv = process.env,
  home: string = homedir(),
): KeychainReader {
  return () => {
    const file = claudeCredentialsFilePath(env, home)
    try {
      if (statSync(file).size > CREDENTIALS_FILE_MAX) return null
      return readFileSync(file, 'utf8').trim()
    } catch (error) {
      if (transientSetupFailureOf(error) !== null) throw error
      return null
    }
  }
}

/** The same read without blocking the thread, for the turn gate; like {@link defaultKeychainReaderAsync}, it never throws. */
export function claudeCredentialsFileReaderAsync(
  env: NodeJS.ProcessEnv = process.env,
  home: string = homedir(),
): KeychainReaderAsync {
  return async () => {
    try {
      const file = claudeCredentialsFilePath(env, home)
      if ((await stat(file)).size > CREDENTIALS_FILE_MAX) return null
      return (await readFile(file, 'utf8')).trim()
    } catch {
      return null
    }
  }
}

export interface ClaudeOAuthToken {
  accessToken: string
  expiresAt: number | null
}

/**
 * null when there is no access token or it expired at `now`. The refresh token is never
 * extracted or returned.
 */
export function parseClaudeOAuthToken(raw: string | null, now: number): ClaudeOAuthToken | null {
  const oauth = claudeOAuthRecord(raw)
  if (!oauth) return null
  const accessToken = typeof oauth['accessToken'] === 'string' ? oauth['accessToken'] : ''
  if (!accessToken) return null
  const expiresAt = typeof oauth['expiresAt'] === 'number' ? oauth['expiresAt'] : null
  if (expiresAt !== null && expiresAt <= now) return null // expired → unavailable
  return { accessToken, expiresAt }
}

function claudeOAuthRecord(raw: string | null): Record<string, unknown> | null {
  if (!raw) return null
  let json: unknown
  try {
    json = JSON.parse(raw)
  } catch {
    return null
  }
  return isRecord(json) && isRecord(json['claudeAiOauth']) ? json['claudeAiOauth'] : null
}

/**
 * The login's end (`refreshTokenExpiresAt`) and plan, without the token; null without a usable
 * token. An end the access token outruns by more than CLAUDE_LOGIN_END_SLACK_MS is stale and
 * reported as null.
 */
export function claudeLoginFacts(
  raw: string | null,
  now: number,
): { readonly expiresAt: number | null; readonly plan: string | null } | null {
  const token = parseClaudeOAuthToken(raw, now)
  if (token === null) return null
  const oauth = claudeOAuthRecord(raw)
  const ends = oauth?.['refreshTokenExpiresAt']
  const plan = oauth?.['subscriptionType']
  const said =
    typeof ends === 'number' &&
    Number.isFinite(ends) &&
    ends > now &&
    (token.expiresAt === null || token.expiresAt <= ends + CLAUDE_LOGIN_END_SLACK_MS)
  return {
    expiresAt: said ? ends : null,
    plan: typeof plan === 'string' && plan !== '' ? plan : null,
  }
}

/** How far past the login's end an access token may run before that end is taken as stale. */
const CLAUDE_LOGIN_END_SLACK_MS = 3 * 24 * 60 * 60 * 1000

/** Reads the login only on Windows, for loginBehindTheKey. */
export function claudeLoginStateWithAKey(
  reader: KeychainReader = defaultKeychainReader,
  clock: () => number = Date.now,
  platform: NodeJS.Platform = process.platform,
): AuthState {
  let behind: boolean | undefined
  if (platform === 'win32') {
    try {
      behind = claudeLoginFacts(reader(), clock()) !== null
    } catch {
      behind = undefined
    }
  }
  return {
    state: 'usable',
    login: 'api-key',
    expiresAt: null,
    ...(behind === undefined ? {} : { loginBehindTheKey: behind }),
  }
}

/**
 * A saved key wins, since a launch runs on it. A throwing key provider propagates. No token is
 * returned.
 */
export function claudeLoginState(
  reader: KeychainReader = defaultKeychainReader,
  apiKey?: ClaudeApiKeyProvider,
  clock: () => number = Date.now,
  platform: NodeJS.Platform = process.platform,
  env: NodeJS.ProcessEnv = process.env,
  home: string = homedir(),
  /** How the person runs Claude Code here ({@link claudeCommandIn}), asked only to say it. */
  command: () => string = () => 'claude',
): AuthState {
  if (apiKey?.()) {
    return claudeLoginStateWithAKey(reader, clock, platform)
  }
  const now = clock()
  const raw = reader()
  const facts = claudeLoginFacts(raw, now)
  if (facts === null) {
    const why = claudeLoginAbsence(raw, now, platform, env, home)
    return { state: 'absent', reason: claudeAbsenceSaid(why, platform, command()), why }
  }
  return {
    state: 'usable',
    login: 'account',
    ...(facts.plan === null ? {} : { plan: facts.plan }),
    expiresAt: facts.expiresAt,
  }
}

/** Re-reads the login on every call, so an expired or replaced token is not reused. */
export function claudeKeychainTokenProvider(
  reader: KeychainReader = defaultKeychainReader,
  clock: () => number = Date.now,
): ClaudeAuthTokenProvider {
  return () => {
    const parsed = parseClaudeOAuthToken(reader(), clock())
    return parsed ? parsed.accessToken : null
  }
}

/** The token a launch runs on, read the launch's way ({@link defaultKeychainReaderForALaunch}). */
export function claudeKeychainTokenProviderForALaunch(
  reader: KeychainReaderAsync = defaultKeychainReaderForALaunch,
  clock: () => number = Date.now,
): ClaudeAuthTokenProviderAsync {
  return claudeKeychainTokenProviderAsync(reader, clock)
}

/** Shares parseClaudeOAuthToken with the synchronous provider, so both read a blob the same way. */
export function claudeKeychainTokenProviderAsync(
  reader: KeychainReaderAsync = defaultKeychainReaderAsync,
  clock: () => number = Date.now,
): ClaudeAuthTokenProviderAsync {
  return async () => {
    const parsed = parseClaudeOAuthToken(await reader(), clock())
    return parsed ? parsed.accessToken : null
  }
}

/**
 * Never refreshes the token itself: two clients rotating one refresh token break the login.
 * Claude Code renews it (`login-renewal.ts`).
 */
export function claudeAuthHealth(
  provider: ClaudeAuthTokenProvider,
  apiKey?: ClaudeApiKeyProvider,
  /** How the person runs Claude Code here ({@link claudeCommandIn}), asked only to say it. */
  command?: () => string,
): AuthHealth {
  // A set key is what a launch runs on, so the login is not read.
  if (apiKey?.()) return { ok: true }
  return provider()
    ? { ok: true }
    : {
        ok: false,
        reason: whyNoClaudeLogin(command === undefined ? {} : { command }),
      }
}

/** {@link claudeAuthHealth}, reading the login without blocking the thread. */
export async function claudeAuthHealthAsync(
  provider: ClaudeAuthTokenProviderAsync,
  apiKey?: ClaudeApiKeyProviderAsync,
  /** How the person runs Claude Code here ({@link claudeCommandIn}), asked only to say it. */
  command?: () => string,
): Promise<AuthHealth> {
  if (await apiKey?.()) return { ok: true }
  return (await provider())
    ? { ok: true }
    : {
        ok: false,
        reason: whyNoClaudeLogin(command === undefined ? {} : { command }),
      }
}

/**
 * The sentence shown when there is neither a key nor a usable login. On Windows it reads Claude
 * Code's credentials file to tell expired, absent and unreadable apart.
 */
export function whyNoClaudeLogin({
  platform = process.platform,
  env = process.env,
  home = homedir(),
  now = Date.now(),
  command = () => 'claude',
}: {
  readonly platform?: NodeJS.Platform
  readonly env?: NodeJS.ProcessEnv
  readonly home?: string
  readonly now?: number
  /** How the person runs Claude Code here ({@link claudeCommandIn}). */
  readonly command?: () => string
} = {}): string {
  if (platform !== 'win32') return claudeAbsenceSaid('no-login', platform, command())
  let raw: string | null
  try {
    raw = claudeCredentialsFileReader(env, home)()
  } catch {
    raw = null
  }
  return claudeAbsenceSaid(claudeLoginAbsence(raw, now, platform, env, home), platform, command())
}

function claudeLoginAbsence(
  raw: string | null,
  now: number,
  platform: NodeJS.Platform,
  env: NodeJS.ProcessEnv,
  home: string,
): LoginAbsence {
  if (platform === 'win32') {
    // A file that is there but gave nothing, or nothing whole (locked, too large, mid-write), is
    // not a person who never signed in.
    const unreadable =
      raw === null ? existsSync(claudeCredentialsFilePath(env, home)) : !parsesAsJson(raw)
    if (unreadable) return 'unreadable'
  }
  return loginHasExpired(raw, now) ? 'expired' : 'no-login'
}

/** A login with an access token whose time has passed: one Claude Code can renew. */
function loginHasExpired(raw: string | null, now: number): boolean {
  const oauth = claudeOAuthRecord(raw)
  return (
    oauth !== null &&
    typeof oauth['accessToken'] === 'string' &&
    oauth['accessToken'] !== '' &&
    typeof oauth['expiresAt'] === 'number' &&
    oauth['expiresAt'] <= now
  )
}

/** What a conversation says when the person's own Claude Code renewed their expired login for it. */
export const CLAUDE_LOGIN_RENEWED =
  'BroCrew renewed your Claude Code login by running `claude` once.'

/** What a launch says when the login had expired and could not be renewed: running Claude Code did not renew it, or none was found. */
export function claudeLoginNotRenewed(
  why: 'not-renewed' | 'not-installed',
  platform: NodeJS.Platform = process.platform,
  /** How the person runs Claude Code here ({@link claudeCommandIn}). */
  command = 'claude',
): string {
  const run =
    platform === 'win32'
      ? `open PowerShell and run \`${command}\``
      : `run \`${command}\` in a terminal`
  return why === 'not-installed'
    ? `Couldn't renew Claude sign-in: Claude Code wasn't found. Install it, then ${run}, log in again if it asks, or open Providers.`
    : `Couldn't renew Claude sign-in. To renew it, ${run}, log in again if it asks, or open Providers.`
}

function parsesAsJson(text: string): boolean {
  try {
    JSON.parse(text)
    return true
  } catch {
    return false
  }
}

/** A Mac has one sentence for every absence. */
function claudeAbsenceSaid(why: LoginAbsence, platform: NodeJS.Platform, command: string): string {
  const run = `\`${command}\``
  // The command stays named: a new shell may not find `claude`. The API-key route is Providers.
  if (platform !== 'win32') {
    return `Claude sign-in needs attention. Open Providers, or run ${run} in a terminal and log in.`
  }
  switch (why) {
    case 'unreadable':
      return `Couldn't read Claude sign-in. Try again, or open PowerShell, run ${run} and log in.`
    case 'expired':
      return `Claude sign-in expired. Open PowerShell and run ${run} once, log in if it asks, or open Providers.`
    case 'no-login':
      return `Claude isn't signed in. Open Providers, or open PowerShell, run ${run} and log in.`
  }
}

/**
 * The Claude Code BroBot found, by its path and safe for the shell, so it runs even when its
 * folder is not on a new shell's PATH; else `claude`.
 */
export function claudeCommandIn(program: string | null, platform: NodeJS.Platform): string {
  // eslint-disable-next-line no-control-regex -- a path with a line break or a control character cannot be typed
  if (program === null || /[\u0000-\u001f\u007f-\u009f\u2028\u2029]/.test(program)) return 'claude'
  if (program === '') return 'claude'
  if (platform === 'win32') {
    // Single quotes: inside double quotes PowerShell expands `$` and the backtick. It reads the
    // curly single quotes as quotes too, and doubling any of them writes it.
    return `& '${program.replace(/['\u2018\u2019\u201a\u201b]/g, (quote) => quote + quote)}'`
  }
  // Bare only from the root and in plain characters, so no shell reads anything into it.
  return /^\/[\w@%+=:,./-]*$/.test(program) ? program : `'${program.replaceAll("'", "'\\''")}'`
}

export function claudeSetup(
  platform: NodeJS.Platform = process.platform,
  program: string | null = null,
): ProviderSetup {
  const docs = 'https://code.claude.com/docs/en/setup'
  const windows = platform === 'win32'
  return {
    tool: 'Claude Code',
    install: windows
      ? { command: 'irm https://claude.ai/install.ps1 | iex', docs }
      : { command: 'curl -fsSL https://claude.ai/install.sh | bash', docs },
    signInCommand: claudeCommandIn(program, platform),
    signInInstructions: 'Type /login in Claude Code, then come back.',
    platform: windows ? 'Windows' : 'macOS',
    shell: windows ? 'PowerShell' : 'Terminal',
  }
}
