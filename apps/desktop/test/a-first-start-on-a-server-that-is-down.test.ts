import { EventEmitter } from 'node:events'
import { PassThrough } from 'node:stream'
import { expect, it, vi } from 'vitest'
import { agentHostLinkOver } from '../src/main/remote-server/link'
import {
  aLaunchThatDidNotStart,
  aWakeThatDidNotHappen,
} from '../src/main/runtime/tool-families/launch-failures'

// What ssh says on its last line, and how it goes: it exits; it exits while a process it left
// behind (a ControlPersist master) holds its stderr open, so 'close' never comes; or its output
// fails; or it stays connected to a server that never answers.
const said = vi.hoisted(() => ({
  line: '',
  way: 'exits' as 'exits' | 'holds-stderr' | 'fails' | 'says-nothing',
}))

// The server is down: ssh connects to nothing, says why on stderr and exits, as it does then.
vi.mock('../src/main/remote-server/ssh', () => ({
  spawnSsh: () => {
    const child = Object.assign(new EventEmitter(), {
      stdin: new PassThrough(),
      stdout: new PassThrough(),
      stderr: new PassThrough(),
      kill: () => true,
    })
    setImmediate(() => {
      if (said.way === 'says-nothing') return
      if (said.way === 'fails') {
        child.stdout.emit('error', new Error('read ECONNRESET'))
        return
      }
      child.stderr.write(`${said.line}\n`)
      child.stdout.end()
      child.emit('exit', 255)
      if (said.way === 'holds-stderr') return
      child.stderr.end()
      child.emit('close', 255)
    })
    return child
  },
}))

async function aPrepareThatFails(
  line: string,
  way: typeof said.way = 'exits',
  signal?: AbortSignal,
): Promise<unknown> {
  said.line = line
  said.way = way
  return agentHostLinkOver('/fictional/server.mjs')
    .prepare(
      { host: 'build-box', connection: `${way}:${line}`, provider: 'codex' },
      { provider: 'codex', profileId: 'brobot', cwd: '', context: {} } as never,
      signal,
    )
    .then(
      () => null,
      (error: unknown) => error,
    )
}

it('a server that refuses the key says so, not only that it cannot be reached', async () => {
  const denied = 'someone@build-box: Permission denied (publickey).'
  const failed = await aPrepareThatFails(denied)
  expect(aWakeThatDidNotHappen(failed)).toMatchObject({
    rail: 'that-server-cannot-be-reached',
    linkSaid: denied,
  })
})

it('ssh that exits while something it left holds its stderr still closes the link, with its reason', async () => {
  const refused = 'ssh: connect to host build-box port 22: Connection refused'
  expect(aWakeThatDidNotHappen(await aPrepareThatFails(refused, 'holds-stderr'))).toMatchObject({
    rail: 'that-server-cannot-be-reached',
    linkSaid: refused,
  })
})

it('ssh whose output fails closes the link instead of throwing', async () => {
  expect(aWakeThatDidNotHappen(await aPrepareThatFails('', 'fails'))).toMatchObject({
    rail: 'that-server-cannot-be-reached',
    linkSaid: 'read ECONNRESET',
  })
})

it('a server that never answers is let go of once the start is cancelled', async () => {
  const start = new AbortController()
  const failed = aPrepareThatFails('', 'says-nothing', start.signal)
  start.abort(new Error('not wanted any more'))
  expect(await failed).toEqual(new Error('not wanted any more'))
})

it('a first start that cannot prepare on a server that is down says the server cannot be reached', async () => {
  const failed = await aPrepareThatFails(
    'ssh: connect to host build-box port 22: Connection refused',
  )

  expect(failed).toBeInstanceOf(Error)
  // A message that wakes a conversation never started there, and a give that starts one.
  expect(aWakeThatDidNotHappen(failed)?.rail).toBe('that-server-cannot-be-reached')
  expect(aLaunchThatDidNotStart(failed)?.rail).toBe('that-server-cannot-be-reached')
})
