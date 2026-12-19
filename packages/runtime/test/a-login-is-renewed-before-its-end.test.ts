import { describe, expect, it } from 'vitest'
import {
  CLAUDE_RENEWAL_ARGS,
  claudeLoginKeeping,
  type ARunEnded,
  type ClaudeLoginRenewal,
} from '../src/claude/login-renewal'

/**
 * A running Claude process never refreshes the access token it was started with, so the app renews
 * the login a little before it ends, at a quiet moment. This is the app's half: when the login
 * ends, and one early renewal that says in a line what happened to the end and to the old token.
 * Every login here is made up, and the program that is run is a stand-in.
 */

const OLD = 'sk-ant-oat01-OLD-TOKEN'
const NEW = 'sk-ant-oat01-NEW-TOKEN'
const login = (accessToken: string, expiresAt: number): string =>
  JSON.stringify({ claudeAiOauth: { accessToken, refreshToken: 'fake-refresh', expiresAt } })
const ENDS = Date.UTC(2026, 11, 18, 14, 47, 30)
const LATER = ENDS + 8 * 60 * 60 * 1000

function keeping(options: {
  logins: (string | null)[]
  renewal: ClaudeLoginRenewal
  oldTokenRun?: ARunEnded
}) {
  const reads = [...options.logins]
  const runs: { token: string | undefined; args: readonly string[] }[] = []
  const keeping = claudeLoginKeeping({
    readLogin: async () => reads.shift() ?? null,
    renew: async () => options.renewal,
    findProgram: () => '/fictional/claude',
    platform: 'darwin',
    env: {},
    run: async (_program, args, { env }) => {
      runs.push({ token: env['CLAUDE_CODE_OAUTH_TOKEN'], args })
      return options.oldTokenRun ?? { code: 0, timedOut: false }
    },
  })
  return { keeping, runs }
}

describe('when the login ends', () => {
  it('says so from the login stored now, and says nothing when there is none', async () => {
    expect(await keeping({ logins: [login(OLD, ENDS)], renewal: 'renewed' }).keeping.ends()).toBe(
      ENDS,
    )
    expect(await keeping({ logins: [null], renewal: 'renewed' }).keeping.ends()).toBeNull()
  })
})

describe('one early renewal', () => {
  it('says the end before and after, and that the old token is still accepted', async () => {
    const { keeping: one, runs } = keeping({
      logins: [login(OLD, ENDS), login(NEW, LATER)],
      renewal: 'renewed',
    })
    const line = await one.renewEarly()
    expect(line).toContain('2026-12-18T14:47:30.000Z')
    expect(line).toContain('2026-12-18T22:47:30.000Z')
    expect(line).toContain('renewed')
    expect(line).toContain('still accepted')
    // The old token is tried with one small call of its own, and never named in what is said.
    expect(runs).toEqual([{ token: OLD, args: CLAUDE_RENEWAL_ARGS }])
    expect(line).not.toContain(OLD)
    expect(line).not.toContain(NEW)
  })

  it('says when the old token was refused', async () => {
    const { keeping: one } = keeping({
      logins: [login(OLD, ENDS), login(NEW, LATER)],
      renewal: 'renewed',
      oldTokenRun: { code: 1, timedOut: false },
    })
    expect(await one.renewEarly()).toContain('refused')
  })

  it('does not try the old token when nothing was renewed, and says so', async () => {
    const { keeping: one, runs } = keeping({
      logins: [login(OLD, ENDS), login(OLD, ENDS)],
      renewal: 'not-renewed',
    })
    const line = await one.renewEarly()
    expect(line).toContain('not renewed')
    expect(line).toContain('not tested')
    expect(runs).toEqual([])
  })
})
