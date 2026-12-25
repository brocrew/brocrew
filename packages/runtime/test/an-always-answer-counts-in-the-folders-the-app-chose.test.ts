import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import type { PermissionResult } from '@anthropic-ai/claude-agent-sdk'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { CLI_SUGGESTS, firstOfType, has, startFake, toolOpts } from './fake-claude-query'

let profile: string
let file: string
beforeEach(() => {
  profile = mkdtempSync(join(tmpdir(), 'brocrew-answers-'))
  file = join(profile, '.claude', 'settings.local.json')
})
afterEach(() => {
  vi.restoreAllMocks()
  rmSync(profile, { recursive: true, force: true })
})

/** Answers one card with always in a conversation at `cwd`; what Claude Code was then told. */
async function always(cwd: string, agentFolder?: string) {
  mkdirSync(cwd, { recursive: true })
  const fake = await startFake({ home: cwd, ...(agentFolder ? { agentFolder } : {}) })
  const answer = fake.canUse('Bash', { command: 'make build' }, toolOpts('one', CLI_SUGGESTS.make))
  await vi.waitFor(has(fake.events, (event) => event.type === 'permission_request'))
  const { grants } = firstOfType(fake.events, 'permission_request').scope
  await fake.handle.respondPermission('one', { outcome: 'allow_always' })
  const told = (await answer) as Extract<PermissionResult, { behavior: 'allow' }>
  await fake.handle.close()
  fake.fq.end()
  await fake.consumer
  return {
    told: told.updatedPermissions?.map((one) => one.destination),
    file: grants?.alwaysFile,
    reaches: grants?.alwaysFor,
  }
}
const allowedAt = async (cwd: string, agentFolder?: string): Promise<unknown> => {
  mkdirSync(cwd, { recursive: true })
  const fake = await startFake({ home: cwd, ...(agentFolder ? { agentFolder } : {}) })
  const { settings } = fake.sdkOptions()
  await fake.handle.close()
  fake.fq.end()
  await fake.consumer
  return (settings as { permissions?: { allow?: string[] } }).permissions?.allow
}

it('keeps it once for the agent, says where, and reads it in its next folder but not in a named one', async () => {
  const first = join(profile, 'W52')
  expect(await always(first, profile)).toEqual({
    told: ['session'],
    file,
    reaches: 'this-agent',
  })
  expect(readdirSync(first), 'nothing is left in the folder itself').not.toContain('.claude')
  expect(await allowedAt(join(profile, 'W53'), profile)).toEqual(['Bash(make build *)'])
  expect(await allowedAt(join(profile, 'work', 'project'))).toBeUndefined()
})

it('adds to what the file holds', async () => {
  mkdirSync(dirname(file))
  writeFileSync(
    file,
    JSON.stringify({ env: { A: '1' }, permissions: { allow: ['Read'], deny: ['Bash(rm *)'] } }),
  )
  await always(join(profile, 'W52'), profile)
  await always(join(profile, 'W53'), profile)
  expect(JSON.parse(readFileSync(file, 'utf8'))).toEqual({
    env: { A: '1' },
    permissions: { allow: ['Read', 'Bash(make build *)'], deny: ['Bash(rm *)'] },
  })
})

it('leaves a file it cannot read as it was, and lets Claude Code keep the answer', async () => {
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  mkdirSync(dirname(file))
  writeFileSync(file, '{ not json')
  expect((await always(join(profile, 'W52'), profile)).told).toEqual(['localSettings', 'session'])
  expect(readFileSync(file, 'utf8')).toBe('{ not json')
})

it('leaves keeping it to Claude Code in a folder somebody named', async () => {
  const project = join(profile, 'work', 'project')
  expect(await always(project)).toEqual({
    told: ['localSettings', 'session'],
    file: join(project, '.claude', 'settings.local.json'),
    reaches: 'this-folder',
  })
})
