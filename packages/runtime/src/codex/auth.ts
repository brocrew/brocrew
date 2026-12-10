import { writeAtomicallySync } from '../atomic-write'
import { type Stats, lstatSync, readFileSync, statSync, unlinkSync } from 'node:fs'
import { readFile, stat } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { AuthUnavailableError, type AuthHealth, type ReprovisionOutcome } from '../internal/auth'
import {
  exactLstatOrNull,
  isTheSameFile,
  requireUnderManagedRoot,
  withProviderHomeLock,
} from '../internal/provider-home'
import { transientSetupFailureOf } from '../runtime'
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

/** dev and ino name the file; size and mtimeNs change when it is rewritten in place. */
export interface CodexCopyIdentity {
  readonly dev: bigint
  readonly ino: bigint
  readonly size: bigint
  readonly mtimeNs: bigint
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

export function aNewerCodexSignInIsAvailable(
  providerHome: string,
  source = personalCodexAuthPath(),
): boolean {
  const from = statOrNull(source)
  if (from === null || !from.isFile()) return false
  const dest = join(providerHome, CODEX_AUTH_FILE)
  const to = statOrNull(dest)
  if (to !== null && (!to.isFile() || from.mtimeMs <= to.mtimeMs)) return false
  const incoming = readFileSync(source)
  const account = codexAccountOf(incoming.toString('utf8'))
  if (account === null || account === 'api-key') return false
  if (to === null) return true
  const existing = readFileSync(dest)
  return !existing.equals(incoming) && codexAccountOf(existing.toString('utf8')) !== 'api-key'
}

/**
 * Copies the computer's auth.json content (no link) into a home with none, at 0600.
 * Without one, copies fallbackAuthPath. Both copies share one refresh token,
 * so whichever renews first spends the other's.
 */
export async function provisionCodexAuth(
  providerHome: string,
  opts: {
    sourceAuthPath?: string
    managedRoot?: string
    fallbackAuthPath?: string
  } = {},
): Promise<void> {
  const source = opts.sourceAuthPath ?? personalCodexAuthPath()
  if (opts.managedRoot !== undefined) requireUnderManagedRoot(opts.managedRoot, providerHome)
  await provisionCodexAuthLocked(providerHome, source, opts.fallbackAuthPath)
}

/** Null when absent; retries a read that catches the file mid-rewrite. */
export function fallbackSignIn(path: string): Buffer | null {
  const unusable = (why: string, error?: unknown): Error => {
    if (error !== undefined && transientSetupFailureOf(error) !== null) return error as Error
    return new AuthUnavailableError(
      'codex',
      `BroBot's own Codex sign-in ${why}: ${path}` +
        (error === undefined ? '' : ` (${error instanceof Error ? error.message : String(error)})`),
    )
  }
  const absent = (error: unknown): boolean =>
    isRecord(error) && (error['code'] === 'ENOENT' || error['code'] === 'ENOTDIR')
  for (let attempt = 1; ; attempt += 1) {
    let data: Buffer
    try {
      const found = statSync(path)
      if (!found.isFile() || found.size > CODEX_AUTH_FILE_MAX) throw unusable('is not a file')
      data = readFileSync(path)
    } catch (error) {
      if (absent(error)) return null
      if (error instanceof AuthUnavailableError) throw error
      throw unusable('could not be read', error)
    }
    try {
      const parsed: unknown = JSON.parse(data.toString('utf8'))
      if (isRecord(parsed) && !Array.isArray(parsed)) return data
    } catch {
      // Not whole yet: read again.
    }
    if (attempt === 3) throw unusable('could not be read whole')
  }
}

function theSignInToCopy(source: string, fallback: string | undefined): Buffer {
  try {
    return readFileSync(source)
  } catch (error) {
    if (!(isRecord(error) && error['code'] === 'ENOENT') || fallback === undefined) throw error
    const own = fallbackSignIn(fallback)
    if (own === null) throw error
    return own
  }
}

async function provisionCodexAuthLocked(
  providerHome: string,
  source: string,
  fallback: string | undefined,
): Promise<void> {
  await withProviderHomeLock(providerHome, () => {
    const dest = join(providerHome, CODEX_AUTH_FILE)

    // Existing copies can have rotated independently; provisioning leaves them alone.
    const destStat = statOrNull(dest)
    // A link that leads nowhere is no sign-in: it goes, and a fresh copy takes its place.
    if (destStat === null && lstatOrNull(dest)?.isSymbolicLink()) unlinkSync(dest)
    if (destStat) {
      if (!destStat.isFile()) {
        throw new AuthUnavailableError('codex', `profile auth.json is not a regular file: ${dest}`)
      }
      return
    }

    let data: Buffer
    try {
      // Read the CONTENT; the profile is never symlinked to it.
      data = theSignInToCopy(source, fallback)
    } catch (error) {
      // BroBot's own sign-in was there and could not be used: said as it came.
      if (error instanceof AuthUnavailableError) throw error
      // Missing and no fallback to copy: the computer has no Codex sign-in.
      if (isRecord(error) && error['code'] === 'ENOENT') {
        throw new NoCodexSignInOnThisComputerError(
          `personal Codex auth.json not found at ${source}` +
            (fallback === undefined ? '' : `, and BroBot's own has none at ${fallback}`),
        )
      }
      // Out of resources (EMFILE etc.) is not a missing file: rethrown for the caller to word.
      if (transientSetupFailureOf(error) !== null) throw error
      throw new AuthUnavailableError('codex', `personal Codex auth.json not found at ${source}`)
    }
    writeAtomicallySync(dest, data, { exclusive: true })
  })
}

/** Null unless auth.json is a regular file; a link counts as none. */
export function codexCopyIdentityIn(providerHome: string): CodexCopyIdentity | null {
  const held = exactLstatOrNull(join(providerHome, CODEX_AUTH_FILE))
  if (held === null || !held.isFile()) return null
  return { dev: held.dev, ino: held.ino, size: held.size, mtimeNs: held.mtimeNs }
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
    isTheSameFile(one, other) &&
    one.size === other.size &&
    one.mtimeNs === other.mtimeNs
  )
}

