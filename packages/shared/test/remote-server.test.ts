import { expect, it } from 'vitest'
import { encodeLine, LineReader, agentHostFolder, serviceName } from '../src/remote-server'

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
