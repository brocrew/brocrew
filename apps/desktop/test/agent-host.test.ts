import { mkdtempSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { connect, type Socket } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PassThrough } from 'node:stream'
import { afterEach, beforeEach, expect, it } from 'vitest'
import {
  encodeLine,
  LineReader,
  type AgentHostReply,
  type ServerState,
} from '@brobot2/shared/remote-server'
import { bridge, listen } from '../src/server/listen'
import { agentHostReadiness, type AgentHostProvider } from '../src/server/readiness'

// A server is Linux: its socket is a file, which Windows has no such thing as.
const unixIt = it.skipIf(process.platform === 'win32')

let folder: string
let socketPath: string
let open: { close(): Promise<void> } | undefined

beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), 'rs-'))
  socketPath = join(folder, 'server.sock')
})
afterEach(async () => {
  await open?.close()
  open = undefined
  rmSync(folder, { recursive: true, force: true })
})

async function ask(op: string, args?: unknown): Promise<AgentHostReply> {
  const socket: Socket = connect(socketPath)
  const reader = new LineReader()
  const reply = new Promise<string>((resolve, reject) => {
    socket.on('data', (chunk) => {
      const [line] = reader.push(chunk.toString())
      if (line !== undefined) resolve(line)
    })
    socket.on('error', reject)
  })
  await new Promise((resolve) => socket.once('connect', resolve))
  socket.write('SSH greeting\n' + encodeLine({ id: 1, op, args }))
  const line = await reply
  socket.destroy()
  return JSON.parse(line) as AgentHostReply
}

unixIt(
  'answers a request with its operation, and says so when the operation fails or is unknown',
  async () => {
    open = await listen(socketPath, {
      status: () => ({ version: 'v1', running: 0 }),
      echo: (args) => args,
      broken: () => {
        throw new Error('it broke')
      },
    })
    expect(await ask('status')).toEqual({ id: 1, ok: true, value: { version: 'v1', running: 0 } })
    expect(await ask('echo', { a: 1 })).toEqual({ id: 1, ok: true, value: { a: 1 } })
    expect(await ask('broken')).toEqual({ id: 1, ok: false, error: 'it broke' })
    expect(await ask('nothing')).toEqual({ id: 1, ok: false, error: expect.any(String) })
  },
)

unixIt('is reachable by its owner alone', async () => {
  open = await listen(socketPath, { status: () => null })
  expect(statSync(socketPath).mode & 0o077).toBe(0)
})

unixIt('takes the socket back from a program that was killed', async () => {
  writeFileSync(socketPath, 'left behind by a program that was killed')
  open = await listen(socketPath, { status: () => 'second' })
  expect(await ask('status')).toEqual({ id: 1, ok: true, value: 'second' })
})

unixIt('carries what one side writes to the socket and what comes back to the other', async () => {
  open = await listen(socketPath, { status: () => 'through' })
  const input = new PassThrough()
  const output = new PassThrough()
  const done = bridge(socketPath, input, output)
  const seen = new Promise<string>((resolve) =>
    output.once('data', (chunk) => resolve(chunk.toString())),
  )
  input.write(encodeLine({ id: 5, op: 'status' }))
  expect(JSON.parse(await seen)).toEqual({ id: 5, ok: true, value: 'through' })
  input.end()
  await done
})

unixIt('says what it could not reach when there is no agent host behind the socket', async () => {
  await expect(bridge(socketPath, new PassThrough(), new PassThrough())).rejects.toThrow(
    /server.sock/,
  )
})

// What a server reports: the core asks systemd about the service, and the provider about itself.
const READY: ServerState = { state: 'ready', reason: 'Codex is signed in.' }
const provider = (state: ServerState): AgentHostProvider => ({
  readiness: async () => state,
  models: async () => [],
})
const lingers = (on: boolean) => async () => on

it('is ready when the service outlives a logout and the provider is ready', async () => {
  expect(
    await agentHostReadiness(provider(READY), { user: 'ana', lingerOn: lingers(true) }),
  ).toEqual(READY)
})

it('passes on the provider saying it is not signed in', async () => {
  const notSignedIn: ServerState = { state: 'not-signed-in', reason: 'Codex is not signed in.' }
  expect(
    await agentHostReadiness(provider(notSignedIn), { user: 'ana', lingerOn: lingers(true) }),
  ).toEqual(notSignedIn)
})

it('asks for one admin command when the service would stop at logout', async () => {
  const answer = await agentHostReadiness(provider(READY), {
    user: 'ana',
    lingerOn: lingers(false),
  })
  expect(answer.state).toBe('needs-admin')
  expect(answer.command).toBe('sudo loginctl enable-linger ana')
  expect(answer.reason).toBe('The server needs one admin command.')
})

it('keeps the version the provider said when it asks for an admin command', async () => {
  const answer = await agentHostReadiness(provider({ ...READY, version: '2.1.200' }), {
    user: 'ana',
    lingerOn: lingers(false),
  })
  expect(answer).toMatchObject({ state: 'needs-admin', version: '2.1.200' })
})

it('says the same one line when only the provider needs an admin command', async () => {
  const sandbox: ServerState = {
    state: 'needs-admin',
    reason: 'Ubuntu blocks the Codex sandbox.',
    command: 'sudo true',
  }
  expect(
    await agentHostReadiness(provider(sandbox), { user: 'ana', lingerOn: lingers(true) }),
  ).toEqual({
    state: 'needs-admin',
    reason: 'The server needs one admin command.',
    command: 'sudo true',
  })
})

it('joins the admin steps so one copied line settles both', async () => {
  const sandbox: ServerState = {
    state: 'needs-admin',
    reason: 'Ubuntu blocks the Codex sandbox.',
    command: 'sudo true',
  }
  const answer = await agentHostReadiness(provider(sandbox), {
    user: 'ana',
    lingerOn: lingers(false),
  })
  expect(answer.state).toBe('needs-admin')
  expect(answer.command).toBe('sudo loginctl enable-linger ana && sudo true')
  expect(answer.reason).toBe('The server needs one admin command.')
})

it('reports a provider that cannot work as it says, whatever else is missing', async () => {
  const broken: ServerState = { state: 'cannot-connect', reason: 'Codex did not install.' }
  expect(
    await agentHostReadiness(provider(broken), { user: 'ana', lingerOn: lingers(false) }),
  ).toEqual(broken)
})

it('reports the provider answer when the account linger probe fails', async () => {
  const lingerOn = async () => {
    throw new Error('loginctl unavailable')
  }
  expect(await agentHostReadiness(provider(READY), { user: 'ana', lingerOn })).toEqual(READY)
})
