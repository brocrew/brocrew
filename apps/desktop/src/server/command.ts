import { execFile } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { homedir, userInfo } from 'node:os'
import { dirname, join } from 'node:path'
import type { Readable, Writable } from 'node:stream'
import { programVersion, SERVER_ROOT, type ServerStatus } from '@brobot2/shared/remote-server'
import { turnOperations } from '@brobot2/runtime/remote'
import { bridge, listen, type Operations } from './listen'
import { serverReadiness, type ServerFacts, type ServerProvider } from './readiness'
import type { serverAgentFolders } from './agent-folders'

interface ServerDeps extends ServerFacts {
  /** This program's own file: its socket is beside it. */
  readonly bundlePath: string
  readonly providers: Readonly<Record<string, ServerProvider>>
  /** How many turns are running now. */
  readonly running: () => number
  readonly turns?: ReturnType<typeof turnOperations>
  readonly agents?: ReturnType<typeof serverAgentFolders>
  readonly stdin: Readable
  readonly stdout: Writable
}

function lingerOnForReal(user: string): Promise<boolean> {
  return new Promise((resolve, reject) =>
    execFile(
      'loginctl',
      ['show-user', user, '--property=Linger', '--value'],
      (error, stdout, stderr) =>
        error === null
          ? resolve(stdout.trim() === 'yes')
          : reject(new Error(stderr.trim().split('\n')[0] || error.message)),
    ),
  )
}

/** The program as it runs on a server. */
export function systemDeps(
  providers: ServerDeps['providers'],
  agents?: ReturnType<typeof serverAgentFolders>,
): ServerDeps {
  const turns = turnOperations({
    runtimeFor: (name) => {
      const runtime = providers[name]?.runtime?.()
      if (!runtime) throw new Error(`No runtime for provider: ${name}`)
      return runtime
    },
    afterStart: agents?.afterStart,
  })
  return {
    bundlePath: process.argv[1]!,
    providers,
    turns,
    agents,
    running: turns.running,
    user: userInfo({ encoding: 'utf8' }).username,
    lingerOn: lingerOnForReal,
    stdin: process.stdin,
    stdout: process.stdout,
  }
}

export const serverRoot = (): string => join(homedir(), SERVER_ROOT)

function providerNamed(deps: ServerDeps, args: unknown): ServerProvider {
  const name = (args as { provider?: unknown } | null)?.provider
  const provider = typeof name === 'string' ? deps.providers[name] : undefined
  if (provider === undefined) throw new Error(`no such provider: ${String(name)}`)
  return provider
}

/** `serve` keeps the program up; `bridge` carries one ssh session's lines to it. */
export async function runServer(argv: readonly string[], deps: ServerDeps): Promise<void> {
  const socketPath = join(dirname(deps.bundlePath), 'server.sock')
  if (argv[0] === 'bridge') return bridge(socketPath, deps.stdin, deps.stdout)
  if (argv[0] !== 'serve') throw new Error('usage: server.mjs serve | bridge')
  const version = programVersion(readFileSync(deps.bundlePath))
  const operations: Operations = {
    status: (): ServerStatus => ({ version, running: deps.running() }),
    readiness: (args) => serverReadiness(providerNamed(deps, args), deps),
    models: (args) => providerNamed(deps, args).models(),
    ...(deps.agents ? { prepare: deps.agents.prepare } : {}),
  }
  await listen(socketPath, operations, (link) => deps.turns?.bind(link))
}
