import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { ClaudeSessionSettings } from '../src/claude/claude-session-settings'
import { inARule, readingRules } from '../src/claude/reading-rules'

/** Kept documents and long replies are given to Claude to read, not to change. */

it('writes a path as Claude Code’s rules do', () => {
  expect(inARule('/Users/me/Application Support/kept')).toBe('/Users/me/Application Support/kept')
  expect(inARule('C:\\Users\\me\\kept')).toBe('/c/Users/me/kept')
  expect(inARule('d:/kept')).toBe('/d/kept')
})

it('a folder behind a link gets a rule for each of its paths, also before it is there, any other one', () => {
  const home = realpathSync(mkdtempSync(join(tmpdir(), 'reading-')))
  try {
    mkdirSync(join(home, 'real', 'kept'), { recursive: true })
    symlinkSync(join(home, 'real'), join(home, 'link'), 'junction')
    const rule = (...parts: string[]) => `Read(/${inARule(join(home, ...parts))}/**)`
    expect(readingRules([join(home, 'link', 'kept')])).toEqual([
      rule('link', 'kept'),
      rule('real', 'kept'),
    ])
    expect(readingRules([join(home, 'link', 'later')])).toEqual([
      rule('link', 'later'),
      rule('real', 'later'),
    ])
    expect(readingRules([join(home, 'real', 'kept')])).toEqual([rule('real', 'kept')])
  } finally {
    rmSync(home, { recursive: true, force: true })
  }
})

it('a change of work folders sends them again, beside the rules a person kept', async () => {
  const sent: unknown[] = []
  const settings = new ClaudeSessionSettings('/w', undefined, undefined, false, [], {
    query: () => ({ applyFlagSettings: (one) => Promise.resolve(void sent.push(one)) }),
    isShuttingDown: () => false,
    selectContextModel: () => {},
  })
  const kept = { allow: ['Bash(make *)'], deny: ['Bash(rm *)'] }
  const permissions = { allow: ['Bash(make *)', 'Read(//kept/**)'], deny: ['Bash(rm *)'] }
  expect(settings.launchFlagSettings('/home', kept, ['Read(//kept/**)']).permissions).toEqual(
    permissions,
  )
  settings.setWorkFolders(['/given'])
  await settings.applyPendingSettings(() => {})
  expect(sent).toEqual([{ permissions: { ...permissions, additionalDirectories: ['/given'] } }])
})
