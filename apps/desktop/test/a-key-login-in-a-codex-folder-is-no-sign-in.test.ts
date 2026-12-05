import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AuthState } from '@brobot2/runtime'
import type { ProviderHomePaths } from '@brobot2/runtime/provider-module'
import { checkCodexSignIn } from '../src/main/connections/codex/subscription'

// The probe is the only part made up: it answers what Codex would, for the folder it is asked about.
const probe = vi.hoisted(() => vi.fn<() => Promise<AuthState>>())
vi.mock('@brobot2/runtime/codex', async (original) => ({
  ...(await original<typeof import('@brobot2/runtime/codex')>()),
  probeCodexAuthInHome: probe,
}))

/**
 * RC 0.2.47: with no Codex sign-in anywhere, the pickers offered "ChatGPT · Ready". An older build
 * had logged a saved key into the folder's auth.json, and the check read that key login as the
 * subscription. A key login is no sign-in unless the workspace keeps one behind it.
 */
let managedRoot: string
beforeEach(() => {
  managedRoot = mkdtempSync(join(tmpdir(), 'fictional-codex-key-login-'))
  probe.mockReset()
})
afterEach(() => rmSync(managedRoot, { recursive: true, force: true }))

const seams = () => ({
  paths: { managedRoot } as ProviderHomePaths,
  command: () => 'fictional-codex',
})
const folder = () => join(managedRoot, 'fictional-profile-home')

/** The workspace keeps a sign-in of its own beside the homes. */
function theWorkspaceKeepsASignIn(): void {
  const kept = join(managedRoot, 'codex-sign-ins', 'workspace')
  mkdirSync(kept, { recursive: true })
  writeFileSync(join(kept, 'auth.json'), '{"fictional":"workspace sign-in"}')
}

const ON_A_KEY: AuthState = { state: 'usable', login: 'api-key', expiresAt: null }

describe('a Codex folder that holds a key login', () => {
  it('is no sign-in when the workspace keeps none: a definite "no Codex sign-in yet"', async () => {
    probe.mockResolvedValue(ON_A_KEY)
    const answer = await checkCodexSignIn(seams(), folder())
    expect(answer).toMatchObject({ state: 'absent' })
    expect(answer).not.toHaveProperty('why')
    expect((answer as { reason: string }).reason).toMatch(/no Codex sign-in yet/i)
  })

  it('stays as it was when the workspace keeps a sign-in behind the key login', async () => {
    theWorkspaceKeepsASignIn()
    probe.mockResolvedValue(ON_A_KEY)
    expect(await checkCodexSignIn(seams(), folder())).toEqual({
      ...ON_A_KEY,
      loginBehindTheKey: true,
      notTheProgramLogin: true,
    })
  })
})

describe('the rest of what the check answers', () => {
  it('leaves a ChatGPT sign-in as it was', async () => {
    const signedIn: AuthState = { state: 'usable', login: 'account', expiresAt: null }
    probe.mockResolvedValue(signedIn)
    expect(await checkCodexSignIn(seams(), folder())).toEqual(signedIn)
  })

  it.each([
    { state: 'unknown', reason: 'Fictional: Codex did not answer.' },
    { state: 'stale', reason: 'Fictional: the sign-in expired.' },
    { state: 'absent', reason: 'Fictional: no sign-in.' },
  ] as const)('passes a $state read through unchanged', async (read) => {
    probe.mockResolvedValue(read)
    expect(await checkCodexSignIn(seams(), folder())).toEqual(read)
  })
})
