import {
  chmodSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { codexAuthHealth } from '../src/codex/auth'
import {
  claudeAuthHealthAsync,
  claudeKeychainTokenProvider,
  parseClaudeOAuthToken,
} from '../src/claude/auth'

/**
 * Auth-inheritance unit tests (022). No live secret: the Keychain is a mocked
 * reader seam and Codex auth lives in throwaway temp dirs — `pnpm run ci`
 * never touches the real Keychain or `~/.codex`.
 */

const NOW = 1_700_000_000_000
const blob = (over: Record<string, unknown> = {}): string =>
  JSON.stringify({
    claudeAiOauth: {
      accessToken: 'sk-ant-oat01-ACCESS',
      refreshToken: 'sk-ant-ort01-REFRESH-MUST-NOT-SURFACE',
      expiresAt: NOW + 60_000,
      scopes: ['user:inference'],
      ...over,
    },
  })

describe('parseClaudeOAuthToken (022)', () => {
  it('extracts only the current access token (never the refresh token)', () => {
    const parsed = parseClaudeOAuthToken(blob(), NOW)
    expect(parsed?.accessToken).toBe('sk-ant-oat01-ACCESS')
    // The parsed shape has no refresh field at all — it cannot leak.
    expect(JSON.stringify(parsed)).not.toContain('REFRESH')
  })

  it('returns the token when there is no expiry', () => {
    expect(parseClaudeOAuthToken(blob({ expiresAt: undefined }), NOW)?.accessToken).toBe(
      'sk-ant-oat01-ACCESS',
    )
  })

  it('returns null for an expired token', () => {
    expect(parseClaudeOAuthToken(blob({ expiresAt: NOW - 1 }), NOW)).toBeNull()
  })

  it('returns null for absent / malformed / shape-mismatched blobs', () => {
    expect(parseClaudeOAuthToken(null, NOW)).toBeNull()
    expect(parseClaudeOAuthToken('not json', NOW)).toBeNull()
    expect(parseClaudeOAuthToken('{}', NOW)).toBeNull()
    expect(parseClaudeOAuthToken(JSON.stringify({ claudeAiOauth: {} }), NOW)).toBeNull()
  })
})

describe('claudeKeychainTokenProvider (022)', () => {
  it('yields the access token from the (mocked) Keychain and re-reads on every call', () => {
    let reads = 0
    const provider = claudeKeychainTokenProvider(
      () => {
        reads++
        return blob()
      },
      () => NOW,
    )
    expect(provider()).toBe('sk-ant-oat01-ACCESS')
    expect(provider()).toBe('sk-ant-oat01-ACCESS')
    expect(reads).toBe(2) // re-read each dispatch so an expired token is never reused
  })

  it('yields null when the login is absent or expired', () => {
    expect(
      claudeKeychainTokenProvider(
        () => null,
        () => NOW,
      )(),
    ).toBeNull()
    expect(
      claudeKeychainTokenProvider(
        () => blob({ expiresAt: NOW - 1 }),
        () => NOW,
      )(),
    ).toBeNull()
  })

  it('claudeAuthHealthAsync reflects token availability', async () => {
    expect(await claudeAuthHealthAsync(async () => 'tok')).toEqual({ ok: true })
    const bad = await claudeAuthHealthAsync(async () => null)
    expect(bad.ok).toBe(false)
    // 098: the reason has to be ACTIONABLE, not just present. The old one — "personal Claude login
    // unavailable or expired" — is what the app said while the machine login was healthy and one
    // refresh away, which is the common case: the Keychain access token measured 29 minutes of life
    // with a four-week refresh token beside it. So the assertion is on the instruction, because
    // that is the part a user needs and the part a reword could quietly drop.
    expect(bad.reason).toMatch(/run `claude`/i)
    // Windows can have no file login yet, rather than an expired Mac keychain login.
    expect(bad.reason).toMatch(process.platform === 'win32' ? /isn't signed in/ : /needs attention/)
    // ⚠️ And it must NOT tell them to sign in again — there is nothing here to sign into, and
    // sending someone to a login flow to fix an expired cache is how you lose an account.
    expect(bad.reason).not.toMatch(/sign in again/i)
  })
})

describe('codexAuthHealth (022)', () => {
  let home: string
  beforeEach(() => {
    home = mkdtempSync(join(tmpdir(), 'brobot-codex-health-'))
  })
  afterEach(() => {
    rmSync(home, { recursive: true, force: true })
  })

  it('ok when a 0600 regular auth.json is present', () => {
    writeFileSync(join(home, 'auth.json'), 'x', { mode: 0o600 })
    expect(codexAuthHealth(home)).toEqual({ ok: true })
  })

  it('not ok when auth.json is absent', () => {
    const health = codexAuthHealth(home)
    expect(health.ok).toBe(false)
    expect(health.reason).toMatch(/no managed Codex auth\.json/)
  })

  it.skipIf(process.platform === 'win32')(
    'accepts a readable file without changing its permissions',
    () => {
      writeFileSync(join(home, 'auth.json'), 'x', { mode: 0o644 })
      chmodSync(join(home, 'auth.json'), 0o644)
      expect(codexAuthHealth(home)).toEqual({ ok: true })
      expect(lstatSync(join(home, 'auth.json')).mode & 0o777).toBe(0o644)
    },
  )

  it('ok when auth.json is a link the person made to a sign-in file', () => {
    const target = join(home, 'real')
    writeFileSync(target, 'x', { mode: 0o600 })
    symlinkSync(target, join(home, 'auth.json'))
    expect(codexAuthHealth(home)).toEqual({ ok: true })
  })

  it('reports a 0600 DIRECTORY as unhealthy — auth.json must be a regular file (027 P1-H)', () => {
    const dir = join(home, 'auth.json')
    mkdirSync(dir)
    chmodSync(dir, 0o600)
    const health = codexAuthHealth(home)
    expect(health.ok).toBe(false)
    expect(health.reason).toMatch(/regular file/)
  })
})
