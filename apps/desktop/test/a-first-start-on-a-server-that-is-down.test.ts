import { EventEmitter } from 'node:events'
import { PassThrough } from 'node:stream'
import { expect, it, vi } from 'vitest'
import { agentHostLinkOver } from '../src/main/remote-server/link'
import {
  aLaunchThatDidNotStart,
  aWakeThatDidNotHappen,
} from '../src/main/runtime/tool-families/launch-failures'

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
      child.stderr.end('ssh: connect to host build-box port 22: Connection refused\n')
      child.stdout.end()
      child.emit('close', 255)
    })
    return child
  },
}))

it('a first start that cannot prepare on a server that is down says the server cannot be reached', async () => {
  const link = agentHostLinkOver('/fictional/server.mjs')
  const failed = await link
    .prepare({ host: 'build-box', connection: 'down-box', provider: 'codex' }, {
      provider: 'codex',
      profileId: 'brobot',
      cwd: '',
      context: {},
    } as never)
    .then(
      () => null,
      (error: unknown) => error,
    )

  expect(failed).toBeInstanceOf(Error)
  // A message that wakes a conversation never started there, and a give that starts one.
  expect(aWakeThatDidNotHappen(failed)?.rail).toBe('that-server-cannot-be-reached')
  expect(aLaunchThatDidNotStart(failed)?.rail).toBe('that-server-cannot-be-reached')
})
