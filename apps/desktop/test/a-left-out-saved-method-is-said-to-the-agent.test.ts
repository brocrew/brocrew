import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { SAVED_METHODS_MOST_METHOD_BYTES, savedMethodsUseSaid } from '../src/shared/saved-methods'
import {
  readSavedMethods,
  SAVED_METHODS_INDEX,
  savedMethodsHelp,
  savedMethodsLeftOutNotice,
  savedMethodsUseOf,
} from '../src/main/saved-methods'
import { savedMethodsFolder } from '../src/main/connections/homes'
import { aLaunchRecordIn } from '../src/main/runtime/what-this-agent-was-given'

const NOW = Date.UTC(2026, 9, 14, 5, 30)
const METHOD = '# A fictional method\n\nStep one. Step two.\n'
const LONG_TITLE =
  'Restart the fictional cluster in order, one node at a time, checking every health'
if (LONG_TITLE.length !== 81) throw new Error(`title is ${LONG_TITLE.length} characters`)
const folders: string[] = []
afterEach(() => {
  for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true })
})

/** A fictional profile that saved three methods by the rules it was given. */
function threeSavedMethods(): string {
  const data = mkdtempSync(join(realpathSync(tmpdir()), 'fictional-left-out-'))
  folders.push(data)
  const folder = savedMethodsFolder(data, 'fictional-writer')
  mkdirSync(folder, { recursive: true })
  writeFileSync(join(folder, 'rotate-log.md'), METHOD)
  // One byte over the 16 KiB the agent is told a method may hold.
  writeFileSync(join(folder, 'large.md'), 'x'.repeat(SAVED_METHODS_MOST_METHOD_BYTES + 1))
  writeFileSync(join(folder, 'long-title.md'), METHOD)
  writeFileSync(
    join(folder, SAVED_METHODS_INDEX),
    [
      '- Rotate a fictional log | when the log passes 1 GB | verified 2026-10-12 | rotate-log.md',
      '- A long fictional runbook | when the fictional cluster restarts | verified 2026-10-12 | large.md',
      // In the stated form; its title is 81 characters, a limit the agent is never told.
      `- ${LONG_TITLE} | when a node is upgraded | verified 2026-10-12 | long-title.md`,
    ].join('\n') + '\n',
  )
  return folder
}

describe('a saved method the index leaves out', () => {
  it('is left out of the index the launch reads (control)', () => {
    const reading = readSavedMethods(threeSavedMethods(), NOW)
    expect(reading).toMatchObject({ kind: 'read', leftOut: 2 })
    if (reading.kind === 'read')
      expect(reading.methods.map((one) => one.title)).toEqual(['Rotate a fictional log'])
  })

  it('is said to the agent that wrote it, not dropped without a word', () => {
    const reading = readSavedMethods(threeSavedMethods(), NOW)
    if (reading.kind !== 'read') throw new Error(`not read: ${JSON.stringify(reading)}`)
    // What a conversation is given: the index, the notice of what was left out, and how to save.
    const said = [
      reading.index,
      savedMethodsLeftOutNotice(reading),
      savedMethodsHelp(reading.folder),
    ].join('\n\n')
    expect(said).toContain('Rotate a fictional log')
    expect(said).toContain(
      'Entries left out of the saved-methods index (1 × title over 80 characters, 1 × method file over 16 KiB).',
    )
    expect(said).toContain('Use at most 80 characters for the title and 200 for “When it applies”.')
  })

  it('tells the person why: one line was in the saved-method form and only its file was too large', () => {
    const reading = readSavedMethods(threeSavedMethods(), NOW)
    const savedMethods = savedMethodsUseOf(reading)
    const kept = aLaunchRecordIn({ placement: 'system-prompt', savedMethods })?.savedMethods
    expect(kept).toEqual(savedMethods)
    expect(savedMethodsUseSaid(savedMethods, () => '05:30')).toEqual([
      expect.stringMatching(/^Saved methods: 1, [\d,]+ bytes, read at 05:30\.$/),
      'Entries left out (1 × title over 80 characters, 1 × method file over 16 KiB).',
    ])
  })

  it('accepts the field limits and reports a longer use, a missing file, and a directory', () => {
    const folder = threeSavedMethods()
    const title = 'a'.repeat(80)
    const when = 'b'.repeat(200)
    mkdirSync(join(folder, 'directory.md'))
    writeFileSync(
      join(folder, SAVED_METHODS_INDEX),
      [
        `- ${title} | ${when} | verified 2026-10-12 | rotate-log.md`,
        `- Long use | ${when}b | verified 2026-10-12 | long-title.md`,
        '- Missing | weekly | verified 2026-10-12 | missing.md',
        '- Directory | weekly | verified 2026-10-12 | directory.md',
      ].join('\n'),
    )
    expect(readSavedMethods(folder, NOW)).toMatchObject({
      kind: 'read',
      methods: [{ title, when }],
      leftOut: 3,
      leftOutReasons: { 'long-when': 1, 'missing-file': 1, 'not-a-file': 1 },
    })
  })
})
