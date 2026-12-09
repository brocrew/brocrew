import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { shareCodexSignIn, stopKeepingCodexSignInsInStep } from '../src/codex/shared-sign-in'
import { withProviderHomeLock } from '../src/internal/provider-home'
import { codexHomesUnder, signIn } from './fixtures/codex-sign-in-homes'

let root: string
const { homeOf } = codexHomesUnder(() => root)

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'brobot-second-home-'))
  for (const who of ['brobot', 'farah', 'idris']) mkdirSync(homeOf(who), { recursive: true })
  writeFileSync(
    join(homeOf('brobot'), 'auth.json'),
    JSON.stringify(signIn('fictional-account', 'renewal-1', '2026-12-01T00:00:00Z')),
  )
})

afterEach(() => {
  stopKeepingCodexSignInsInStep()
  rmSync(root, { recursive: true, force: true })
})

it('a second agent home takes the shared sign-in while another home holds its lock', async () => {
  const opts = { managedRoot: root, ownHome: homeOf('brobot') }
  let release!: () => void
  const held = new Promise<void>((resolve) => (release = resolve))
  let entered!: () => void
  const inside = new Promise<void>((resolve) => (entered = resolve))
  const holder = withProviderHomeLock(homeOf('farah'), async () => {
    entered()
    await held
  })
  await inside
  try {
    expect(await shareCodexSignIn(homeOf('idris'), opts)).toBe('joined')
    expect(readFileSync(join(homeOf('idris'), 'auth.json'), 'utf8')).toBe(
      readFileSync(join(root, 'codex-sign-ins', 'workspace', 'auth.json'), 'utf8'),
    )
  } finally {
    release()
  }
  await holder
  expect(await shareCodexSignIn(homeOf('farah'), opts)).toBe('joined')
  expect(readFileSync(join(homeOf('farah'), 'auth.json'), 'utf8')).toContain('renewal-1')
})
