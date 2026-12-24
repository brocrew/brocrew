import { type Stats, lstatSync, readFileSync, statSync } from 'node:fs'
import { readFile, stat } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { AuthUnavailableError, type AuthHealth } from '../internal/auth'
import { exactLstatOrNull } from '../internal/provider-home'
import { nativeAccountTag } from './account-identity'
import { isRecord } from '../wire-values'

/**
 * No Codex sign-in to copy into a profile. Its own class so auth-policy.ts
 * reports 'no-copy' instead of asking to sign in again.
 */
export class NoCodexSignInOnThisComputerError extends AuthUnavailableError {
  constructor(message: string) {
    super('codex', message)
    this.name = 'NoCodexSignInOnThisComputerError'
  }
}

/**
 * dev and ino name the file; size and mtimeNs change when it is rewritten in place. Exact integers
 * in decimal, so the identity also crosses a link as JSON.
 */
export interface CodexCopyIdentity {
  readonly dev: string
  readonly ino: string
  readonly size: string
  readonly mtimeNs: string
}

/**
 * Codex's own auth probe answered 'stale' for this home's sign-in. Its own class
 * because a fresher copy can fix it.
 */
export class CodexRefusedItsSignInError extends AuthUnavailableError {
  /** The copy held at launch if still unchanged when Codex refused; else null (unknown). */
  readonly refusedCopy: CodexCopyIdentity | null

  constructor(message: string, refusedCopy: CodexCopyIdentity | null) {
    super('codex', message)
    this.name = 'CodexRefusedItsSignInError'
    this.refusedCopy = refusedCopy
  }
}

const CODEX_AUTH_FILE = 'auth.json'

export function personalCodexAuthPath(): string {
  return join(homedir(), '.codex', CODEX_AUTH_FILE)
}

/** Null unless auth.json is a regular file; a link counts as none. */
export function codexCopyIdentityIn(providerHome: string): CodexCopyIdentity | null {
  const held = exactLstatOrNull(join(providerHome, CODEX_AUTH_FILE))
  if (held === null || !held.isFile()) return null
  return {
    dev: String(held.dev),
    ino: String(held.ino),
    size: String(held.size),
    mtimeNs: String(held.mtimeNs),
  }
}

/** Whether two looks at a home found the same copy, unchanged; never where either found none. */
export function isTheSameCodexCopy(
  one: CodexCopyIdentity | null | undefined,
  other: CodexCopyIdentity | null | undefined,
): boolean {
  return (
    one !== null &&
    one !== undefined &&
    other !== null &&
    other !== undefined &&
    one.dev === other.dev &&
    one.ino === other.ino &&
    one.size === other.size &&
    one.mtimeNs === other.mtimeNs
  )
}

export function readOrNull(path: string): Buffer | null {
  try {
    return readFileSync(path)
  } catch {
    return null
  }
}

/** ok when auth.json is a regular file or a link to one; its content is not read. */
export function codexAuthHealth(providerHome: string): AuthHealth {
  const dest = join(providerHome, CODEX_AUTH_FILE)
  const stat = statOrNull(dest)
  if (!stat) return { ok: false, reason: `no managed Codex auth.json in ${providerHome}` }
  if (!stat.isFile())
    return { ok: false, reason: `Codex auth.json is not a regular file (e.g. a directory)` }
  return { ok: true }
}

const CODEX_AUTH_FILE_MAX = 1024 * 1024

/**
 * The account id (or 'api-key'), never a token, so renewals keep the same name.
 * Null means cannot tell, not a change.
 */
export async function codexAccountIn(providerHome: string): Promise<string | null> {
  try {
    const file = join(providerHome, CODEX_AUTH_FILE)
    // A link is followed: an agent's auth.json is usually a link to the workspace sign-in.
    const found = await stat(file)
    if (!found.isFile() || found.size > CODEX_AUTH_FILE_MAX) return null
    return codexAccountOf(await readFile(file, 'utf8'))
  } catch {
    return null
  }
}

/** Synchronous {@link codexAccountIn}. */
export function codexAccountInNow(providerHome: string): string | null {
  return codexLoginInNow(providerHome)?.account ?? null
}

/** The account a sign-in file is for, and which sign-in it came from. */
export interface CodexLogin {
  /** As {@link codexAccountOf} names it. */
  readonly account: string
  /** Codex writes a new one at each sign-in and keeps it through renewals; older files have none. */
  readonly signIn: string | null
}

export function codexLoginInNow(providerHome: string): CodexLogin | null {
  try {
    const file = join(providerHome, CODEX_AUTH_FILE)
    const found = statSync(file)
    if (!found.isFile() || found.size > CODEX_AUTH_FILE_MAX) return null
    const text = readFileSync(file, 'utf8')
    const account = codexAccountOf(text)
    if (account === null) return null
    const json: unknown = JSON.parse(text)
    const tokens = isRecord(json) ? json['tokens'] : undefined
    const signIn = isRecord(tokens) ? tokens['login_owner_id'] : undefined
    return { account, signIn: typeof signIn === 'string' ? signIn : null }
  } catch {
    return null
  }
}

/** Whether a program started on the one refuses its own requests on the other, as Codex does. */
export function isANewCodexLogin(launched: CodexLogin, now: CodexLogin): boolean {
  return now.account !== launched.account || (now.signIn !== null && now.signIn !== launched.signIn)
}

/** The sign-in a home holds, named as a running conversation's `signInTag`; null for a key or none. */
export function codexSignInTagIn(providerHome: string): string | null {
  const account = codexAccountInNow(providerHome)
  return account === null || account === 'api-key' ? null : nativeAccountTag(account)
}

/** By auth_mode; a file without one is read by which credential it holds. */
export function codexAccountOf(text: string): string | null {
  let json: unknown
  try {
    json = JSON.parse(text)
  } catch {
    return null
  }
  if (!isRecord(json)) return null
  const mode = json['auth_mode']
  const tokens = json['tokens']
  const account = isRecord(tokens) ? tokens['account_id'] : undefined
  const key = json['OPENAI_API_KEY']
  if (mode === 'apikey' || (mode === undefined && typeof key === 'string' && key !== '')) {
    return typeof key === 'string' && key !== '' ? 'api-key' : null
  }
  if ((mode === 'chatgpt' || mode === undefined) && typeof account === 'string' && account !== '') {
    return account
  }
  return null
}

/** From the file's last_refresh, not its mtime, which for a copy is when it was copied. */
export function codexRefreshedAt(text: string): number | null {
  let json: unknown
  try {
    json = JSON.parse(text)
  } catch {
    return null
  }
  const said = isRecord(json) ? json['last_refresh'] : undefined
  const at = typeof said === 'string' ? Date.parse(said) : Number.NaN
  return Number.isFinite(at) ? at : null
}

export function statOrNull(path: string): Stats | null {
  try {
    return statSync(path)
  } catch {
    return null
  }
}

export function lstatOrNull(path: string): Stats | null {
  try {
    return lstatSync(path)
  } catch {
    return null
  }
}
