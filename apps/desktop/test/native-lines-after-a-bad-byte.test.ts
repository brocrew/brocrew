import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, onTestFinished } from 'vitest'
import { readLines } from '../src/main/archive/native-io'
import { importCodexRollout } from '../src/main/providers/codex/import-transcript'

it('reads the next transcript record after a bad byte at a batch boundary', () => {
  const dir = mkdtempSync(join(tmpdir(), 'transcript-lines-'))
  onTestFinished(() => rmSync(dir, { recursive: true, force: true }))
  const path = join(dir, 'rollout-fixture.jsonl')
  const nextLine = JSON.stringify({
    type: 'response_item',
    payload: {
      type: 'message',
      role: 'assistant',
      content: [{ type: 'output_text', text: 'The square is blue.' }],
    },
  })
  const unreadable = Buffer.from([0xc3, 0x0a])
  writeFileSync(path, Buffer.concat([unreadable, Buffer.from(nextLine + '\n')]))

  const whole = importCodexRollout(readLines(path, 0, 10).lines, 1000)
  expect(whole.unreadable).toBe(1)
  expect(whole.entries.map(({ event }) => event)).toEqual([
    { type: 'assistant_message', text: 'The square is blue.' },
  ])
  const first = readLines(path, 0, 1)
  const second = readLines(path, first.offset, 1)
  expect(importCodexRollout(second.lines, 1000).entries).toEqual(whole.entries)
})
