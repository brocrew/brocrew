import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { composeSystemHint, readSessionInstructions } from '../src/main/runtime/instructions'

describe('composed, as sent', () => {
  let root = ''
  let home = ''
  let cwd = ''
  let providerHome = ''

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'brobot2-told-'))
    home = join(root, 'home')
    cwd = join(root, 'work', 'repo')
    providerHome = join(root, 'provider-homes', 'default', 'default', 'claude')
    mkdirSync(cwd, { recursive: true })
    mkdirSync(providerHome, { recursive: true })
    mkdirSync(home, { recursive: true })
    writeFileSync(join(providerHome, 'CLAUDE.md'), 'PROFILE-RULE-ONE\n')
    writeFileSync(join(cwd, 'CLAUDE.md'), 'PROJECT-RULE-TWO\n')
  })

  afterEach(() => {
    rmSync(root, { recursive: true, force: true })
  })

  it('the composed string carries the framing the per-file rows do not', () => {
    const read = readSessionInstructions({ provider: 'claude', cwd, providerHome, home })
    const composed = read.instructions.composed
    expect(composed).not.toBeNull()
    expect(composed).toContain('Follow them; they take precedence over earlier general guidance.')
    expect(composed).toContain(`Contents of ${join(providerHome, 'CLAUDE.md')} (`)
    expect(composed).toContain(`Contents of ${join(cwd, 'CLAUDE.md')} (`)
    expect(composed).toContain('PROFILE-RULE-ONE')
    expect(composed).toContain('PROJECT-RULE-TWO')
    for (const item of read.instructions.injected) {
      expect(item.text).not.toContain(
        'Follow them; they take precedence over earlier general guidance.',
      )
      expect(item.text).not.toContain('Contents of ')
    }
  })

  it('it is the same composition the Claude adapter is handed as its system prompt', () => {
    const read = readSessionInstructions({ provider: 'claude', cwd, providerHome, home })
    expect(read.instructions.composed).toBe(composeSystemHint(read.instructions.injected))
    expect(read.systemHint).toBe(read.instructions.composed)
    expect(read.firstTurnLead).toBeNull()
  })

  it('a provider that reads its own files gets no composed layer', () => {
    const read = readSessionInstructions({ provider: 'codex', cwd, providerHome, home })
    expect(read.instructions.injected).toEqual([])
    expect(read.instructions.composed).toBeNull()
  })
})
