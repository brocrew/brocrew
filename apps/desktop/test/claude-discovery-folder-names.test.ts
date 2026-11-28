import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { claudeProjectDirName } from '@brobot2/runtime/claude'
import { discovery as claudeDiscovery } from '../src/main/providers/claude/discovery'
import type { Discovery } from '../src/main/adopt/discovery-types'

/**
 * Check homes finds a Claude conversation in every project folder Claude's own lookup reads for
 * its working directory, not only in the folder whose name is the whole encoded path.
 */
describe('Claude discovery reads project folders by Claude’s own rule', () => {
  const homes: string[] = []
  afterEach(() => {
    for (const home of homes.splice(0)) rmSync(home, { recursive: true, force: true })
  })

  function claudeHome(): string {
    const home = mkdtempSync(join(tmpdir(), 'claude-home-'))
    homes.push(home)
    return home
  }

  function writeTranscript(home: string, folder: string, sessionId: string, cwd: string): void {
    const dir = join(home, 'projects', folder)
    mkdirSync(dir, { recursive: true })
    const records = [
      { type: 'user', sessionId, cwd, message: { role: 'user', content: 'hello' } },
      { type: 'assistant', sessionId, cwd, message: { role: 'assistant', content: 'hi' } },
    ]
    writeFileSync(
      join(dir, `${sessionId}.jsonl`),
      records.map((record) => JSON.stringify(record)).join('\n') + '\n',
    )
  }

  it('finds a Claude conversation whose working directory is longer than 200 characters', () => {
    // Claude files a long working directory under its first 200 encoded characters, `-` and a
    // hash, and finds it again by that prefix whatever follows the `-` (the Agent SDK's
    // `listSessions({ dir })` run on fixture folders, SDK 0.3.322).
    const home = claudeHome()
    const cwd = `/tmp/${'a-deep-folder/'.repeat(16)}project`
    writeTranscript(home, `${claudeProjectDirName(cwd).slice(0, 200)}-1x2y3z`, 'long-cwd', cwd)

    const found = claudeDiscovery.discover(home, 'default')

    expect(found.skipped.map((one) => one.reason)).toEqual([])
    expect(found.found.map((one) => one.cwd)).toEqual([cwd])
  })

  it('on Windows, finds a Claude conversation filed under its drive letter in another case', () => {
    // Windows keeps one folder for `C--work` and `c--work`, so a conversation started in `c:\work`
    // after one in `C:\work` is written into the folder the first one made. Claude's own lookup
    // finds it there: on Windows it matches project folders in any case (the Agent SDK's
    // `listSessions({ dir })` run on fixture folders with the platform reported as Windows,
    // SDK 0.3.322).
    const home = claudeHome()
    writeTranscript(home, claudeProjectDirName('C:\\work'), 'first', 'C:\\work')
    writeTranscript(home, claudeProjectDirName('C:\\work'), 'second', 'c:\\work')
    const realPlatform = process.platform
    Object.defineProperty(process, 'platform', { value: 'win32', configurable: true })
    let found: Discovery
    try {
      found = claudeDiscovery.discover(home, 'default')
    } finally {
      Object.defineProperty(process, 'platform', { value: realPlatform, configurable: true })
    }

    expect(found.skipped.map((one) => one.reason)).toEqual([])
    expect(found.found.map((one) => one.sessionId).sort()).toEqual(['first', 'second'])
  })
})
