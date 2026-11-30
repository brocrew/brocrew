import {
  appendFileSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  linesAsRows,
  writeBundleExport,
  writeNativeExport,
} from '../src/main/archive/export-session'

/**
 * An export reads the provider's file a window at a time and hands the event loop back between
 * windows. A file rewritten or replaced there must not be exported as a mix of both versions.
 */
describe('an export holds one version of the provider file', () => {
  let dir: string
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'brobot2-export-one-version-'))
  })
  afterEach(() => rmSync(dir, { recursive: true, force: true }))

  const version = (tag: string, lines: number): string[] =>
    Array.from({ length: lines }, (_, n) => JSON.stringify({ tag, n }))
  const text = (lines: string[]): string => `${lines.join('\n')}\n`
  const rewrites = {
    'rewritten in place': (path: string, body: string) => writeFileSync(path, body),
    'replaced by rename': (path: string, body: string) => {
      writeFileSync(`${path}.new`, body)
      renameSync(`${path}.new`, path)
    },
  }
  /** Rewrites the source once, after the first window has been read. */
  const afterTheFirstWindow = (change: () => void): (() => Promise<void>) => {
    let windows = 0
    return async () => {
      if (++windows === 1) change()
    }
  }

  // The control a fix must keep: a conversation that is still writing can be exported. It passes
  // today. A fix that exports a snapshot taken at the start would expect the first six lines.
  it('control: a file that only grows is exported with no line lost or repeated', async () => {
    const source = join(dir, 'source.jsonl')
    const target = join(dir, 'out.jsonl')
    writeFileSync(source, text(version('old', 6)))
    const grow = () => appendFileSync(source, `${version('old', 7)[6]}\n{"tag":"old",`)
    await writeNativeExport(target, linesAsRows(source, true), 3, afterTheFirstWindow(grow))
    expect(readFileSync(target, 'utf8')).toBe(text(version('old', 7)))
  })

  describe.each(Object.keys(rewrites) as (keyof typeof rewrites)[])('a file %s', (how) => {
    it.each([
      ['the same length', 6],
      ['shorter', 2],
      ['longer', 9],
    ])('%s: a native export is one whole version, or none', async (_shape, lines) => {
      const source = join(dir, 'source.jsonl')
      const target = join(dir, 'out.jsonl')
      writeFileSync(source, text(version('old', 6)))
      const change = () => rewrites[how](source, text(version('new', lines)))
      const written = await writeNativeExport(
        target,
        linesAsRows(source),
        3,
        afterTheFirstWindow(change),
      ).then(
        () => readFileSync(target, 'utf8'),
        () => null,
      )
      expect([null, text(version('old', 6)), text(version('new', lines))]).toContain(written)
    })

    it('a bundle carries the lines of one whole version, or none', async () => {
      const source = join(dir, 'source.jsonl')
      const target = join(dir, 'out.json')
      writeFileSync(source, text(version('old', 6)))
      const change = () => rewrites[how](source, text(version('new', 6)))
      const frames = await writeBundleExport(
        target,
        { meta: {} as never, format: 'test', frames: linesAsRows(source), ledger: () => [] },
        { frames: 3, betweenBatches: afterTheFirstWindow(change) },
      ).then(
        () =>
          (JSON.parse(readFileSync(target, 'utf8')) as { raw: { frames: string[] } }).raw.frames,
        () => null,
      )
      expect([null, version('old', 6), version('new', 6)]).toContainEqual(frames)
    })
  })
})
