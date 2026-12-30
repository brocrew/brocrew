import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { claudeLoginAccount } from '../src/claude/login-account'

let folder: string
beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), 'whose-claude-login-'))
})
afterEach(() => {
  rmSync(folder, { recursive: true, force: true })
})

/** A stand-in Claude Code that notes how it was started and prints `status`. */
function program(status: string, exit = 0): string {
  const at = join(folder, 'claude')
  writeFileSync(
    at,
    `#!/bin/sh\nprintf '%s|%s|%s|%s' "$*" "$CLAUDE_CODE_OAUTH_TOKEN" "$ANTHROPIC_API_KEY" "$ANTHROPIC_BASE_URL" > '${folder}/started'\nprintf '%s' '${status}'\nexit ${String(exit)}\n`,
  )
  chmodSync(at, 0o755)
  return at
}
const SIGNED_IN = {
  loggedIn: true,
  authMethod: 'claude.ai',
  email: 'made-up@example.com',
  orgId: 'org-1',
  orgName: 'Made-up',
}

it.skipIf(process.platform === 'win32')(
  'answers fingerprints of the account here, asked without a credential or route of this app',
  async () => {
    const at = program(JSON.stringify(SIGNED_IN))
    const env = {
      PATH: process.env['PATH'],
      CLAUDE_CODE_OAUTH_TOKEN: 'made-up',
      ANTHROPIC_API_KEY: 'made-up',
      ANTHROPIC_BASE_URL: 'http://127.0.0.1:1',
    }
    const said = await claudeLoginAccount({ findProgram: () => at, env })
    const fingerprint = expect.stringMatching(/^[0-9a-f]{64}$/)
    expect(said).toEqual({ email: fingerprint, organization: fingerprint })
    expect(readFileSync(join(folder, 'started'), 'utf8')).toBe(
      '--setting-sources= auth status --json|||',
    )
  },
)

it.skipIf(process.platform === 'win32')('tells accounts apart, and only accounts', async () => {
  const of = (status: object) => {
    const at = program(JSON.stringify({ ...SIGNED_IN, ...status }))
    return claudeLoginAccount({ findProgram: () => at, env: {} })
  }
  const first = await of({})
  expect(await of({ planTier: 'another', orgName: 'Renamed' })).toEqual(first)
  const another = await of({ email: 'someone-else@example.com' })
  expect(another?.organization).toBe(first?.organization)
  expect(another?.email).not.toBe(first?.email)
  const elsewhere = await of({ orgId: 'org-2' })
  expect(elsewhere?.email).toBe(first?.email)
  expect(elsewhere?.organization).not.toBe(first?.organization)
  expect(await of({ orgId: undefined })).toEqual({ email: first?.email })
})

it.skipIf(process.platform === 'win32')('gives up on one that hangs', async () => {
  const at = join(folder, 'claude')
  writeFileSync(at, '#!/bin/sh\nexec sleep 30\n')
  chmodSync(at, 0o755)
  expect(
    await claudeLoginAccount({ findProgram: () => at, env: process.env, timeLimitMs: 50 }),
  ).toBe(null)
})

it.skipIf(process.platform === 'win32').each([
  ['signed out', JSON.stringify({ ...SIGNED_IN, loggedIn: false }), 0],
  ['on a key', JSON.stringify({ ...SIGNED_IN, authMethod: 'api_key' }), 0],
  ['with no email', JSON.stringify({ loggedIn: true, authMethod: 'claude.ai' }), 0],
  ['an older one that prints words', 'Logged in as someone', 0],
  ['one that fails', JSON.stringify(SIGNED_IN), 1],
])('names nobody for %s', async (_what, status, exit) => {
  const at = program(status, exit)
  expect(await claudeLoginAccount({ findProgram: () => at, env: {} })).toBeNull()
})

it('names nobody where there is no Claude Code', async () => {
  expect(await claudeLoginAccount({ findProgram: () => null })).toBeNull()
})
