import { execFile } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { homedir, userInfo } from 'node:os'
import { dirname, join } from 'node:path'
import type { Readable, Writable } from 'node:stream'
import {
  agentHostVersion,
  AGENT_HOST_ROOT,
  type AgentHostStatus,
} from '@brobot2/shared/remote-server'
import { turnOperations } from '@brobot2/runtime/remote'
import { RemoteLink } from '@brobot2/shared/remote-link'
import { bridge, listen, type Operations } from './listen'
import { agentHostReadiness, type AgentHostFacts, type AgentHostProvider } from './readiness'
import type { agentHostFolders } from './agent-folders'

interface AgentHostDeps extends AgentHostFacts {
  /** This program's own file: its socket is beside it. */
  readonly bundlePath: string
  readonly providers: Readonly<Record<string, AgentHostProvider>>
  /** How many turns are running now. */
  readonly running: () => number
  readonly turns?: ReturnType<typeof turnOperations>
  readonly agents?: ReturnType<typeof agentHostFolders>
  /** What `rules` answers: the rules kept for this connection. */
  readonly rules?: Operations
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

/** The agent host as it runs on a server. */
export function systemDeps(
  providers: AgentHostDeps['providers'],
  agents?: ReturnType<typeof agentHostFolders>,
  rules?: Operations,
): AgentHostDeps {
  const turns = turnOperations({
    runtimeFor: (name) => providers[name]!.runtime!(),
    afterStart: agents?.afterStart,
  })
  return {
    bundlePath: process.argv[1]!,
    providers,
    turns,
    agents,
    rules,
    running: turns.running,
    user: userInfo({ encoding: 'utf8' }).username,
    lingerOn: lingerOnForReal,
    stdin: process.stdin,
    stdout: process.stdout,
  }
}

export const agentHostRoot = (): string => join(homedir(), AGENT_HOST_ROOT)

function providerNamed(deps: AgentHostDeps, args: unknown): AgentHostProvider {
  return deps.providers[(args as { provider: string }).provider]!
}

/**
 * `serve` keeps the agent host up; `bridge` carries one ssh session's lines to it; `rules` answers for
 * the kept rules in a process of its own and ends with its input. An app tells a program without
 * `rules` by the words of its usage line.
 */
export async function runAgentHost(argv: readonly string[], deps: AgentHostDeps): Promise<void> {
  const socketPath = join(dirname(deps.bundlePath), 'server.sock')
  if (argv[0] === 'bridge') return bridge(socketPath, deps.stdin, deps.stdout)
  if (argv[0] === 'rules' && deps.rules) {
    const link = new RemoteLink(deps.stdin, deps.stdout)
    for (const [op, operation] of Object.entries(deps.rules)) link.handle(op, operation)
    await link.closed
    return
  }
  if (argv[0] !== 'serve') throw new Error('usage: server.mjs serve | bridge | rules')
  const version = agentHostVersion(readFileSync(deps.bundlePath))
  const operations: Operations = {
    status: (): AgentHostStatus => ({ version, running: deps.running() }),
    readiness: (args) => agentHostReadiness(providerNamed(deps, args), deps),
    models: (args) => providerNamed(deps, args).models(),
    ...(deps.agents ? { prepare: deps.agents.prepare } : {}),
  }
  await listen(socketPath, operations, (link) => deps.turns?.bind(link))
}
