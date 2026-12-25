import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { connect } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { RuntimeEvent } from '@brobot2/runtime'
import { createRemoteRuntime } from '@brobot2/runtime/remote'
import { FakeRuntime } from '@brobot2/runtime/testing'
import { RemoteLink } from '@brobot2/shared/remote-link'
import type { ServerState } from '@brobot2/shared/remote-server'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { runAgentHost, systemDeps } from '../src/server/command'

// A server is Linux: its socket is a file, which Windows has no such thing as.
const unixIt = it.skipIf(process.platform === 'win32')

let folder: string
let saved: string | null
/** Whether the program there still says that somebody is signed in. */
let signedIn: boolean
const closing: (() => void)[] = []

beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), 'rsi-'))
  saved = 'the first sign-in'
  signedIn = true
})
afterEach(() => {
  for (const close of closing.splice(0)) close()
  rmSync(folder, { recursive: true, force: true })
})

/** The agent host on its own socket, with a stand-in for Codex, and the app's end of a link to it. */
async function server() {
  const codex = new FakeRuntime('codex')
  const bundlePath = join(folder, 'server.mjs')
  writeFileSync(bundlePath, 'fictional')
  await runAgentHost(['serve'], {
    ...systemDeps({
      codex: {
        readiness: async (refused): Promise<ServerState> =>
          refused
            ? { state: 'not-signed-in', reason: 'Refused.', command: 'fictional login' }
            : signedIn
              ? { state: 'ready', reason: 'Signed in.' }
              : { state: 'not-signed-in', reason: 'Nobody is.', command: 'fictional login' },
        savedSignIn: () => saved,
        models: async () => [],
        runtime: () => codex,
      },
    }),
    bundlePath,
    lingerOn: async () => true,
  })
  const socket = connect(join(folder, 'server.sock'))
  await new Promise((resolve) => socket.once('connect', resolve))
  closing.push(() => socket.destroy())
  const link = new RemoteLink(socket, socket)
  const app = createRemoteRuntime('codex', link)
  const asked = async () => (await link.ask('readiness', { provider: 'codex' })) as ServerState
  return {
    standing: async () => (await asked()).state,
    says: async () => (await asked()).reason,
    /** A conversation, and what its provider makes of its turns. */
    async conversation() {
      const start = vi.spyOn(codex, 'start')
      const handle = await app.start({
        cwd: folder,
        providerHome: folder,
        approvalMode: 'auto',
      })
      const there = await (start.mock.results.at(-1)!.value as ReturnType<typeof codex.start>)
      const events = handle.events()[Symbol.asyncIterator]()
      const until = async (met: (event: RuntimeEvent) => boolean) => {
        for (;;) {
          const { value, done } = await events.next()
          if (done === true || met(value)) return
        }
      }
      return {
        works: async () => {
          await handle.send('Say hello.')
          await until((event) => event.type === 'turn' && event.state === 'completed')
        },
        /** Its line in the conversation; with words of its own where nobody was signed in. */
        saysSo: async (nobodySignedIn = false) => {
          there['push']({
            type: 'error',
            message: nobodySignedIn ? 'Not logged in' : 'Fictional 401',
            fatal: false,
            cause: 'auth',
            ...(nobodySignedIn
              ? { presentation: { message: 'Nobody is signed in there.', level: 'error' } }
              : {}),
          })
          await until((event) => event.type === 'error')
        },
        isRefused: async () => {
          await there.runTurnRefusedOnItsLogin()
          await until((event) => event.type === 'turn' && event.loginRefused === true)
        },
      }
    },
  }
}

unixIt('a sign-in the provider refused is not ready, until a turn works on it', async () => {
  const { standing, conversation } = await server()
  const one = await conversation()
  expect(await standing()).toBe('ready')
  await one.isRefused()
  expect(await standing()).toBe('not-signed-in')
  await (await conversation()).works()
  expect(await standing()).toBe('ready')
})

unixIt('another sign-in saved in its place is not the refused one', async () => {
  const { standing, conversation } = await server()
  const [one, two] = [await conversation(), await conversation()]
  await one.isRefused()
  saved = 'the second sign-in'
  expect(await standing()).toBe('ready')
  // A conversation still on the first one says nothing of the second, refused or not.
  await two.isRefused()
  expect(await standing()).toBe('ready')
  await (await conversation()).isRefused()
  await two.isRefused()
  await one.works()
  expect(await standing()).toBe('not-signed-in')
})

unixIt('a refusal is held only against a sign-in in a file, where a new one shows', async () => {
  saved = null
  const { standing, conversation } = await server()
  await (await conversation()).isRefused()
  expect(await standing()).toBe('ready')
})

unixIt('a refused sign-in its program then dropped reads as its conversations say', async () => {
  const REFUSED = 'The sign-in on this server was refused. Sign in again.'
  const { says, conversation } = await server()
  const one = await conversation()
  // Claude drops what it saved once its renewal is refused, before its turn has ended.
  saved = 'nothing any more'
  signedIn = false
  expect(await says()).toBe('Nobody is.')
  await one.saysSo()
  await one.isRefused()
  expect(await says()).toBe(REFUSED)
  await (await conversation()).saysSo(true)
  expect(await says()).toBe('Nobody is.')
  await one.saysSo()
  expect(await says()).toBe(REFUSED)
  signedIn = true
  expect(await says()).toBe('Signed in.')
  await (await conversation()).works()
  signedIn = false
  expect(await says()).toBe('Nobody is.')
})
