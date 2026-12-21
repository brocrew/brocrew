import { EventEmitter } from 'node:events'
import { PassThrough } from 'node:stream'
import { expect, it, vi } from 'vitest'
import { agentHostLinkOver } from '../src/main/remote-server/link'
import {
  aLaunchThatDidNotStart,
  aWakeThatDidNotHappen,
} from '../src/main/runtime/tool-families/launch-failures'

// What ssh says on its last line before it exits.
const said = vi.hoisted(() => ({ line: '' }))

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
      child.stderr.end(`${said.line}\n`)
      child.stdout.end()
      child.emit('close', 255)
    })
    return child
  },
}))

async function aPrepareThatFails(line: string): Promise<unknown> {
  said.line = line
  return agentHostLinkOver('/fictional/server.mjs')
    .prepare({ host: 'build-box', connection: line, provider: 'codex' }, {
      provider: 'codex',
      profileId: 'brobot',
      cwd: '',
      context: {},
    } as never)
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

it('a first start that cannot prepare on a server that is down says the server cannot be reached', async () => {
  const failed = await aPrepareThatFails(
    'ssh: connect to host build-box port 22: Connection refused',
  )

  expect(failed).toBeInstanceOf(Error)
  // A message that wakes a conversation never started there, and a give that starts one.
  expect(aWakeThatDidNotHappen(failed)?.rail).toBe('that-server-cannot-be-reached')
  expect(aLaunchThatDidNotStart(failed)?.rail).toBe('that-server-cannot-be-reached')
})
