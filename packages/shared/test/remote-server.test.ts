import { expect, it } from 'vitest'
import {
  encodeLine,
  LineReader,
  agentHostFolder,
  lastLineOf,
  serviceName,
} from '../src/remote-server'

it('sends one message as one line and reads it back, however the stream is cut', () => {
  const request = { id: 7, op: 'status', args: { provider: 'codex' } }
  const line = encodeLine(request)
  expect(line.endsWith('\n')).toBe(true)
  expect(line.slice(0, -1)).not.toContain('\n')

  const reader = new LineReader()
  const second = encodeLine({ id: 8, ok: true, value: { running: 0 } })
  const stream = line + second
  const lines = [...stream].flatMap((character) => reader.push(character))
  expect(JSON.parse(lines[0]!)).toEqual(request)
  expect(JSON.parse(lines[1]!)).toEqual({ id: 8, ok: true, value: { running: 0 } })
})

it('names a connection folder and its service from the connection id alone', () => {
  expect(agentHostFolder('/home/ubuntu', 'c-1_a')).toBe('/home/ubuntu/.brocrew/c/c-1_a')
  expect(serviceName('c-1_a')).toBe('brocrew-server-c-1_a')
})

it("keeps the line that says why a Node program crashed, not Node's version after it", () => {
  const crash = [
    'file:///home/fictional/.brocrew/c/fictional-id/server.mjs:12',
    '    throw new Error(`Codex could not list its models: exit 1`)',
    '          ^',
    '',
    'Error: Codex could not list its models: exit 1',
    '    at listModels (file:///home/fictional/.brocrew/c/fictional-id/server.mjs:12:11)',
    '    at process.processTicksAndRejections (node:internal/process/task_queues:105:5) {',
    "  code: 'ERR_FICTIONAL'",
    '}',
    '',
    'Node.js v24.22.0',
    '',
  ].join('\n')
  expect(lastLineOf(crash)).toBe('Error: Codex could not list its models: exit 1')
  expect(lastLineOf('Error: no fields\n    at run (x.mjs:1:1)\n\nNode.js v24.22.0\n')).toBe(
    'Error: no fields',
  )
  // Anything else still gives its last line, and Node's version alone is still said.
  expect(lastLineOf('step one\n  ssh: connect to host fictional port 22: timed out\n')).toBe(
    'ssh: connect to host fictional port 22: timed out',
  )
  expect(lastLineOf('Node.js v24.22.0\n')).toBe('Node.js v24.22.0')
  expect(lastLineOf('')).toBe('no reason given')
})
