import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { readSessionInstructions } from '../src/main/runtime/instructions'

let home: string
let agent: string
beforeEach(() => {
  home = realpathSync(mkdtempSync(join(tmpdir(), 'brocrew-agents-file-')))
  agent = join(home, 'mira')
  for (const one of ['W52', 'claude', join('work', 'project')])
    mkdirSync(join(agent, one), { recursive: true })
  writeFileSync(join(agent, 'AGENTS.md'), 'Use metric units.')
  writeFileSync(join(agent, 'W52', 'AGENTS.md'), 'This job is about bread.')
})
afterEach(() => rmSync(home, { recursive: true, force: true }))

const told = (cwd: string, agentFolder?: string): string =>
  readSessionInstructions({
    provider: 'claude',
    cwd,
    providerHome: join(agent, 'claude'),
    home,
    ...(agentFolder ? { agentFolder } : {}),
  }).systemHint ?? ''

it('is told to Claude in a folder the app chose, before that folder’s own, and not in a named one', () => {
  const own = told(join(agent, 'W52'), agent)
  expect(own.indexOf('Use metric units.')).toBeGreaterThan(-1)
  expect(own.indexOf('This job is about bread.')).toBeGreaterThan(own.indexOf('Use metric units.'))
  // A repository made in the folder does not hide it.
  mkdirSync(join(agent, 'W52', '.git'))
  expect(told(join(agent, 'W52'), agent)).toContain('Use metric units.')
  expect(told(join(agent, 'work', 'project'))).not.toContain('Use metric units.')
})