/**
 * Run with the home's app-servers stopped. stillWanted and, with newerOnly,
 * freshness are checked under the home lock.
 */
export async function reprovisionCodexAuth(
  providerHome: string,
  opts: { sourceAuthPath?: string; newerOnly?: boolean; stillWanted?: () => boolean } = {},
): Promise<ReprovisionOutcome> {
  const source = opts.sourceAuthPath ?? personalCodexAuthPath()
  return await withProviderHomeLock(providerHome, () => {
    if (opts.stillWanted?.() === false) return 'unchanged'
    const dest = join(providerHome, CODEX_AUTH_FILE)

    // A directory here is no sign-in. A link is replaced by the copy: `rename` replaces the link
    // itself, never the file it leads to.
    const destStat = lstatOrNull(dest)
    if (opts.newerOnly && !aNewerCodexSignInIsAvailable(providerHome, source)) return 'unchanged'
    if (destStat && !destStat.isFile() && !destStat.isSymbolicLink()) {
      throw new AuthUnavailableError('codex', `profile auth.json is not a regular file: ${dest}`)
    }

    let data: Buffer
    try {
      data = readFileSync(source) // the CONTENT, never a symlink to it
    } catch (error) {
      // Out of resources is not a missing file: rethrown for the caller to word.
      if (transientSetupFailureOf(error) !== null) throw error
      throw new AuthUnavailableError(
        'codex',
        `personal Codex auth.json not found at ${source} — sign in with the codex CLI first, then try again`,
      )
    }

    if (opts.newerOnly) {
      const account = codexAccountOf(data.toString('utf8'))
      if (account === null || account === 'api-key') return 'unchanged'
    }

    // Report an identical copy as unchanged so a re-copy button does not claim work it did not do.
    const existing = destStat?.isFile() ? readOrNull(dest) : null
    if (existing && existing.equals(data)) return 'unchanged'

    writeAtomicallySync(dest, data)
    return 'replaced'
  })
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
  try {
    const file = join(providerHome, CODEX_AUTH_FILE)
    const found = statSync(file)
    if (!found.isFile() || found.size > CODEX_AUTH_FILE_MAX) return null
    return codexAccountOf(readFileSync(file, 'utf8'))
  } catch {
    return null
  }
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
