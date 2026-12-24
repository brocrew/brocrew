import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { agentInstructionsMarker } from '../src/codex/runtime-parts/session-start'

let agent: string
beforeEach(() => {
  agent = mkdtempSync(join(tmpdir(), 'brocrew-agent-'))
  mkdirSync(join(agent, 'codex'))
})
afterEach(() => rmSync(agent, { recursive: true, force: true }))

it('is looked for from the agent’s folder, only where the app chose a folder in it and there is a file', () => {
  const home = join(agent, 'codex')
  const own = join(agent, 'W52')
  expect(agentInstructionsMarker(agent, home, own)).toBeUndefined()
  writeFileSync(join(agent, 'AGENTS.md'), 'Use metric units.')
  expect(agentInstructionsMarker(agent, home, own)).toBe('codex')
  expect(agentInstructionsMarker(agent, home, agent)).toBeUndefined()
  expect(agentInstructionsMarker(undefined, home, join(agent, 'work'))).toBeUndefined()
})
