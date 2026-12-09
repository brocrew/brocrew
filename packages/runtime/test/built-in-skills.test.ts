import { describe, expect, it } from 'vitest'
import { join } from 'node:path'
import { claudeBuiltInSkillOptions } from '../src/claude/built-in-skills'
import { isTheSamePath } from '../src/built-in-skills'
import { registerCodexBuiltInSkills } from '../src/codex/built-in-skills'
import type { BuiltInSkillsContext } from '../src/runtime'

const names = ['delegate', 'hand-back', 'split-work', 'ask-and-wait', 'remember', 'build-software']
// The default fixtures must be absolute on the machine running the test; explicit Windows and
// Darwin path cases below still use their own literal platform paths.
const FICTIONAL = process.platform === 'win32' ? 'C:\\tmp\\fictional' : '/tmp/fictional'
const WORK = process.platform === 'win32' ? 'C:\\tmp\\work' : '/tmp/work'
function context(provider: 'claude' | 'codex'): BuiltInSkillsContext {
  const root = join(FICTIONAL, provider)
  return {
    root,
    skills: names.map((name) => ({
      name: provider === 'claude' ? `brobot:${name}` : name,
      description: `Description of ${name}.`,
      path: join(root, provider === 'claude' ? 'skills' : '', name, 'SKILL.md'),
    })),
  }
}
describe('built-in skills handed to a provider', () => {
  it('passes only the explicit local plugin path to Claude', () => {
    expect(claudeBuiltInSkillOptions(context('claude'))).toEqual({
      plugins: [{ type: 'local', path: context('claude').root }],
    })
  })
  describe('whether a path a provider reports is the one expected, on Windows', () => {
    const offered = 'C:\\Users\\fixture\\provider-homes\\brobot-skills-x/claude-plugin'
    it('takes the same folder with other separators, drive letter or case', () => {
      for (const path of [
        'C:\\Users\\fixture\\provider-homes\\brobot-skills-x\\claude-plugin',
        'c:\\Users\\fixture\\provider-homes\\brobot-skills-x\\claude-plugin',
        'C:\\USERS\\fixture\\Provider-Homes\\BROBOT-skills-x\\claude-plugin\\',
        'C:/Users/fixture/provider-homes/brobot-skills-x/claude-plugin',
      ])
        expect(isTheSamePath(path, offered, 'win32')).toBe(true)
    })
    it('refuses a sibling, a longer name, its parent, a relative path and another drive', () => {
      for (const path of [
        'C:\\Users\\fixture\\provider-homes\\brobot-skills-y\\claude-plugin',
        'C:\\Users\\fixture\\provider-homes\\brobot-skills-x\\claude-plugin-old',
        'C:\\Users\\fixture\\provider-homes\\brobot-skills-x\\claude-plugin\\..',
        'brobot-skills-x\\claude-plugin',
        'D:\\Users\\fixture\\provider-homes\\brobot-skills-x\\claude-plugin',
      ])
        expect(isTheSamePath(path, offered, 'win32')).toBe(false)
    })
    it('refuses a path that names no drive, or a drive without its root, before resolving it', () => {
      for (const path of [
        '\\Users\\fixture\\provider-homes\\brobot-skills-x\\claude-plugin',
        '/Users/fixture/provider-homes/brobot-skills-x/claude-plugin',
        'C:Users\\fixture\\provider-homes\\brobot-skills-x\\claude-plugin',
      ])
        expect(isTheSamePath(path, offered, 'win32')).toBe(false)
      expect(
        isTheSamePath(
          'C:\\Users\\fixture\\provider-homes\\brobot-skills-x\\claude-plugin',
          '\\Users\\fixture\\provider-homes\\brobot-skills-x\\claude-plugin',
          'win32',
        ),
      ).toBe(false)
    })
    it('takes a folder on a share by its server and share, in any case, and no other', () => {
      const shared = '\\\\server\\share\\brobot-skills-x/claude-plugin'
      for (const path of [
        '\\\\server\\share\\brobot-skills-x\\claude-plugin',
        '\\\\SERVER\\Share\\brobot-skills-x\\claude-plugin\\',
        '//server/share/brobot-skills-x/claude-plugin',
      ])
        expect(isTheSamePath(path, shared, 'win32')).toBe(true)
      for (const path of [
        '\\\\server\\other\\brobot-skills-x\\claude-plugin',
        '\\\\other\\share\\brobot-skills-x\\claude-plugin',
        'C:\\share\\brobot-skills-x\\claude-plugin',
      ])
        expect(isTheSamePath(path, shared, 'win32')).toBe(false)
    })
  })
  it('keeps case on other systems', () => {
    expect(isTheSamePath('/tmp/Fictional/claude', '/tmp/fictional/claude', 'darwin')).toBe(false)
  })
  it('registers roots then forces a catalogue read, before the caller opens a thread', async () => {
    const calls: { method: string; params: object }[] = []
    await registerCodexBuiltInSkills(context('codex'), WORK, async (method, params) => {
      calls.push({ method, params })
      return {}
    })
    calls.push({ method: 'thread/start', params: {} })
    expect(calls).toEqual([
      { method: 'skills/extraRoots/set', params: { extraRoots: [context('codex').root] } },
      { method: 'skills/list', params: { cwds: [WORK], forceReload: true } },
      { method: 'thread/start', params: {} },
    ])
  })
  it('a failed registration never reads the list or continues', async () => {
    const calls: string[] = []
    await expect(
      registerCodexBuiltInSkills(context('codex'), WORK, async (method) => {
        calls.push(method)
        throw new Error('fictional refusal')
      }),
    ).rejects.toThrow('fictional refusal')
    expect(calls).toEqual(['skills/extraRoots/set'])
  })
})
