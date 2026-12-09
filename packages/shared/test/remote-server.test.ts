import { expect, it } from 'vitest'
import {
  encodeLine,
  LineReader,
  parseReply,
  parseRequest,
  serverFolder,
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
  expect(parseRequest(lines[0]!)).toEqual(request)
  expect(parseReply(lines[1]!)).toEqual({ id: 8, ok: true, value: { running: 0 } })
})

it('refuses a line that is not a request or not a reply', () => {
  expect(() => parseRequest('not json')).toThrow()
  expect(() => parseRequest('{"id":1}')).toThrow()
  expect(() => parseRequest('[1]')).toThrow()
  expect(() => parseReply('{"id":"1","ok":true}')).toThrow()
  expect(() => parseReply('{"id":1}')).toThrow()
})

it('names a connection folder and its service from the connection id alone', () => {
  expect(serverFolder('/home/ubuntu', 'c-1_a')).toBe('/home/ubuntu/.brocrew/c/c-1_a')
  expect(serviceName('c-1_a')).toBe('brocrew-server-c-1_a')
})
